import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowRight,
  Camera,
  Eye,
  EyeOff,
  LockKeyhole,
  MapPin,
  Wifi,
  X,
} from "lucide-react";
import lake from "./lake.webp";
import { api, ApiError } from "./api";

export function Brand() {
  return (
    <span className="brand">
      <img src="/frame.svg" width="36" height="36" alt="" />
      Stillframe
    </span>
  );
}

export function Modal({
  title,
  children,
  close,
  wide = false,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      className={wide ? "wide" : ""}
      ref={ref}
      onCancel={close}
      aria-label={title}
    >
      <div className="row spread dialog-head">
        <h2>{title}</h2>
        <button className="icon" aria-label="Close" onClick={close}>
          <X />
        </button>
      </div>
      {children}
    </dialog>
  );
}

export function MonitorCode() {
  return (
    <label>
      Code on the frame
      <input
        name="code"
        required
        pattern="[0-9]{6}"
        inputMode="numeric"
        autoComplete="off"
        minLength={6}
        maxLength={6}
        placeholder="6 digits"
      />
      <small>
        {import.meta.env.DEV
          ? "Mock monitor code 357924"
          : "Use the code within two minutes."}
      </small>
    </label>
  );
}

function Recover({ close, done }: { close: () => void; done: () => void }) {
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Modal title="Recover frame access" close={close}>
      <form
        className="reset"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError("");
          try {
            if (sent) {
              await api(
                "access/recover",
                "POST",
                Object.fromEntries(new FormData(e.currentTarget)),
              );
              done();
            } else {
              await api("access/code", "POST");
              setSent(true);
            }
          } catch (reason) {
            setError(
              reason instanceof ApiError
                ? reason.message
                : "Check your connection to the frame.",
            );
            if (reason instanceof ApiError && reason.code === 403)
              setSent(false);
          } finally {
            setBusy(false);
          }
        }}
      >
        {sent ? (
          <>
            <MonitorCode />
            <label>
              New frame password
              <input
                type="password"
                autoComplete="new-password"
                name="newPassword"
                minLength={8}
                maxLength={128}
                required
              />
            </label>
            <small>
              Use at least 8 characters. All other phones will be signed out.
            </small>
          </>
        ) : (
          <p>
            Stand near the frame. A temporary code on its screen will let you
            change the password without removing any photos.
          </p>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button className="primary" disabled={busy}>
          {sent ? "Change password" : "Show code on frame"}
        </button>
      </form>
    </Modal>
  );
}

export function Login({
  signIn,
  error,
}: {
  signIn: (password: string) => Promise<void>;
  error: string;
}) {
  const [recovery, setRecovery] = useState(false);
  const [recovered, setRecovered] = useState(false);
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <main className="signin">
      <div className="signin-box">
        <Brand />
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            setBusy(true);
            await signIn(password);
            setBusy(false);
          }}
        >
          <h1>Welcome back</h1>
          <p>
            {recovered
              ? "Password changed. Sign in with your new password."
              : "Sign in to manage your picture frame."}
          </p>
          <label htmlFor="password">Frame password</label>
          <div className="password row">
            <LockKeyhole />
            <input
              type={visible ? "text" : "password"}
              id="password"
              value={password}
              required
              placeholder="Enter password"
              autoComplete="current-password"
              maxLength={256}
              onChange={(event) => setPassword(event.target.value)}
            />
            <button
              type="button"
              className="icon"
              onClick={() => setVisible(!visible)}
              aria-label={visible ? "Hide password" : "Show password"}
            >
              {visible ? <EyeOff /> : <Eye />}
            </button>
          </div>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <button className="primary" disabled={busy}>
            {busy ? "Signing in…" : "Sign in"} <ArrowRight />
          </button>
          <button
            className="forgot"
            type="button"
            onClick={() => setRecovery(true)}
          >
            Forgot frame password?
          </button>
        </form>
        {recovery && (
          <Recover
            close={() => setRecovery(false)}
            done={() => {
              setPassword("");
              setRecovered(true);
              setRecovery(false);
            }}
          />
        )}
        <span className="network row">
          <Wifi /> Local network only
        </span>
      </div>
      <div className="cover">
        <img alt="" src={lake} />
        <div className="row spread">
          <span className="row">
            <MapPin /> Lake Minnewanka, Canada
          </span>
          <span className="row">
            <Camera /> James Wheeler
          </span>
        </div>
      </div>
    </main>
  );
}
