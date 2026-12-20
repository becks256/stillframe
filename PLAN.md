# Stillframe appliance design

The Pi is the only server. Fastify serves the local React bundle and a typed JSON API. The phone can disappear at any point. The server owns the catalog, slideshow clock, owner sessions, provisioning transitions and retry timers. An independent unprivileged MPV service owns HDMI. Its private IPC client can also show a temporary setup card without changing the saved selection. During recovery a small QR panel overlays playing media.

## Network and trust boundaries

One NetworkManager radio switches modes. Snapshot nearby SSIDs before starting the AP, then offer that list and manual entry. Never interrupt the AP to refresh a list. A systemd socket accepts only the service account. Its short-lived helper has a fixed wlan0 and two fixed NetworkManager profiles. It can start the setup AP, join, retry or forget the managed network. Only NetworkManager keyfiles contain Wi-Fi secrets. Use standard input for secrets and suppress diagnostic payloads. NetworkManager handles DHCP and DNS. Redirect cleartext captive probes to http://10.42.0.1:8080/ while the AP is up. Avahi advertises the device-specific OS hostname.

Initial pairing requires physical access to the screen. A six-digit challenge issues a short, single-use setup session. The owner chooses a separate frame password. Store only its salted scrypt verifier outside the catalog. The Wi-Fi switch invalidates sessions, so sign in afresh at the new origin. Recovery keeps media private. A paired user can explicitly choose a new password when joining Wi-Fi. A separate staging mode supports preloading on a trusted network. It is disabled before gifting.

## Transitions

| State        | On entry                                                                                                         | Next                                                                                                  |
| ------------ | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| unconfigured | No owner. Scan, start protected AP, show credentials, URL and code                                               | Correct code → provisioning                                                                           |
| provisioning | Paired phone can select Wi-Fi and, on first setup, enter name and frame password                                 | Submit → connecting. Expiry → previous AP state                                                       |
| connecting   | Acknowledge before disconnecting. Stop AP, activate target, require the managed profile and a local IPv4 address | Verified → connected. Failure → restore AP with new code and retry instructions                       |
| connected    | AP off, show management QR and IP after handoff. Poll local link only                                            | Repeated failed local reconnects → recovery. Network reset → recovery. Confirmed erase → unconfigured |
| recovery     | Keep owner and library, continue local playback, show AP panel                                                   | Pair → reconnect and optionally recover access                                                        |

Reconstruct state from the owner file and NetworkManager on boot. Retry failed AP startup. An ownerless interrupted setup always returns to pairing. Never check a public endpoint.

## Contracts

All paths below are under /api. Shared Zod schemas validate payloads. Write requests require the same origin and X-Stillframe header. Errors return an error string.

| Access  | Contract                                                                                                                                                                           |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Public  | GET /setup returns phase, recovery flag, retry message and paired status. Never return the pairing code or credentials.                                                            |
| Hotspot | POST /setup/pair with code sets a temporary HttpOnly cookie. GET /setup/networks lists SSIDs with signal strength for that cookie.                                                 |
| Paired  | POST /setup/connect with ssid and password, plus frameName and ownerPassword only for first setup. Return 202 before changing modes.                                               |
| Home    | POST /login with password, POST /logout. Existing authenticated /state, /media, /playlists, /playback and /settings contracts remain. Add orientation, quota and device addresses. |
| Owner   | POST /display/qr, POST /reset/network and POST /reset/factory. Require an explicit confirmation phrase and current password for erasure.                                           |

## Delivery order

1. Add the state machine, mock network, access gates and failed handoff tests.
2. Wire the hardware helper, HDMI cards, system services and gift preparation.
3. Build the phone setup, recovery, settings and progressive web app. Add storage limits.
4. Verify scripted flows, browser layouts, media fixtures, real headless MPV where available and document physical acceptance tests.

## Offline factory restore

The factory image is a separate, root-owned copy at /opt/picture-frame/factory. It contains the production release, original media and validated default catalog including playlists and settings. SHA-256 and file lengths cover the entire payload. Snapshot creation publishes once by atomic rename. Only the preparer can create it.

1. The owner authenticates again at POST /api/reset/factory/code. Only HDMI receives the random, two-minute challenge. POST /api/reset/factory requires that session, code and the explicit ERASE confirmation.
2. A fixed empty request file under /run triggers a systemd path unit. The worker reads no paths or commands from Node. It verifies the image and free space, then syncs a root-only marker under /var/lib/stillframe-reset. Rejected checks preserve the running installation.
3. The marker blocks both normal units. The independent worker stops them, shows progress through a separate unprivileged DRM player, stages and verifies the release and restores gift data. NetworkManager clears the managed profiles and gets a fresh setup secret. The worker syncs changes before removing the marker and rebooting.
4. The path unit also watches the marker on boot. Replay validates the same manifest and can repeat any interrupted step. A failed restore keeps the marker. The web app has no privileged command interface.
5. Wi-Fi recovery has no restore trigger. Physical pairing on the temporary network can authorize a new management password without granting media access on that network.
