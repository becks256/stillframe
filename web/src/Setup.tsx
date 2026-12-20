import { useEffect, useState, type FormEvent } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  Eye,
  EyeOff,
  KeyRound,
  LockKeyhole,
  MapPin,
  Monitor,
  ScanLine,
  ShieldCheck,
  Wifi,
  WifiHigh,
  WifiLow,
} from "lucide-react";
import type { AccessPoint, SetupStatus } from "../../shared/schema";
import { api, ApiError } from "./api";
import { Brand } from "./common";
import lake from "./lake.webp";
import "./setup.css";

const steps = [
  { label: "Pair", icon: ScanLine },
  { label: "Wi-Fi", icon: Wifi },
  { label: "Personalize", icon: Monitor },
];

function Secret({
  label,
  value,
  change,
  owner = false,
}: {
  label: string;
  value: string;
  change: (value: string) => void;
  owner?: boolean;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <div>
      <label htmlFor={label}>{label}</label>
      <div className="password row">
        <KeyRound />
        <input
          id={label}
          type={visible ? "text" : "password"}
          value={value}
          required
          minLength={8}
          maxLength={owner ? 128 : 64}
          autoComplete={owner ? "new-password" : "off"}
          onChange={(e) => change(e.target.value)}
        />
        <button
          type="button"
          className="icon"
          aria-label={visible ? "Hide password" : "Show password"}
          onClick={() => setVisible(!visible)}
        >
          {visible ? <EyeOff /> : <Eye />}
        </button>
      </div>
    </div>
  );
}

