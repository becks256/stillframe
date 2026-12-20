import { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { createPortal } from "react-dom";
import {
  CircleAlert,
  Images,
  ListVideo,
  LoaderCircle,
  Settings2,
  X,
} from "lucide-react";
import "@fontsource-variable/dm-sans";
import type { SetupStatus, Snapshot } from "../../shared/schema";
import {
  api,
  ApiError,
  bytes,
  uploadFile,
  type Control,
  type Mutate,
} from "./api";
import { Brand, Login, Modal } from "./common";
import { Library } from "./Library";
import { Playlists } from "./Playlists";
import { Settings } from "./Settings";
import "./style.css";
import { RestoreProgress } from "./Reset";
import { Setup } from "./Setup";

const pages = { Library: Images, Playlists: ListVideo, Settings: Settings2 };
type Page = keyof typeof pages;

function App() {
  const [status, setStatus] = useState<SetupStatus>();
  const [offline, setOffline] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [reset, setReset] = useState(false);
  const check = useCallback(() => {
    setOffline(false);
    api<SetupStatus>("setup")
      .then(setStatus)
      .catch(() => setOffline(true));
  }, []);
  useEffect(check, [check]);
  if (restoring)
    return (
      <RestoreProgress
        close={() => {
          setRestoring(false);
          check();
        }}
      />
    );
  if (reset || offline)
    return (
      <main className="setup-body" role="status">
        <Brand />
        <h1>
          {reset ? "Follow the steps on your frame" : "Can’t reach your frame"}
        </h1>
        <p>
          {reset
            ? "When the setup code appears, scan it to join the frame’s Wi-Fi and start setup."
            : "Check that the frame is on and your phone is connected to the same Wi-Fi."}
        </p>
        <button
          className="primary"
          onClick={() => {
            setReset(false);
            check();
          }}
        >
          Try again
        </button>
      </main>
    );
  if (!status)
    return (
      <div className="loading" role="status">
        <LoaderCircle /> Connecting to frame…
      </div>
    );
  if (status.phase !== "connected")
    return <Setup status={status} onStatus={setStatus} />;
  return (
    <Manager
      restoring={() => setRestoring(true)}
      onReset={() => setReset(true)}
      check={check}
    />
  );
}

function Manager({
  onReset,
  check,
  restoring,
}: {
  onReset: () => void;
  check: () => void;
  restoring: () => void;
}) {
  const [data, setData] = useState<Snapshot | null>();
  const [page, setPage] = useState<Page>("Library");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [progress, setProgress] = useState<{
    title: string;
    name: string;
    percent: number;
  }>();
  const abort = useRef<AbortController | null>(null);
  const serial = useRef(0);
  const signedIn = !!data;

  function report(error: unknown) {
    if (error instanceof ApiError && error.code === 401) setData(null);
    setError(
      error instanceof ApiError
        ? error.message
        : "Could not reach the frame. Check your Wi-Fi and try again.",
    );
  }

  const refresh = useCallback(async () => {
    const current = ++serial.current;
    try {
      const state = await api<Snapshot>("state");
      if (current === serial.current) setData(state);
    } catch (error) {
      if (current !== serial.current) return;
      if (error instanceof ApiError && error.code === 401) {
        setData(null);
        check();
      } else {
        setData((previous) => previous ?? null);
        report(error);
      }
    }
  }, [check]);

  useEffect(() => {
    void refresh();
  }, [refresh]);
  useEffect(() => {
    if (!signedIn) return;
    const update = () => {
      if (!document.hidden) void refresh();
    };
    const interval = setInterval(update, 3000);
    document.addEventListener("visibilitychange", update);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", update);
    };
  }, [signedIn, refresh]);
  useEffect(() => {
    const timer = setTimeout(() => setNotice(""), 3500);
    return () => clearTimeout(timer);
  }, [notice]);

  const mutate: Mutate = async (path, method, body) => {
    setError("");
    try {
      await api(path, method, body);
      if (path === "reset/network") {
        onReset();
      } else if (path === "logout") {
        serial.current++;
        setPage("Library");
        setData(null);
      } else await refresh();
      return true;
    } catch (error) {
      report(error);
      return false;
    }
  };

  const control: Control = (command) => mutate("playback", "POST", command);
  async function upload(files: File[]) {
    if (!data || !files.length || abort.current) return;
    const { maxFiles, maxBytes } = data.device;
    if (files.length > maxFiles)
      return setError("Choose up to " + maxFiles + " files at once.");
    setError("");
    const controller = new AbortController();
    abort.current = controller;
    const failures: string[] = [];
    let imported = 0;
    for (const [index, file] of files.entries()) {
      if (controller.signal.aborted) break;
      if (file.size > maxBytes) {
        failures.push(file.name + " exceeds " + bytes(maxBytes) + ".");
        continue;
      }
      const update = (percent: number) =>
        setProgress({
          name: file.name,
          title: "Uploading " + (index + 1) + " of " + files.length,
          percent,
        });
      update(0);
      try {
        await uploadFile(file, update, controller.signal);
        imported++;
      } catch (error) {
        if (error instanceof ApiError && error.code === 401) {
          report(error);
          break;
        }
        if (error instanceof Error)
          failures.push(file.name + " — " + error.message);
      }
    }
    abort.current = null;
    setProgress(undefined);
    await refresh();
    if (failures.length) setError(failures.join(" "));
    else if (imported)
      setNotice(
        imported === 1 ? "Added to library" : imported + " files added",
      );
  }

  if (data === undefined)
    return (
      <div className="loading" role="status">
        <LoaderCircle /> Connecting to frame…
      </div>
    );
  if (!data)
    return (
      <Login
        error={error}
        signIn={async (password) => {
          await mutate("login", "POST", { password });
        }}
      />
    );
  const { device } = data;
  return (
    <>
      <header>
        <div className="container row spread">
          <Brand />
          <nav className="row" aria-label="Main">
            {Object.entries(pages).map(([label, Icon]) => (
              <button
                key={label}
                aria-current={label === page ? "page" : undefined}
                onClick={() => {
                  setPage(label as Page);
                  setError("");
                  window.scrollTo(0, 0);
                }}
              >
                <Icon />
                {label}
              </button>
            ))}
          </nav>
          <button
            className="frame row"
            onClick={() => setPage("Settings")}
            aria-label="Frame status"
          >
            <span className={"light " + (!device.online ? "warn" : "")} />
            <span>{data.settings.frameName}</span>
          </button>
        </div>
      </header>
      <main className="container content">
        {(!device.online || device.error) && (
          <div className="warning row" role="status">
            <CircleAlert />
            {!device.online
              ? "Player offline. Your selection will load when it reconnects."
              : device.error}
          </div>
        )}
        {page === "Library" && (
          <Library
            data={data}
            mutate={mutate}
            control={control}
            upload={(files) => void upload(files)}
          />
        )}
        {page === "Playlists" && (
          <Playlists
            data={data}
            mutate={mutate}
            play={async (command) => {
              const success = await control(command);
              if (success) setPage("Library");
              return success;
            }}
          />
        )}
        {page === "Settings" && (
          <Settings
            restoring={restoring}
            data={data}
            mutate={mutate}
            saved={() => setNotice("Settings saved")}
          />
        )}
      </main>
      {progress && (
        <Modal title={progress.title} close={() => abort.current?.abort()}>
          <p>{progress.name}</p>
          <progress
            value={progress.percent}
            max="100"
            aria-label="Upload progress"
          />
          <div className="row spread">
            <span>
              {progress.percent === 100
                ? "Creating preview…"
                : progress.percent + "%"}
            </span>
            <button onClick={() => abort.current?.abort()}>Cancel</button>
          </div>
        </Modal>
      )}
      {error
        ? createPortal(
            <div className="toast problem row" role="alert">
              <span>{error}</span>
              <button
                className="icon"
                aria-label="Dismiss error"
                onClick={() => setError("")}
              >
                <X />
              </button>
            </div>,
            document.querySelector("dialog[open]") ?? document.body,
          )
        : notice && (
            <div className="toast" role="status">
              {notice}
            </div>
          )}
    </>
  );
}

createRoot(document.getElementById("root")!).render(<App />);

if (
  import.meta.env.PROD &&
  window.isSecureContext &&
  "serviceWorker" in navigator
) {
  void navigator.serviceWorker.register("/sw.js").catch(() => {});
}
