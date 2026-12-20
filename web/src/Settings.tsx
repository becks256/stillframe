import { useState } from "react";
import {
  HardDrive,
  LockKeyhole,
  LogOut,
  Monitor,
  Moon,
  QrCode,
  SlidersHorizontal,
  Wifi,
} from "lucide-react";
import type { Scale, Snapshot } from "../../shared/schema";
import { bytes, type Mutate } from "./api";
import { FactoryDialog } from "./Reset";
import { Modal } from "./common";

export function Settings({
  data,
  mutate,
  saved,
  restoring,
}: {
  data: Snapshot;
  mutate: Mutate;
  saved: () => void;
  restoring: () => void;
}) {
  const { settings, device } = data;
  const [draft, setDraft] = useState(settings);
  const [seconds, setSeconds] = useState(String(settings.duration));
  const [busy, setBusy] = useState(false);
  const [reset, setReset] = useState<"network" | "factory">();
  const [qr, setQr] = useState(false);
  const schedule = draft.schedule;
  return (
    <>
      <div className="title row spread">
        <h1>Settings</h1>
        <button onClick={() => void mutate("logout", "POST")}>
          <LogOut /> Sign out
        </button>
      </div>
      <div className="settings">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            if (
              await mutate("settings", "PUT", {
                ...draft,
                duration: Number(seconds),
              })
            )
              saved();
            setBusy(false);
          }}
        >
          <section>
            <h3 className="row">
              <SlidersHorizontal /> Frame & playback
            </h3>
            <label>
              Frame name
              <input
                required
                value={draft.frameName}
                maxLength={120}
                onChange={(e) =>
                  setDraft({ ...draft, frameName: e.target.value })
                }
              />
            </label>
            <label>
              Display orientation
              <select
                value={draft.orientation}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    orientation: Number(
                      e.target.value,
                    ) as typeof draft.orientation,
                  })
                }
              >
                <option value="0">Landscape</option>
                <option value="90">Portrait · clockwise</option>
                <option value="180">Landscape · upside down</option>
                <option value="270">Portrait · counterclockwise</option>
              </select>
            </label>
            <label>
              Default playlist
              <select
                value={draft.defaultPlaylist ?? ""}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    defaultPlaylist: e.target.value || null,
                  })
                }
              >
                <option value="">Latest upload</option>
                {data.playlists.map((list) => (
                  <option key={list.id} value={list.id}>
                    {list.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Default seconds per photo or GIF
              <input
                type="number"
                inputMode="numeric"
                min={1}
                max={86400}
                value={seconds}
                required
                onChange={(e) => setSeconds(e.target.value)}
              />
            </label>
            <label>
              Image scaling
              <select
                value={draft.scale}
                onChange={(e) =>
                  setDraft({ ...draft, scale: e.target.value as Scale })
                }
              >
                <option value="fit">Fit — show the entire image</option>
                <option value="fill">Fill — crop to the screen</option>
                <option value="stretch">
                  Stretch — match the screen shape
                </option>
              </select>
            </label>
            <label className="row">
              <input
                type="checkbox"
                checked={draft.autoplay}
                onChange={(e) =>
                  setDraft({ ...draft, autoplay: e.target.checked })
                }
              />{" "}
              Automatic playback
            </label>
            <small>
              Start with the first upload and restore playback on boot. The
              default playlist is used when nothing is selected.
            </small>
          </section>
          <section>
            <h3 className="row">
              <Moon /> Display schedule
            </h3>
            <label className="row">
              <input
                type="checkbox"
                checked={schedule.enabled}
                disabled={!device.cec && !schedule.enabled}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    schedule: { ...schedule, enabled: e.target.checked },
                  })
                }
              />
              Sleep and wake daily
            </label>
            {!device.cec && (
              <small>Requires HDMI-CEC support on the frame and monitor.</small>
            )}
            {device.displayError && (
              <p className="error">{device.displayError}</p>
            )}
            {schedule.enabled && (
              <>
                <div className="row times">
                  {(["sleep", "wake"] as const).map((key) => (
                    <label key={key}>
                      {key === "sleep" ? "Sleep" : "Wake"}
                      <input
                        type="time"
                        required
                        value={schedule[key]}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            schedule: { ...schedule, [key]: e.target.value },
                          })
                        }
                      />
                    </label>
                  ))}
                </div>
                <small>Frame time zone · {device.timezone}</small>
                {schedule.sleep === schedule.wake && (
                  <small className="error">
                    Choose different sleep and wake times.
                  </small>
                )}
              </>
            )}
          </section>
          <button
            className="primary"
            disabled={
              busy || (schedule.enabled && schedule.sleep === schedule.wake)
            }
          >
            {busy ? "Saving…" : "Save settings"}
          </button>
        </form>
        <aside>
          <section className="reset-options">
            <h3 className="row">
              <Wifi /> Wi-Fi & reset
            </h3>
            {!device.network && (
              <div className="preparation">
                <strong className="row">
                  <LockKeyhole /> Preparation mode
                </strong>
                <p>
                  These controls unlock after the owner pairs the frame and
                  signs in.
                </p>
                <details>
                  <summary>How to finish preparation</summary>
                  <p>
                    Follow “Prepare a gift” in the README. When the collection
                    is final, save it with{" "}
                    <code>create-factory-snapshot.sh</code> on the Pi.
                  </p>
                  <p>
                    Use Ethernet, remove personal Wi-Fi profiles and run{" "}
                    <code>prepare-for-gifting.sh</code>. This powers off the Pi.
                  </p>
                  <p>
                    Unplug Ethernet. On the next boot, the owner can scan the QR
                    code on the display to set up Wi-Fi.
                  </p>
                </details>
              </div>
            )}
            <button
              disabled={!device.network || busy}
              onClick={() => setReset("network")}
            >
              Change or reset Wi-Fi
            </button>
            <small>
              Choose another network and keep your photos, playlists and
              password.
            </small>
            <button
              className="danger"
              disabled={!device.network || busy}
              onClick={() => setReset("factory")}
            >
              Factory reset
            </button>
            <small>
              Restore the original gift and erase everything added since.
            </small>
          </section>
          {device.network && (
            <section className="connection">
              <h3 className="row">
                <QrCode /> Connect to your frame
              </h3>
              <div>{device.network.url}</div>
              {device.network.ipUrl && (
                <small>Or open {device.network.ipUrl}</small>
              )}
              <button
                className="primary"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  setQr(await mutate("display/qr", "POST"));
                  setBusy(false);
                }}
              >
                <QrCode /> Show QR code on frame
              </button>
              {qr && (
                <small role="status">
                  Scan the code on the frame with your phone camera.
                </small>
              )}
              <details>
                <summary>Add to your home screen</summary>
                <p>
                  On iPhone, open this page in Safari, tap Share, then Add to
                  Home Screen. On Android, open your browser menu and choose Add
                  to Home screen or Install app.
                </p>
                <p>
                  If neither is available, bookmark this page. You can use every
                  feature in your browser.
                </p>
              </details>
            </section>
          )}
          <section>
            <h3 className="row">
              <Monitor /> Device status
            </h3>
            <div className="row spread">
              Player
              <strong className="row">
                <span className={"light " + (device.online ? "" : "warn")} />
                {device.online ? "Connected" : "Offline"}
              </strong>
            </div>
            <div className="row spread">
              Output
              <strong>
                {device.player === "mock" ? "Mock player" : "MPV"}
              </strong>
            </div>
            <div className="row spread">
              Upload limit<strong>{bytes(device.maxBytes)} per file</strong>
            </div>
          </section>
          <section>
            <h3 className="row">
              <HardDrive /> Storage
            </h3>
            <progress
              max={device.total || 1}
              value={device.total - device.free}
              aria-label="Storage used"
            />
            <small>
              {bytes(device.free)} free of {bytes(device.total)}
            </small>
            {device.quota && (
              <small>
                {bytes(data.media.reduce((sum, item) => sum + item.bytes, 0))}{" "}
                of {bytes(device.quota)} media limit used
              </small>
            )}
          </section>
        </aside>
      </div>
      {reset === "factory" && (
        <FactoryDialog close={() => setReset(undefined)} started={restoring} />
      )}
      {reset === "network" && (
        <Modal title="Reset Wi-Fi?" close={() => setReset(undefined)}>
          <p>
            The frame will forget its current Wi-Fi and disconnect this phone.
            Your photos, playlists and frame password will stay. Scan the code
            on the frame to choose another network.
          </p>
          <div className="actions row">
            <button onClick={() => setReset(undefined)}>Cancel</button>
            <button
              disabled={busy}
              className="primary"
              onClick={async () => {
                setBusy(true);
                await mutate("reset/network", "POST");
                setBusy(false);
              }}
            >
              Reset Wi-Fi
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