export function Setup({
  status,
  onStatus,
}: {
  status: SetupStatus;
  onStatus: (next: SetupStatus) => void;
}) {
  const [code, setCode] = useState("");
  const [ssid, setSsid] = useState("");
  const [password, setPassword] = useState("");
  const [ownerPassword, setOwnerPassword] = useState("");
  const [frameName, setName] = useState("");
  const [networks, setNetworks] = useState<AccessPoint[]>();
  const [manual, setManual] = useState(false);
  const [recover, setRecover] = useState(false);
  const [personalize, setPersonalize] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const switching = status.phase === "connecting" || sent;
  const step = !status.paired ? 0 : personalize ? 2 : 1;
  const selected = manual || !!ssid;
  const recovery = status.recovery;
  useEffect(() => {
    if (!status.paired) return;
    api<AccessPoint[]>("setup/networks")
      .then(setNetworks)
      .catch(() => {
        setNetworks([]);
        setManual(true);
      });
  }, [status.paired]);

  useEffect(() => {
    if (!switching) return;
    const timer = setInterval(async () => {
      try {
        const next = await api<SetupStatus>("setup");
        if (next.phase !== "connecting") {
          setSent(false);
          setSsid("");
          setManual(false);
          setPersonalize(false);
          setCode("");
          setError("");
          onStatus(next);
        }
      } catch {
        // The setup hotspot disappears during handoff. The HDMI screen has the next URL.
      }
    }, 2500);
    return () => clearInterval(timer);
  }, [switching, onStatus]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    if (step === 1) {
      if (new TextEncoder().encode(ssid).length > 32)
        return setError("This network name is too long.");
      if (!/^(?:[ -~]{8,63}|[a-fA-F0-9]{64})$/.test(password))
        return setError("Check your Wi-Fi password.");
      if (!recovery) {
        setPersonalize(true);
        return;
      }
    }
    setBusy(true);
    try {
      if (step === 0) {
        const next = await api<SetupStatus>("setup/pair", "POST", { code });
        onStatus({ ...next, message: null });
      } else {
        const credentials = { ssid, password };
        const next = recovery
          ? { ...credentials, newPassword: recover ? ownerPassword : undefined }
          : { ...credentials, frameName, ownerPassword };
        await api("setup/connect", "POST", next);
        setPassword("");
        setOwnerPassword("");
        setSent(true);
      }
    } catch (reason) {
      if (reason instanceof ApiError && reason.code === 401 && step > 0) {
        setPersonalize(false);
        setCode("");
        onStatus({ ...status, paired: false });
      }
      setError(
        reason instanceof ApiError
          ? reason.message
          : "Check your connection to the frame and try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="setup">
      <div className="landscape">
        <img src={lake} alt="" />
        <Brand />
        <span className="location row">
          <MapPin /> Lake Minnewanka, Canada
        </span>
      </div>
      <div className="setup-body">
        {!switching && (
          <ol className="steps" aria-label="Setup progress">
            {steps
              .slice(0, recovery ? 2 : 3)
              .map(({ label, icon: Icon }, index) => (
                <li
                  key={label}
                  aria-current={step === index ? "step" : undefined}
                  className={step > index ? "done" : ""}
                >
                  <b>{step > index ? <Check /> : <Icon />}</b>
                  {label}
                </li>
              ))}
          </ol>
        )}
        {switching ? (
          <div className="setup-form" role="status">
            <span className="tile">
              <Wifi />
            </span>
            <h1>{sent ? "Joining " + ssid : "Connecting…"}</h1>
            <p>
              Keep your frame powered on. Your phone may disconnect for a
              moment.
            </p>
            <div className="handoff">
              <strong>What happens next</strong>
              <p>
                Join your home Wi-Fi on this phone, then scan the new QR code on
                the frame to sign in.
              </p>
              <p>If the setup code returns, scan it and try again.</p>
            </div>
            <button
              className="secondary"
              onClick={() => window.location.reload()}
            >
              Check connection
            </button>
          </div>
        ) : (
          <form className="setup-form" onSubmit={submit}>
            {step === 0 && (
              <>
                <h1>{recovery ? "Reconnect your frame" : "Pair your frame"}</h1>
                <p>
                  Enter the six-digit code shown on your picture frame to{" "}
                  {recovery ? "change its Wi-Fi." : "get started."}
                </p>
                <label className="digits">
                  <span>Pairing code</span>
                  <span className="digit-row">
                    {Array.from({ length: 6 }, (_, i) => (
                      <span
                        key={i}
                        className={
                          i === Math.min(code.length, 5) ? "cursor" : ""
                        }
                        aria-hidden="true"
                      >
                        {code[i] || <i />}
                      </span>
                    ))}
                    <input
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      required
                      pattern="[0-9]{6}"
                      value={code}
                      onChange={(e) =>
                        setCode(e.target.value.replace(/\D/g, "").slice(0, 6))
                      }
                    />
                  </span>
                </label>
                {import.meta.env.DEV && (
                  <button
                    type="button"
                    className="demo"
                    onClick={() => setCode("246810")}
                  >
                    Use demo code <strong>246810</strong>
                  </button>
                )}
              </>
            )}
            {step === 1 && (
              <>
                <h1>{selected ? "Connect to Wi-Fi" : "Choose your Wi-Fi"}</h1>
                <p>
                  {selected
                    ? "Use the same network as your phone."
                    : "Choose your home network to bring your frame online."}
                </p>
                {!selected ? (
                  <div className="networks">
                    {!networks && <p>Looking for networks…</p>}
                    {networks?.map((network) => {
                      const Signal =
                        network.signal > 75
                          ? Wifi
                          : network.signal > 50
                            ? WifiHigh
                            : WifiLow;
                      return (
                        <button
                          key={network.ssid}
                          type="button"
                          onClick={() => setSsid(network.ssid)}
                        >
                          <Signal />
                          <span>{network.ssid}</span>
                          <ChevronRight />
                        </button>
                      );
                    })}
                    <button type="button" onClick={() => setManual(true)}>
                      Enter a network name
                    </button>
                  </div>
                ) : (
                  <>
                    {manual ? (
                      <label>
                        Network name
                        <input
                          value={ssid}
                          required
                          maxLength={32}
                          autoCapitalize="none"
                          autoCorrect="off"
                          onChange={(event) => setSsid(event.target.value)}
                        />
                      </label>
                    ) : (
                      <div className="chosen row">
                        <Wifi />
                        <strong>{ssid}</strong>
                      </div>
                    )}
                    <Secret
                      label="Wi-Fi password"
                      value={password}
                      change={setPassword}
                    />
                    {recovery && (
                      <>
                        <label className="row">
                          <input
                            type="checkbox"
                            checked={recover}
                            onChange={(e) => setRecover(e.target.checked)}
                          />
                          I forgot my frame password
                        </label>
                        {recover && (
                          <>
                            <Secret
                              label="New frame password"
                              value={ownerPassword}
                              change={setOwnerPassword}
                              owner
                            />
                            <small>
                              Use at least 8 characters. This will replace your
                              password once Wi-Fi connects. Your photos stay on
                              the frame.
                            </small>
                          </>
                        )}
                      </>
                    )}
                  </>
                )}
              </>
            )}
            {step === 2 && (
              <>
                <h1>Make it yours</h1>
                <p>
                  Choose a name and a password to manage your photos from any
                  phone on your home Wi-Fi.
                </p>
                <label>
                  Frame name
                  <input
                    value={frameName}
                    maxLength={120}
                    required
                    placeholder="Living room"
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>
                <Secret
                  label="Frame password"
                  value={ownerPassword}
                  change={setOwnerPassword}
                  owner
                />
                <small>
                  Use at least 8 characters. Keep this password for signing in
                  after setup.
                </small>
              </>
            )}
            {(step === 2 || (step === 1 && selected && recovery)) && (
              <p className="handoff">
                Your phone will briefly disconnect when the frame joins{" "}
                <strong>{ssid}</strong>. Then scan the new QR code on the frame.
              </p>
            )}
            {(error || status.message) && (
              <p className="error" role="alert">
                {error || status.message}
              </p>
            )}
            {(!step || selected) && (
              <button
                className="primary"
                disabled={busy || (!step && code.length !== 6)}
              >
                {busy
                  ? "One moment…"
                  : step === 0
                    ? "Pair frame"
                    : step === 1 && !recovery
                      ? "Continue"
                      : "Connect frame"}{" "}
                <ArrowRight />
              </button>
            )}
            {step > 0 && selected && (
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() => {
                  setError("");
                  if (personalize) setPersonalize(false);
                  else {
                    setSsid("");
                    setPassword("");
                    setManual(false);
                  }
                }}
              >
                <ArrowLeft />
                {personalize ? "Back to Wi-Fi" : "Choose a different network"}
              </button>
            )}
          </form>
        )}
        <div className="privacy row">
          {recovery ? (
            <>
              <LockKeyhole /> Your photos and playlists stay on the frame.
            </>
          ) : (
            <>
              <ShieldCheck /> Your photos stay private on your frame.
            </>
          )}
        </div>
      </div>
    </main>
  );
}
