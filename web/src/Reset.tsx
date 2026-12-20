import { useEffect, useState } from "react";
import { Monitor, RotateCcw, TriangleAlert } from "lucide-react";
import { api, ApiError } from "./api";
import { Brand, Modal, MonitorCode } from "./common";

export function FactoryDialog({
  close,
  started,
}: {
  close: () => void;
  started: () => void;
}) {
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  function cancel() {
    if (sent) void api("reset/factory/code", "DELETE").catch(() => {});
    close();
  }
  return (
    <Modal title="Restore the original gift?" close={cancel}>
      <form
        className="reset"
        key={String(sent)}
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError("");
          const body = Object.fromEntries(new FormData(e.currentTarget));
          try {
            if (sent) {
              await api("reset/factory", "POST", body);
              started();
            } else {
              await api("reset/factory/code", "POST", body);
              setSent(true);
            }
          } catch (reason) {
            setError(
              reason instanceof ApiError
                ? reason.message
                : "Check the frame before trying again.",
            );
            if (reason instanceof ApiError && reason.code === 403)
              setSent(false);
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="warning row">
          <TriangleAlert /> All uploads, edits, playlists, passwords and Wi-Fi
          settings added since gifting will be permanently lost.
        </div>
        {sent ? (
          <>
            <MonitorCode />
            <label>
              Type ERASE to confirm
              <input
                name="confirmation"
                required
                pattern="ERASE"
                autoComplete="off"
              />
            </label>
            <small>
              Keep the frame powered on. It will restart and show the setup
              code.
            </small>
          </>
        ) : (
          <>
            <p>
              The original photos, videos, playlists, settings and app will
              return. Save any new photos you want to keep first.
            </p>
            <label>
              Frame password
              <input
                name="password"
                type="password"
                autoComplete="current-password"
                required
              />
            </label>
          </>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="actions row">
          <button type="button" disabled={busy} onClick={cancel}>
            Cancel
          </button>
          <button disabled={busy} className={sent ? "delete" : "primary"}>
            {sent ? (
              "Erase and restore"
            ) : (
              <>
                <Monitor /> Show code
              </>
            )}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function RestoreProgress({ close }: { close: () => void }) {
  const [error, setError] = useState("");
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const timer = setInterval(async () => {
      try {
        const result = await api<{ error: string | null }>("reset/factory");
        if (result.error) {
          setError(result.error);
          clearInterval(timer);
        }
      } catch {
        setOffline(true);
        clearInterval(timer);
      }
    }, 2000);
    return () => clearInterval(timer);
  }, []);
  return (
    <main className="setup-body" role="status">
      <Brand />
      <div className="setup-form">
        <span className="tile">
          {error ? <TriangleAlert /> : <RotateCcw />}
        </span>
        <h1>
          {error
            ? "Reset canceled"
            : offline
              ? "Watch your frame"
              : "Checking the original gift"}
        </h1>
        <p>
          {error ||
            "Leave the frame powered on. Your phone will disconnect while the frame restores the original gift and restarts."}
        </p>
        {error ? (
          <button className="primary" onClick={close}>
            Back to my frame
          </button>
        ) : (
          <p>
            When the welcome screen appears, scan the QR code to set up the
            frame again.
          </p>
        )}
      </div>
    </main>
  );
}
