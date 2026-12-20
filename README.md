# Stillframe

Give someone a picture frame they can set up with a phone. Each Raspberry Pi keeps its own photos, playlists, settings and owner credentials. The phone runs the React interface. MPV renders directly to HDMI. Playback, setup and management work without internet access.

Target hardware is a Raspberry Pi 5 with 1 GB RAM, 64-bit Raspberry Pi OS Lite, one built-in Wi-Fi radio named `wlan0` and an HDMI display. Test the actual Pi and monitor before preparing a batch.

## Try the whole flow locally

Use Node.js 22.13 or newer, npm, FFmpeg and ffprobe on your PATH. Windows, WSL and Linux use mock networking and playback by default.

```sh
npm ci
npm run dev
```

Open the Vite URL, usually [127.0.0.1:5173](http://127.0.0.1:5173). Pair with **246810**, choose a simulated network, enter any 8–63 character test passphrase and choose a frame name and frame password. Use **wrongpass** to simulate a failed handoff. Sign in with the frame password. Try **Use sample photo**, then **Settings → Wi-Fi & reset → Change or reset Wi-Fi**. The mock stays on loopback throughout. No real credentials are needed.

Local data survives restarts in `data/`. For another first run, choose an empty `DATA_DIR` in `.env`. Copy `.env.example` for optional overrides. To try the compiled bundle use `npm run build` then `npm start` and visit [127.0.0.1:8080](http://127.0.0.1:8080). The mock code is the same. Use a regular user. A legacy `FRAME_PASSWORD` without an explicit network mode selects staging and bypasses the mock setup.

## Prepare a gift

### 1. Install on a dedicated Pi

Flash a fresh Raspberry Pi OS Lite 64-bit image **for each frame**. Set the correct wireless country and time zone. Use a private Ethernet connection for preparation, with a unique administrator password or SSH key. Leave Wi-Fi unconfigured. Only the preparer needs a terminal and internet access to install packages. Do not clone a prepared device's identity, keys or NetworkManager profiles.

On your development computer, run these commands from the project root. Replace `pi@raspberrypi.local` with your Pi's username and hostname.

```sh
npm ci
npm run build
scp dist/stillframe-source.tar.gz pi@raspberrypi.local:~/
```

Every successful build uses `tar` from your PATH to create or replace **`dist/stillframe-source.tar.gz`** and prints its full path. The archive includes the source, lockfile and installation scripts. It excludes local media, private `.env` files, dependencies and build output.

On the Pi, extract the archive in your home directory and install as the preparer.

```sh
cd ~
tar -xzf stillframe-source.tar.gz
cd ~/photoframe
sudo apt update
sudo apt install nodejs npm python3 openssl mpv ffmpeg network-manager dnsmasq-base nftables avahi-daemon fonts-dejavu-core
/usr/bin/node --version
sudo systemctl enable --now NetworkManager avahi-daemon
nmcli device status
bash scripts/install.sh
```

Both `node` and `/usr/bin/node` need version 22.13 or newer. If the OS packages are older, install a current system-wide ARM64 LTS release from [Node.js](https://nodejs.org/en/download) first. Set the WLAN country through `sudo raspi-config` if the radio is blocked. Use the OS default NetworkManager service.

The installer builds with a limited heap, stages a release and runs the web service in **preparation mode** on the existing LAN. Wait for **Stillframe installation complete** and the local address. The installer checks that the web app responds before reporting success. Save the temporary password printed on the first installation. Rerunning the installer reports **Stillframe update complete** and preserves the password, data and device identity. The installer leaves the HDMI player off on a fresh device. An offline player notice is expected during preloading.

To retrieve the temporary password before gifting, run `sudo grep '^FRAME_PASSWORD=' /etc/stillframe.env` privately on the Pi. Keep the result out of support messages. Gift preparation removes this password.

**Settings → Wi-Fi & reset** is locked during preparation. The temporary password lets you preload the gift while the Pi keeps its existing network connection. Finish steps 2–4 below. Both controls become available when the owner completes phone setup and signs in with their new frame password.

### 2. Preload a collection

On the same LAN, open the URL printed by the installer or use the Ethernet IP from `hostname -I` with port 8080. Sign in with the temporary password. Upload media in Library. In Playlists, create and order a collection and choose repeat, shuffle and timing. Set it as the default in Settings, leave automatic playback enabled and press Play on that playlist. The saved selection takes precedence over the default. You can also leave the library empty.

To check HDMI before packing, run `sudo systemctl start stillframe-mpv.service` on a fresh device and select a known photo, animated GIF and 4K video. Check the monitor's reported input mode, memory use and playback while uploading. If migrating a machine with an older `picture-frame.service`, keep that service intact and use `sudo bash scripts/activate.sh` instead. The migration probe requires a selected photo and visual confirmation before replacing the legacy unit.

### 3. Seal the factory copy

Check the preloaded collection and defaults carefully. Every item currently in the catalog becomes part of the permanent gift. Finish all uploads. On the target Pi, run this once using the release you have tested.

```sh
sudo bash scripts/create-factory-snapshot.sh
```

This pauses the normal services, runs catalog and dependency checks as the unprivileged app account, then copies the installed production release and the catalog's original media. It restores the previous running services on exit. Allow time for the card to read every file several times. Keep the Pi powered throughout.

The script publishes the verified snapshot at `/opt/picture-frame/factory/` and refuses to replace an existing one. A 512 GB card needs space for both the live collection and its protected copy, the operating system, releases, thumbnails and restore workspace. The actual usable capacity determines the limit. The check uses the filesystem's available space. It can reclaim the allocated space of existing regular media after the replacement release passes verification.

| Protected item                     | Contents                                                                                                  |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `release/`                         | Compiled server, shared schemas, built web interface, package metadata and production modules for this Pi |
| `data/catalog.json`                | Original media metadata, default app settings, playlist definitions, order and selected playback          |
| `data/media/`                      | Byte copies of the original gift files under generated names                                              |
| `manifest.json`, `manifest.sha256` | Format version, sizes, SHA-256 of each payload file and a checksum for the manifest                       |

The snapshot omits the owner verifier, browser sessions, temporary codes, Wi-Fi profiles, service environment, SSH files, developer configuration, cursor and thumbnail cache. The UI settings in the catalog are restored. System-only options such as the Pi hostname, upload caps and CEC device remain local to the installation. The root-owned factory directory is inaccessible to the web service. Checksums detect corruption. A second copy on the same microSD cannot protect against card failure.

### 4. Finish and power off

Sign out of the web app. Remove any personal files, keys or unneeded remote access from the OS separately. Check for saved Wi-Fi profiles, including inactive ones.

```sh
nmcli -f NAME,UUID,TYPE,DEVICE connection show
```

The gift script stops before creating the frame identity if it finds Wi-Fi profiles outside the two it manages. If you used Wi-Fi for installation, **move SSH to the Ethernet IP first**. Plug in Ethernet, find its address with `ip -4 -br address show eth0` and open a new SSH session to that address. Confirm the third field of `echo "$SSH_CONNECTION"` matches the Ethernet address. Deleting an active Wi-Fi profile can disconnect an SSH session over Wi-Fi.

From the wired session or local console, run `sudo nmcli connection delete uuid <UUID>` once per personal Wi-Fi profile, replacing `<UUID>` with the actual value. Leave Ethernet, loopback and the managed Stillframe profiles alone. Check the list again before proceeding.

**The next command powers down the Pi.** It generates a stable device ID and a random WPA2 setup password, updates the OS hostname and Avahi advertisement, removes the staging password, saved frame owner, playback cursor and both managed Wi-Fi profiles, creates fresh setup credentials and enables the appliance services for the next boot. It preserves the library and playback selection.

```sh
sudo bash scripts/prepare-for-gifting.sh
```

**Success means the script prints “Prepared PictureFrame-…” and the Pi powers itself off.** If it returns to a prompt with an error, correct the problem and rerun only the gift script. The sealed snapshot is reusable. Manually shutting down a frame still in preparation mode leaves automatic startup disabled.

Wait for shutdown to complete before removing power. Unplug Ethernet. For a quick final check, boot with HDMI, verify that the welcome screen appears and the hotspot matches it. You can power off again with `sudo systemctl poweroff` from the preparer's Ethernet connection. Do not complete ownership pairing on a gift containing preloads. Use a separate test device for the full acceptance checklist below.

## Recipient instructions

1. Connect the display and plug in the frame. Scan the large QR code with your phone camera to join **PictureFrame-…**. If asked, stay connected even though there is no internet. The frame also shows the Wi-Fi name and password.
2. Open the setup page that appears, or type **http://10.42.0.1:8080/** in your browser while connected to the frame. Enter the six digits shown on the display.
3. Pick your home Wi-Fi or enter its name. Enter the home Wi-Fi password. Give the frame a name and choose a separate frame password for your photos. Save that password.
4. Tap **Connect frame**. Your phone will briefly disconnect. Rejoin your home Wi-Fi, then scan the new QR code on the display. If setup reappears, rejoin the frame and try again.
5. Sign in with the frame password. Bookmark the management address. If the name ending in `.local` fails, use the numeric address on the display. **Settings → Show QR code on frame** brings back the link.
6. On iPhone, use Safari's Share menu and choose **Add to Home Screen**. On Android, find **Add to Home screen** or **Install app** in the browser menu. A bookmark also works. No app, certificate or external account is required.

Use a private WPA2-Personal network with IPv4 DHCP and communication between devices. The form accepts an 8–63 character printable ASCII passphrase or a 64-digit hexadecimal PSK. Open, enterprise and WPA3-only networks are outside this setup flow. Internet access is optional.

## Moving, recovery and resets

The frame checks the active NetworkManager profile and local IPv4 address every 20 seconds. It makes three reconnect attempts before starting recovery. Activation timeouts can take a few minutes in total. Internet outages alone do not trigger recovery. Scanning happens **before** the hotspot starts, so a missing or newly powered network can be entered by name.

- **Moved or changed router** — the display shows a smaller setup panel over the current media. Scan it, pair again and enter the new network. Leave **I forgot my frame password** unchecked to keep the current password. Select it to choose a new password after pairing. The change takes effect only after a successful join. Recovery never serves private media on the hotspot.
- **Settings → Wi-Fi & reset → Change or reset Wi-Fi** forgets the home connection and signs out browsers. Photos, playlists, settings and ownership are retained.
- **Forgot frame password?** on the home-network sign-in screen displays a one-use code on the monitor. Enter it in the requesting browser within two minutes and choose a new password. Sign in again. This signs out other browsers and preserves your files. Anyone who can see the code and reach the frame may recover access, so place it on a trusted home network.

## Restore the original gift

All owner actions are in the local web app. The owner needs the phone and the connected monitor. There are no buttons, GPIO controls, external accounts or remote recovery endpoints.

1. Save copies of new files you want to keep. In **Settings → Wi-Fi & reset → Factory reset**, review the warning and enter your frame password. Tap **Show code**.
2. Enter the six digits displayed on the monitor in the same browser. The code lasts two minutes and works once. Type `ERASE` and tap **Erase and restore**. Closing the confirmation dialog cancels the pending code.
3. Keep the power connected. The phone can disconnect once the request is accepted. If checks fail, the app reports that the reset was canceled and keeps your files. Otherwise follow progress on HDMI. The frame reboots into setup with fresh hotspot and pairing credentials.
4. Scan the welcome code and set up the frame as a new owner. The original gift collection, playlists and settings return. Later uploads, edits, passwords and Wi-Fi credentials are removed. Logical deletion may leave recoverable data on a flash card.

### How an offline reset works

The Node app runs under `stillframe` without sudo or write access to the factory image. It creates one empty request file. The installed `stillframe-restore.path` unit starts a separate systemd worker and also watches the persistent marker on boot. Neither HTTP nor the request file accepts command arguments or filesystem paths.

- The Python standard-library worker verifies all checksums, the exact file inventory and available storage. A failure here leaves the current release and user data in place. A successful check writes and syncs a root-only marker tied to the manifest.
- The worker stops the web, media and Wi-Fi helper services. A separate unprivileged MPV instance displays the current step on HDMI. The worker stages the original release, verifies the staged copy and atomically switches the release link before it clears the mutable library.
- It copies and verifies the original gift data, clears the managed network profiles, creates a new hotspot password and syncs writes. Browser sessions and temporary codes lived only in the stopped process. Thumbnails are regenerated on demand from restored originals.
- The marker blocks normal startup and triggers automatic replay after an interruption. If the protected image fails verification during replay, the worker keeps the marker and retries. Power loss before the marker is written leaves the original data intact. Only a successful restore removes the marker and requests a reboot.
- Everything used during reset is already on the Pi. No network downloads, package installation, Git checkout or compilation occur. Wi-Fi loss never triggers a restore.

## Updates, backups and rollback

Run `./scripts/update.sh` from a reviewed, updated checkout as the SSH user. It builds before switching releases, reuses the original password, media and settings, and restarts an already active player. Run `npm ci` again to restore development tools if using this checkout for development. Updates replace the supplied units. Put machine-specific overrides in `systemctl edit` drop-ins.

| Path                                                               | Contents                                                                |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| `/opt/stillframe/current`                                          | Symlink to the active release                                           |
| `/opt/stillframe/previous`                                         | Previous release after an update                                        |
| `/etc/stillframe.env`                                              | Runtime configuration and the temporary staging password before gifting |
| `/etc/stillframe-device`                                           | Random device ID used for the hostname and setup SSID                   |
| `/etc/NetworkManager/system-connections/stillframe-*.nmconnection` | Root-only Wi-Fi profiles                                                |
| `/var/lib/stillframe/owner.json`                                   | Salt and scrypt verifier for the owner                                  |
| `/var/lib/stillframe/reset.json`                                   | Network-only reset intent                                               |
| `/var/lib/stillframe-reset/in-progress`                            | Persistent root-owned factory restore marker                            |
| `/usr/local/lib/stillframe/`                                       | Independent network helper, restore worker and progress cards           |
| `/opt/picture-frame/factory/`                                      | Protected original release and gift data                                |
| `/run/stillframe-request/restore`                                  | Empty request for a confirmed reset                                     |
| `/run/stillframe-screen/`                                          | Temporary HDMI instructions and codes                                   |
| `/var/lib/stillframe/catalog.json`                                 | Library, playlists, playback selection, settings and catalog revision   |
| `/var/lib/stillframe/position.json`                                | Small slideshow cursor tied to the saved revision                       |
| `/var/lib/stillframe/media/`                                       | Original bytes under generated UUID names                               |
| `/var/lib/stillframe/previews/`                                    | One JPEG still per original                                             |
| `/run/stillframe-mpv/player.sock`                                  | Private, temporary IPC socket                                           |

Back up the data directory, device ID and environment file privately on media you control. Keep backups separate for each device. For a consistent copy, pause uploads and stop `stillframe.service` during the backup, then start it again. Keep an eye on old releases under `/opt/stillframe/releases`. The installer retains them for rollback. To roll back the application after an update, verify the previous release exists, then switch the symlink and restart. If the unit definitions changed, restore them from the matching checkout and run `sudo systemctl daemon-reload` first.

```sh
test -d /opt/stillframe/previous && sudo ln -sfn "$(readlink /opt/stillframe/previous)" /opt/stillframe/current
sudo systemctl restart stillframe-mpv.service stillframe.service
```

For a legacy migration before gifting, restore the old player with `sudo systemctl disable --now stillframe.service stillframe-mpv.service` followed by `sudo systemctl enable --now picture-frame.service`.

## Uninstall or start over

This is an administrator tool for a dedicated Pi. For the recipient's normal reset, use [Restore the original gift](#restore-the-original-gift). Use Ethernet or the local console for uninstallation. Back up any files you need first.

If the Pi has an older checkout, copy just the two files from the project root on your computer. Replace the SSH destination with the Pi's Ethernet address.

```sh
scp scripts/uninstall.sh scripts/uninstall.py pi@raspberrypi.local:~/photoframe/scripts/
```

On the Pi, preview a clean removal with the following commands. The preview makes no changes.

```sh
cd ~/photoframe
sudo bash scripts/uninstall.sh --dry-run --purge
```

Choose one mode.

| Command                                  | Confirmation | Effect                                                                                                       |
| ---------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------ |
| `sudo bash scripts/uninstall.sh`         | `UNINSTALL`  | Keep the live library, thumbnails, playlists and display settings for reinstallation.                        |
| `sudo bash scripts/uninstall.sh --purge` | `PURGE`      | **Permanently delete the live library**, including uploads, playlists and settings in `/var/lib/stillframe`. |

Both modes stop and disable Stillframe, remove the installed releases, service files, helpers, device identity, credentials and two managed network profiles. If a Stillframe Wi-Fi profile is active, the script also asks for `DISCONNECT`. It refuses to interrupt a factory restore. Only the packaged paths are managed. The source checkout, OS packages, hostname, system accounts and groups, personal Wi-Fi profiles, SSH settings and legacy player stay in place.

**Both modes preserve `/opt/picture-frame/factory/`.** Reinstall with `bash scripts/install.sh` as your regular user to get a fresh preparation password. After a purge the live library starts empty. Reinstallation does not import the factory copy and a new snapshot cannot overwrite it. A future factory reset still restores the original sealed gift and app version.

Before [finishing gift preparation](#4-finish-and-power-off), check for personal Wi-Fi profiles even after a purge. The gift script will stop if any remain.

## Using the frame

- **Library** accepts JPEG, PNG, static WebP, GIF including animation, MP4 and WebM. Choose several files or drop them onto the page. Uploads run one at a time with progress. A failed item leaves earlier successful uploads intact. Phone HEIC and MOV files need exporting to a supported format on another device.
- Tap a thumbnail to show it immediately. Tap the name or ellipsis for a full preview, rename or permanent delete. Renaming changes the display name. Deletion also removes playlist references. A video preview is on demand and uses byte ranges. The browser needs codec support for that preview.
- Single photos stay up indefinitely. Single GIFs and videos loop. Previous and next wrap in library or playlist order. **Fit** preserves the whole picture, **Fill** crops to cover, and **Stretch** changes aspect ratio.
- For still photos over 3,840 pixels on either side, MPV scales the decoded frame to a 3,840-pixel long edge before sending it to the GPU. The original file stays intact. No resized copy is stored. GIFs and videos bypass this filter.
- **Playlists** lets you choose media, reorder with arrows, shuffle, repeat and set seconds per still or GIF. Videos advance at MPV end-of-file. Shuffle visits each item once per cycle. Without repeat, the player stops after the last item.
- **Settings** controls the display name, fallback playlist, default duration, orientation in 90° steps, scaling and automatic playback. The frame name is a label, separate from the OS hostname. Automatic playback selects the first upload and restores the last selection at boot, including its paused state. With no selection, it tries the default playlist and then the newest item. With automatic playback disabled, a restored selection opens paused. Recovery restarts the current file from its beginning. Settings also shows storage, player connectivity and sign-out.

## Configuration and local access

Edit `/etc/stillframe.env` with `sudoedit` and restart `stillframe.service` after changes. Restarting invalidates all sessions. The staging credential has no effect after gifting. Use one instance per data directory. The packaged units and activation probe assume the packaged data and socket paths.

| Variable         | Pi default                        | Purpose                                                                              |
| ---------------- | --------------------------------- | ------------------------------------------------------------------------------------ |
| `NETWORK`        | `nm`                              | `off` during preparation, `mock` on loopback for development, `nm` for the appliance |
| `FRAME_PASSWORD` | Unset                             | Generated only for staging, removed by the gift script                               |
| `HOST`, `PORT`   | `0.0.0.0`, `8080`                 | Keep these defaults for hotspot routing and Avahi.                                   |
| `PLAYER`         | `mpv`                             | `mock` for simulation                                                                |
| `DATA_DIR`       | `/var/lib/stillframe`             | Private catalog and assets                                                           |
| `MPV_SOCKET`     | `/run/stillframe-mpv/player.sock` | Unix socket                                                                          |
| `MAX_UPLOAD_MB`  | `1024`                            | Maximum MiB per file                                                                 |
| `MAX_STORAGE_MB` | Unset                             | Optional total MiB for originals, in addition to the disk reserve                    |
| `MAX_FILES`      | `20`                              | Files per selection or multipart request                                             |
| `SECURE_COOKIE`  | `false`                           | Enable only with HTTPS                                                               |
| `CEC_DEVICE`     | Unset                             | Optional Linux CEC device                                                            |

**Use a trusted private LAN.** HTTP sends passwords, cookies and media without transport encryption. Never forward the port, enable a public tunnel or expose a reverse proxy to the internet. The API accepts loopback, private IPv4 and IPv6 unique-local addresses. Restrict firewall access to your own Wi-Fi subnet. On ordinary LAN HTTP the manifest and icons are available and the app works without a service worker. With a trusted HTTPS origin, the production client registers a worker for the static shell only. It never caches API calls or personal media. For an optional LAN-only HTTPS proxy preserve Host including port, restrict access to private clients, disable request buffering and support the configured upload size. `SECURE_COOKIE=true` requires HTTPS for management sign-in. The standard display links still point to HTTP and the hotspot needs direct HTTP access.

The server uses opaque random HttpOnly, SameSite=Strict sessions with a 12-hour limit and in-memory revocation. It throttles login attempts. All writes require a custom header and check the browser's Origin. No cross-origin API access is enabled. See [OWASP session guidance](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html). The web and player services run as separate unprivileged accounts with no sudo access. MPV has video/render access and read access to originals. The web account has no DRM groups. The player socket grants control only to its owner and the dedicated IPC group. Never publish or proxy that socket, since [MPV IPC supports powerful commands](https://mpv.io/manual/stable/#json-ipc).

The app can request fixed network operations over a private, mode 0600 systemd socket. A short-lived root helper validates requests again and manages only the two Stillframe profiles on `wlan0`. Wi-Fi credentials pass over the socket and into [NetworkManager keyfiles](https://networkmanager.pages.freedesktop.org/NetworkManager/NetworkManager/nm-settings-keyfile.html). They stay out of process arguments, the catalog and application logs. The hotspot QR image lives in volatile runtime storage.

A separate oneshot service loads only the `ip stillframe` nftables table. It redirects port 80 to 8080 for the setup address and drops forwarding from the hotspot subnet. The [NetworkManager shared-mode DNS configuration](https://networkmanager.pages.freedesktop.org/NetworkManager/NetworkManager/nm-settings-nmcli.html#ipv4.method) applies to all shared connections on this dedicated device. Reserve `10.42.0.0/24` for setup. Captive prompts depend on the phone. HTTPS traffic is never intercepted.

### Optional monitor schedule

The feature needs HDMI-CEC on both devices. Many computer monitors lack it. Without an accessible adapter and `cec-ctl`, the UI disables scheduling and playback continues normally. The schedule controls monitor power only. Times use the Pi's local time zone. Check `timedatectl` and monitor settings.

Install `v4l-utils` and `acl`. Identify the connected adapter with `ls -l /dev/cec*`. For `/dev/cec0`, grant only that adapter to the web service with an ACL. To reapply it after reboot, add the following line to a new `/etc/udev/rules.d/90-stillframe-cec.rules` file.

```udev
SUBSYSTEM=="cec", KERNEL=="cec0", RUN+="/usr/bin/setfacl -m u:stillframe:rw /dev/%k"
```

Run `sudo setfacl -m u:stillframe:rw /dev/cec0` for the current boot. Set `CEC_DEVICE=/dev/cec0` and restart the web service. Use Settings to test both boundaries. A display may ignore a command even if the adapter acknowledges it. See the [cec-ctl manual](https://manpages.debian.org/unstable/v4l-utils/cec-ctl.1.en.html).

## Architecture and API

See [the state machine and API design](PLAN.md). The owner verifier and NetworkManager profiles survive reboot. Pairing tickets expire in ten minutes. The management session lasts up to twelve hours.

- `server/network` handles pairing, bounded retries, connection verification and network resets. First setup saves the owner after a verified handoff. A network reset only forgets the managed home profile.
- `server/playback/cards.ts` draws local QR cards. The [MPV bitmap overlay](https://mpv.io/manual/stable/#command-interface-overlay-add) keeps playing media visible during recovery.
- `web/src` contains the React UI. Vite bundles fonts, the sample image and client code into `dist/web`. Only visible management pages poll state. ETags avoid unchanged catalog transfers.
- `shared/schema.ts` defines strict Zod contracts and common types. Fastify validates inputs and constructs checked JSON responses. `server/auth.ts` authenticates before body processing.
- `server/media.ts` streams each file into private staging. It checks size, allowed extension, MIME, signature, selected demuxer and video dimensions. FFmpeg extracts a single bounded JPEG preview with one decoder thread. There is no video conversion or full video buffer. One upload request runs at a time. A 512 MiB appliance reserve (64 MiB in development and staging) and 64-megapixel input limit protect the device.
- `server/store.ts` serializes changes, syncs temporary files and atomically renames on the same volume. Ordinary slideshow steps write only the position. A full update invalidates any stale cursor. Invalid catalogs fail startup instead of silently wiping the library.
- `server/playback` owns selection, shuffled order, pause-aware timers, IPC responses, timeouts and reconnection with capped backoff. MPV renders via `gpu` and DRM using preferred mode and `hwdec=auto`. Decoder availability depends on the Pi, OS, MPV build and video codec. See the [MPV manual](https://mpv.io/manual/stable/). `server/display.ts` isolates CEC commands.

All routes below use the `/api` prefix. Send a session cookie after login, `X-Stillframe: 1` for every write and `Content-Type: application/json` for JSON bodies. The upload endpoint takes multipart files. Error responses include a readable `error` field. The server accepts only the operations below.

| Method and path                                            | Request or result                                                                                                                                                                         |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET /setup                                                 | Public setup phase, recovery flag, paired status and retry message                                                                                                                        |
| POST /setup/pair                                           | Six-digit `code` string, sets a short-lived setup cookie                                                                                                                                  |
| GET /setup/networks                                        | Paired hotspot clients receive SSIDs and signal levels                                                                                                                                    |
| POST /setup/connect                                        | Paired clients send `ssid` and `password`. First setup also requires `frameName` and `ownerPassword`. Paired recovery accepts an optional `newPassword`. Returns 202 before radio handoff |
| POST /display/qr                                           | Show the management link for two minutes, or until the first upload on an empty frame                                                                                                     |
| POST /reset/network                                        | Signed-in request, returns 202 and forgets home Wi-Fi                                                                                                                                     |
| POST /access/code, POST /access/recover                    | Request a LAN-only monitor challenge, then send `code` and `newPassword` with the same recovery cookie                                                                                    |
| POST /reset/factory/code, DELETE /reset/factory/code       | Signed-in owner sends `password` to display a one-use code or cancels it                                                                                                                  |
| POST /reset/factory                                        | Same session sends `code` and `confirmation` equal to `ERASE`. Returns 202 after service handoff                                                                                          |
| GET /reset/factory                                         | Authenticated preflight status and rejection message                                                                                                                                      |
| POST /login, POST /logout                                  | `{"password":"…"}` to sign in, empty body to sign out                                                                                                                                     |
| GET /state                                                 | Catalog, settings, current selection, playback order and device status                                                                                                                    |
| POST /media                                                | One or more files. A multipart batch commits together.                                                                                                                                    |
| GET /media/:id, GET /media/:id/preview                     | Original or still preview                                                                                                                                                                 |
| PATCH /media/:id, DELETE /media/:id                        | `{"name":"New title"}` or remove                                                                                                                                                          |
| POST /playback                                             | `{"action":"show","id":"…"}`, `{"action":"playlist","id":"…"}`, or one of play, pause, previous, next, stop in the action field                                                           |
| POST /playlists, PUT /playlists/:id, DELETE /playlists/:id | Create, replace or remove. Send name, items (ordered UUIDs), shuffle, repeat and duration (seconds or null).                                                                              |
| PUT /settings                                              | Replace the settings object from GET /state                                                                                                                                               |

## Verification and troubleshooting

Run `npm run lint` to check the server, web app, service worker, scripts and tests. ESLint ignores intentionally unused names that start with `_`, such as `_request`. Use `npm run lint -- --fix` to apply automatic fixes. Prettier handles formatting separately.

Run `npm run check`, `npm test` and `npm run build` after `npm ci`. The suite uses Node's test runner, temporary storage, actual FFmpeg fixtures, Fastify injection, a mock player and an IPC peer. On Linux set `TEST_MPV=/usr/bin/mpv npm test` to also run real MPV with null output. The headless test covers loading, rotation, scaling, bitmap overlays, pause, replacement and EOF. On Linux or WSL with Python 3, `npm run test:factory` also exercises the real file restoration and uninstall logic inside temporary directories with simulated device actions. It covers corruption, low space, staged verification, interrupted copies, credential rotation and preservation of the protected snapshot. The loopback web mock uses monitor code **357924**. A normal development server has no system reset worker and cannot erase a device.

For a rendered playback test on Linux with MPV, Mesa, Xvfb and xauth, run the following from the project root. It checks the pixels in MPV's output for two large portrait JPEGs after switching from video. Physical HDMI, CEC, hardware video decoding and memory headroom still need verification on the intended setup.

```sh
TEST_MPV=/usr/bin/mpv TEST_MPV_GPU=1 LIBGL_ALWAYS_SOFTWARE=1 xvfb-run -a node --import tsx --test tests/mpv.test.ts
```

### Preview the HDMI screens

After `npm run build`, run `node scripts/preview-screens.mjs`. Open `welcome.png`, `management.png` and `recovery.png` in `dist/previews/`. The previews use sample credentials and addresses. They stay outside the web app and the source archive. The network tests decode the rendered QR codes and check the setup credentials and management URL.

### Hardware acceptance checklist

1. Boot without Ethernet or a router. Check HDMI, phone scanning, the manual fallback and the list of nearby networks. Try a deliberately wrong home password and confirm the protected AP returns.
2. Pair on a LAN without internet. Check the management QR, Avahi hostname, numeric URL and sign-in. Confirm the hotspot disappears. Close the browser, play a 4K sample and restart the player and web service independently. Check `free -h` and `systemd-cgtop` while uploading a large file. Verify slideshow selection after a cold boot.
3. Disconnect the router's upstream link while leaving its LAN on. Playback and local management should continue. Turn off the router to test recovery. Check the overlay and verify that a saved session cannot open a private preview. Recover onto a different network and sign in again.
4. On expendable sample data, verify both reset workflows and reboot during recovery. Delete one original, upload a new file and change the default playlist. Reject a wrong confirmation code, then complete a restore offline and close the browser. Check HDMI progress, reboot, changed hotspot password, original files and playlist order, new thumbnails and fresh ownership. Compare the protected checksums before and after. Test CEC boundaries if enabled.

### Troubleshooting

| Symptom                                       | Check                                                                                                                                                                                                                                                                                                                                                     |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pi login prompt after gifting                 | Check `sudo grep '^NETWORK=' /etc/stillframe.env` and `systemctl is-enabled stillframe.service stillframe-mpv.service`. If you see `NETWORK=off` and disabled services, [finish gift preparation](#4-finish-and-power-off). Reuse the existing snapshot. Changing the flag or enabling just the player skips device identity and hotspot setup.           |
| Unsure whether installation finished          | Run `systemctl is-active stillframe.service` and `curl -fsS http://127.0.0.1:8080/api/setup` on the Pi. Expect `active` and a JSON response with a `phase` field. If either check fails, inspect `sudo journalctl -u stillframe.service -n 40 --no-pager`.                                                                                                |
| Wi-Fi and factory reset are locked or missing | On the Pi, check `sudo grep '^NETWORK=' /etc/stillframe.env`. With `NETWORK=off`, follow [Prepare a gift](#prepare-a-gift). Changing the flag manually skips required setup. With `NETWORK=nm`, complete phone setup and sign in as the owner. On older releases, look under **Connect to your frame** for Wi-Fi and below **Storage** for factory reset. |
| Reset canceled                                | Read the phone message. The preparer can check the sealed copy and space with `sudo python3 -EsB /usr/local/lib/stillframe/factory.py verify`. Never delete the factory directory.                                                                                                                                                                        |
| Restoration paused                            | Leave power on. Check `systemctl status stillframe-restore.path stillframe-restore.service` and `journalctl -u stillframe-restore.service -b` during servicing. Preserve the marker. A damaged card needs a known-good offline backup.                                                                                                                    |
| Hotspot missing                               | Check the WLAN country, `rfkill list`, `nmcli device status` and `systemctl status NetworkManager stillframe-network.socket stillframe`. Verify AP support with `nmcli -f WIFI-PROPERTIES device show wlan0`.                                                                                                                                             |
| No portal                                     | Stay connected to the frame, use the full HTTP setup URL, disable automatic switching to mobile data and check `systemctl status stillframe-portal`. Check `sudo nft list table ip stillframe`.                                                                                                                                                           |
| Wi-Fi keeps returning to setup                | Check WPA2-Personal, signal and DHCP. Enter the exact SSID manually. Check `nmcli -g GENERAL.CONNECTION,IP4.ADDRESS device show wlan0` without displaying secrets.                                                                                                                                                                                        |
| Name fails                                    | Scan the display again or use the IP fallback. Check `systemctl status avahi-daemon` and router multicast and client isolation settings.                                                                                                                                                                                                                  |
| Player offline                                | Inspect `journalctl -u stillframe-mpv -u stillframe -b --no-pager`. Check `ls -l /run/stillframe-mpv/`. The socket should be group-accessible, mode 0660. Restart MPV to recreate it.                                                                                                                                                                     |
| Photo previews work but HDMI is black         | Select one photo and run `sudo -u stillframe /usr/bin/node --input-type=module - < scripts/verify-player.mjs` from the source folder on the Pi. For a 3648 × 5472 photo, expect a 2560 × 3840 GPU frame. Check `sudo journalctl -u stillframe-mpv -u stillframe -n 40 --no-pager` for rendering errors.                                                   |
| Black screen or DRM error                     | Confirm another process is not using DRM. Check `ls -l /dev/dri`, HDMI connection and the unit's video/render groups. Inspect `mpv --vo=gpu --gpu-context=drm --drm-mode=help`. Keep the legacy unit enabled until visual verification.                                                                                                                   |
| Upload rejected                               | Check free storage, the configured size/count limits, extension and codec, FFmpeg availability and the 30-second limit per probe or preview step. A busy player can still play while files upload.                                                                                                                                                        |
| Stutter on 4K video                           | Check decoder use in the MPV journal and memory with `free -h`. Try a known hardware-supported file. Prepare alternative encodes on another computer.                                                                                                                                                                                                     |
| Browser cannot connect                        | Verify Wi-Fi peer access, hostname/IP, port and `systemctl status stillframe`. A browser must use HTTPS when secure cookies are enabled.                                                                                                                                                                                                                  |
| Settings fail to load                         | Stop the app and preserve a copy of the data directory. Inspect the logs and restore a known-good backup. Avoid editing live JSON.                                                                                                                                                                                                                        |

### Bundled assets

The HDMI screens share the web app’s `frame.svg` logo. The two local TTF files in `web/public/display/` are static weights 500 and 700 of the Latin DM Sans web font from `@fontsource-variable/dm-sans`, exported with FontTools. The license is included in `web/public/third-party-licenses.txt`. The frame renders the landscape, text and codes offline.

The optional sample and sign-in photo is [Lake Minnewanka by James Wheeler](https://unsplash.com/photos/mountain-reflection-in-lake-minnewanka-XuAxyq0uRT0) under the [Unsplash License](https://unsplash.com/license). DM Sans and Lucide icons are packaged locally. The running application makes no requests to these providers.
