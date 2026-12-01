<p align="center"><img src="design/icon/dsh-mobile-icon.svg" width="96" height="96" alt="DSH Mobile"></p>

# DSH Mobile (dsh-mobile)

<p align="center"><a href="README.md">中文</a> · <b>English</b></p>

Follow and continue your DeepSeek Harness (DSH) desktop sessions from your phone. Sessions, replies and tool calls stay in step with the desktop in real time. From the phone you can type or speak a message, start a session, stop the current run, approve actions and answer DSH's questions. Data goes peer-to-peer (WebRTC) when a direct connection is possible and falls back to the relay server otherwise.

Live: <https://www.niuwancheng.cn/dsh/> (the website and the app are one page; Android gets an APK, iPhone uses Safari's "Add to Home Screen"). The interface is in Chinese.

> DSH Mobile is a third-party plugin and mobile client for DeepSeek Harness. It is not an official DeepSeek product.

## Features

| | |
| --- | --- |
| Real-time sync | The phone reads and writes the very sessions the desktop DSH is using (the plugin calls DSH's own API as if it were another desktop window), not a copy |
| Conversations | Send messages, start sessions; queue or interject while a run is going; stop the run at any time |
| Voice | Speak a task: audio goes to your own computer, where the plugin recognizes it with a small offline model and text appears as you speak; optional auto-send after a pause; replies can be read aloud (the phone's own speech engine) |
| Approvals and questions | DSH's approvals and `ask_user_question` prompts show up as cards on the phone; whichever side answers first wins |
| Session list | Grouped by workspace folder, collapsible, long folders show the latest 5; search; running / waiting-for-you badges |
| Reading | Each run's process (reasoning + tool calls) folds into one line; long messages fold; Markdown, tables, code blocks |
| Accounts | Username and password sign-up (email code), Feishu sign-in (optional), several computers per account, removing a computer revokes it immediately |
| Connection | Peer-to-peer WebRTC data channel first, automatic fallback to the relay |
| Android app | WebView shell, so pages update without a new APK; the shell checks for and installs its own updates |

## Pick a setup

| | Public service | Self-hosted: LAN | Self-hosted: Tailscale | Self-hosted: cloud server |
| --- | --- | --- | --- | --- |
| For | Starting right now | Home or office only | Away from home, no public server | Several people, your own domain |
| You need | Nothing | A computer with Docker | Docker + Tailscale | A server + a domain |
| Voice input | Yes | No (browsers require HTTPS) | Yes | Yes |
| Android app | As is | Enter your address in the app | Enter your address in the app | Enter your address in the app |
| How | [Getting started](#getting-started) | [Steps](docs/self-hosting.en.md#b-lan-only) | [Steps](docs/self-hosting.en.md#c-tailscale) | [Steps](docs/self-hosting.en.md#d-your-own-server) |

All of them prefer a direct peer-to-peer link automatically. **P2P with no server at all is not possible** (the phone must load the page and exchange connection details with the computer somewhere first), but that somewhere can be your own computer: the LAN and Tailscale setups.

## Architecture

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/architecture-en-dark.svg">
  <img src="docs/images/architecture-en-light.svg" alt="Architecture: the phone talks to the relay over HTTPS and WSS, the plugin on the computer dials out to the relay, and when both ends can reach each other data goes over a WebRTC peer-to-peer channel">
</picture>

- **What the server does**: accounts, pairing, per-account forwarding, and exchanging WebRTC connection details (signaling). Two devices on the internet need at least one place they can both reach to find each other the first time, so "no server at all" is not possible; once the direct channel is up, session data no longer passes through the server.
- **No open ports on the computer**: the plugin dials out to the relay; the direct channel uses STUN hole punching (and the local network when both are on it).
- **Direct whenever it works**: once the phone is connected to the relay and the computer is online, the phone starts setting up a WebRTC data channel (up to 20 s, the same window the computer allows) while requests keep flowing through the relay. When the channel opens, new requests and subscriptions move to it and open session subscriptions are re-established on it. A failed attempt is retried after 3 s, 10 s and 30 s, then every minute; switching networks (Wi-Fi ⇄ mobile data) or bringing the app back to the foreground retries at once. When a working direct link drops (`disconnected` for more than 4 s, `failed`, or the channel closing), traffic returns to the relay and the direct link is set up again about a second later. Both paths carry the same frames (long frames are split into 32,000-character pieces on the data channel), so every feature works on either.
- **The app shows which path is in use**: the computer and session headers carry a "直连 (direct) / 正在直连… (connecting directly) / 经服务器 (via server)" badge. Tapping it shows:
  - Route: same local network, direct over the internet (NAT traversal), or through TURN, read from the candidate pair WebRTC selected.
  - Round trip: phone ⇄ computer when direct, phone ⇄ server when relayed.
  - Why it is relayed: direct turned off, browser without WebRTC, networks that cannot reach each other, or the computer declined (too many direct links or an old plugin), with a countdown to the next automatic attempt and a "retry now" button.
- **Slim session payloads**: only the events the phone displays are sent. Duplicate streaming steps, model context and tool definitions are dropped, tool output is cut at 8000 characters, and WebSocket permessage-deflate is on. One page of history went from 208 KB to 87 KB on the wire.
- **Fast first load**: prerendered at build time, split per page, startup requests issued in parallel early. On a simulated 4G phone the main content appears in 0.65 s instead of 1.3 s.
- **Speech is recognized on the computer**: the phone downsamples the microphone to 16 kHz 16-bit mono and sends a frame every 200 ms over the direct channel or the relay (about 43 KB/s). The plugin runs [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) (WebAssembly, no native dependencies) in a worker thread with the streaming Chinese model `streaming-zipformer-small-ctc-zh-int8` (26 MB), about 25× faster than real time, and streams the text back as you speak. The model is downloaded on first use to `~/.config/dsh-mobile/models/`, from the relay's mirror first and then Hugging Face, and checked against a pinned SHA-256. The worker (about 200 MB) is released after 10 idle minutes. The phone and the app need no model, and no third-party speech service is involved.

### How the data stays consistent

The phone keeps no copy of the sessions. The plugin calls DSH's in-process API as another desktop window would, so the phone reads and writes the same data the desktop is using: there is nothing to merge and no conflicts. The relay stores accounts and devices only, never session content.

```mermaid
sequenceDiagram
    autonumber
    participant P as Phone
    participant B as Plugin (computer)
    participant D as DSH desktop
    P->>B: Open a session: session/follow
    B->>D: openWireStream (the same API a desktop window uses)
    D-->>P: Snapshot: recent messages + current sequence + reply in progress
    loop While the session runs
        D-->>P: New events (messages, tool calls, status)
        D-->>P: Streaming reply chunks (shown live, replaced by the final record)
    end
    P->>B: Send / stop / answer approvals and questions
    B->>D: dispatchRpc
    Note over P,D: Actions taken on the desktop reach the phone through the same event stream
    P--xB: Disconnect (network change, app in background)
    P->>B: Reconnect, subscribe again, catch up from a fresh snapshot: nothing lost or repeated
```

| What | Where it comes from |
| --- | --- |
| Session list | `session/list` once, then DSH's `$events`; re-read when a session is added, removed, or changes status or title |
| Session content | `session/follow`: a snapshot, then events pushed one by one; older history is paged by sequence number when scrolling up (`session/events`) |
| Sent messages | Shown as "sending" right away, replaced by DSH's record once it lands |
| Approvals and questions | Arrive on DSH's interaction stream; answering on either side clears both |
| Disconnects | Automatic reconnect with backoff (at most every 15 s), then a fresh subscription and snapshot |
| Switching direct ⇄ relay | Open session subscriptions are re-established on the new path and caught up from a snapshot |
| Computer offline | The phone says the computer is offline; what is already loaded stays readable, sending is disabled; no offline cache on the phone |

The protocol lives in `packages/protocol`; the DSH 0.2.x internal API we rely on is documented (in Chinese) in [docs/dsh-remote-api.md](docs/dsh-remote-api.md).

## Repository layout

| Path | Contents |
| --- | --- |
| `packages/protocol` | `dsh-mobile.v1` frames, the allowlist of DSH namespaces the phone may call, payload slimming, WebRTC signaling and chunking |
| `packages/bridge` | DSH plugin `dsh-suixing` (`dsh-mobile-bridge` before 0.4): `/mobile pair <code> \| status \| on \| off \| forget \| update \| lock \| phones …`; relay connection and WebRTC ([werift](https://github.com/shinyoshiaki/werift-webrtc), pure TypeScript, bundled into one file); speech recognition (`asr.ts` + `asr-worker.ts`, sherpa-onnx WebAssembly) |
| `packages/relay` | Relay server (Node 24, one file, `node:sqlite`, no native dependencies): accounts, email verification, Feishu OAuth, pairing, WebSocket forwarding, static pages |
| `packages/app` | Vite + Preact web app (PWA), which is also the home page (prerendered at build time) |
| `android/` | Android shell app; `build.sh` needs no Gradle (javac → d8 → aapt2 → apksigner) |
| `site/install.sh` | One-line installer for the desktop plugin |
| `deploy/` | Deploy script, nginx location block, environment template |
| `design/icon/` | Icon sources |
| `docs/` | DSH internal API notes, README diagrams (`docs/images/`) |
| `scripts/` | Build, screenshots, performance, end-to-end and peer-to-peer test doubles; `conn-e2e.mjs` checks the connection badge; `draw-architecture.mjs` draws the architecture diagram |
| `tests/` | vitest: relay integration tests, transcript building, payload slimming, chunking, speech text |

## Getting started

These are the steps for the public service; to run your own, see [docs/self-hosting.en.md](docs/self-hosting.en.md).

1. Open the site on your phone, download the Android app or use "Add to Home Screen" on iPhone, then sign up and sign in.
2. Install the plugin on your computer (macOS / Linux, DSH desktop 0.2.x):
   ```bash
   curl -fsSL https://www.niuwancheng.cn/dsh/install.sh | bash
   ```
   The script puts the plugin in `~/.dsh/plugins/dsh-suixing`, adds it to DSH's desktop profile (after a backup); then restart DSH. On Windows run `irm https://www.niuwancheng.cn/dsh/install.ps1 | iex` in PowerShell. If you have 0.3, run it again to upgrade, no need to pair again; from 0.4 on, `/mobile update` does it.
3. In the app, tap "Add computer" to get a pairing code, then send `/mobile pair <code>` in any DSH session.

> The plugin is not on npm; install it with this script or the plugin package. `dsh-mobile-bridge` on npm is a different project.

## Development

```bash
pnpm install
pnpm test                                  # vitest
pnpm typecheck && (cd packages/app && pnpm exec tsc --noEmit -p .)
node scripts/build-static.mjs              # web app (with prerendered home), plugin package, APK, manifest.json → static/web; relay → packages/relay/dist
SKIP_APK=1 node scripts/build-static.mjs   # skip rebuilding the APK
DATA_DIR=./data STATIC_DIR=./static PUBLIC_ORIGIN=http://127.0.0.1:18930 node packages/relay/dist/main.js
node scripts/draw-architecture.mjs         # redraw docs/images/architecture-*.svg
```

- **Debugging the plugin locally**: add `"dsh-suixing": "link:<this repo>/packages/bridge"` to `dependencies` in `~/.dsh/profiles/desktop/package.json` and to `dsh.profile.bundles`; run `pnpm --filter dsh-suixing build` and restart DSH; `/mobile pair <code> http://127.0.0.1:18930/dsh/` connects to a local relay.
- **Test doubles that need no real DSH**: `scripts/fake-device.mjs` (fixed sessions, for UI review); `scripts/p2p-harness.ts` (the real plugin connection code plus a fake DSH API, for browser ⇄ plugin WebRTC and voice); `scripts/voice-e2e.mjs` (local relay + the harness + Chrome with a WAV file as the microphone: model download from the mirror, live text, send, auto-send on pause); `scripts/asr-harness.ts` (the plugin's recognizer alone; runs under DSH's bundled Electron with `ELECTRON_RUN_AS_NODE=1`).
- **Other scripts**: `probe.mjs` / `probe-live.mjs` call the DSH API through the relay; `shot-*.mjs` take screenshots; `perf.mjs` measures home page load; `e2e-ask.mjs` sends a message from the phone UI and answers a question; `dsh-command.mjs` types a command into the DSH window over the debugging port (start DSH with `--remote-debugging-port=9333`); `icons.mjs` renders icon bitmaps. Scripts that need an account read it from the `U` / `P` environment variables.

## Deployment

To run your own, use Docker Compose: [docs/self-hosting.en.md](docs/self-hosting.en.md). Below is the script deployment used by the public site.

The relay is one Docker container (`node:24-alpine` running `main.js`), behind nginx / OpenResty for HTTPS, mounted under the site's `/dsh/` path.

1. Create `/etc/dsh-mobile/relay.env` (mode 0600) on the server from [deploy/relay.env.example](deploy/relay.env.example):

   | Variable | Meaning |
   | --- | --- |
   | `PUBLIC_ORIGIN`, `BASE_PATH` | Public address, e.g. `https://example.com`; `BASE_PATH` is always `/dsh` (the web app is built for it) |
   | `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` / `SMTP_FROM` | Email codes for sign-up; without `SMTP_HOST` email verification is off |
   | `FEISHU_APP_ID` / `FEISHU_APP_SECRET` | Feishu custom app; redirect URL `{PUBLIC_ORIGIN}{BASE_PATH}/api/auth/feishu/callback` |
   | `ICE_SERVERS` | Comma-separated `stun:` / `turn:` URLs; defaults to a built-in list (Xiaomi, Bilibili and Mango TV, which work in mainland China, plus Cloudflare and Google) |
   | `TURN_URLS`, `TURN_SECRET` | Optional TURN (coturn `use-auth-secret`): signed-in phones get credentials valid for 12 hours |
   | `ALLOW_REGISTER`, `TRUST_PROXY` | Whether sign-up is open; whether to trust the reverse proxy's client IP |

2. Include [deploy/openresty-location.conf](deploy/openresty-location.conf) (with the WebSocket upgrade headers) in the site's server block, test the config and reload nginx.
3. Speech model mirror (once): `DEPLOY_SSH=root@your-server deploy/deploy.sh models` puts the model in `/var/lib/dsh-mobile/models/` on the server, served by the relay at `/dsh/download/models/`. Without the mirror the plugin downloads from Hugging Face directly (slow from mainland China).
4. Deploy: `DEPLOY_SSH=root@your-server deploy/deploy.sh` (build → upload to `/opt/dsh-mobile/releases/<time>` → switch `current` → restart the container → health check). After changing only the environment, use `deploy/deploy.sh restart`.

Your own deployment needs no code changes: the pages, QR codes, install command and pairing command use `PUBLIC_ORIGIN`. From 1.0.4 the Android app can be pointed at another server on the sign-in or account page (https on the internet, http allowed on a LAN).

## Android app

- The shell loads the live `/dsh/` page, so page changes take effect on deploy; a new APK is only needed for icon, version or native changes.
- Releasing: bump `versionCode` (+1) / `versionName` in `android/AndroidManifest.xml` and `BuildInfo.java`, write release notes in `android/release.json`, then deploy. `/dsh/download/manifest.json` carries the version, size and notes.
- From 1.0.3: microphone (`WebChromeClient.onPermissionRequest` + `RECORD_AUDIO`, granted to this site's pages only) and read-aloud (system `TextToSpeech`, called from the page through `DSHApp.speak`). On older versions the page asks the user to update when they tap the microphone.
- From 1.0.2: the app checks for updates on launch (at most every 6 hours; also from the account page), downloads in-app and hands the file to the system `PackageInstaller`. It does not use `DownloadManager`, which waits for a "validated" network that many phones sold in China (without Google's connectivity check) never report.
- The signing key lives in `~/.config/dsh-mobile/android/` (created by the first `build.sh` run, not in the repo). With a new key, installed copies cannot be upgraded in place, so back it up.

## Security

- The phone has the same power as a DSH window on the computer, so the plugin only lets through the session, workspace, skills, file reference and approval/question namespaces (`ALLOWED_NAMESPACES`); plugin management, settings, terminals and the rest are refused on the computer.
- Passwords use salted scrypt; login sessions and device credentials are stored as hashes only; state-changing endpoints require a custom header and check the origin; sign-in, sign-up, pairing and email codes are rate-limited; pairing codes are 8 characters, valid for 10 minutes, single use.
- **End-to-end encryption (plugin 0.4.0+)**: what the relay forwards is sealed with session keys from a Noise `XX_25519_ChaChaPoly_SHA256` handshake (`packages/protocol/src/e2e.ts`, checked against the published vectors); the relay sees ciphertext and sizes. WebRTC signaling travels inside, which ties the DTLS channel to both identities.
- **Impersonating the computer**: the phone remembers the computer's key on first use and stops if it changes or encryption disappears. The safety code in the phone's connection sheet and in `/mobile status` on the computer must match; compare it once at the start.
- **Impersonating a phone**: by default any phone signed in to the account may connect. After `/mobile lock` the computer accepts only known phone keys, which keeps out the server and a stolen account alike; `/mobile allow <code>` adds one. While unlocked, a malicious server could still pose as a phone.
- **Not covered**: the server delivers the web page, so a malicious server could deliver a modified one. If you do not trust the public service, run your own.
- Password recovery: a mailed code (which ends all sign-ins), or `node main.js reset-password <user>` by the administrator.
- Known limitation: every phone connection uses the computer DSH's owner permissions; there are no per-device permission levels yet.

## Verification and limitations

- End-to-end encryption: published vectors, tampering / replay / downgrade, lock and allow are unit-tested; safety code, key-change warning, lock and TURN were run with Chrome + the real plugin + a fake DSH.
- Installers: `install.sh` and `install.ps1` (PowerShell 7.7 on macOS): install, migration from the 0.3 name, third-party package left alone, `/mobile update`. Not run on real Windows.
- Automated tests: relay (CSRF/origin, sign-up and sign-in, email codes, single-use pairing, forwarding, cross-account isolation, offline, device removal), transcript building, payload slimming, chunking, speech text cleanup.
- Real DSH desktop 0.2.2-rc.1: message from the phone → DSH asks a question → answered on the phone, shown on the desktop in sync.
- Direct connection: Chrome ⇄ plugin (werift) set up a data channel through STUN on one machine and loaded a session. The badge's four states (direct, connecting, relayed because direct is off, relayed after a failed attempt plus retry now) are checked in Chrome by `scripts/conn-e2e.mjs` (the failure is simulated by withholding ICE candidates). The same script checks that after a failed first attempt the phone gets to direct on its own (about 8 s later in the latest run), and that when the computer drops a direct link the phone notices within about 10 s and is direct again 1–6 s later. Self-hosting over LAN HTTP and Caddy HTTPS was run with Docker through sign-up, the install script, pairing and a direct link (Chrome + the real plugin + a fake DSH; HTTPS with a local certificate). Hole-punching success between real devices on different networks (mobile data ⇄ home broadband) has not been measured. When both ends are behind symmetric NAT the direct channel fails and the relay is used (the public service runs no TURN; your own can, tested in Chrome with relay-only ICE).
- Android: install, update banner, in-app update and switching to an own server and back tested on an emulator (API 34); not tested on a physical phone. iOS has not been tested on a device.
- Voice: Chrome (WAV file as microphone) ⇄ local relay ⇄ the real plugin recognizer passes end to end; the recognizer was also run under DSH's bundled Electron 44 / Node 24. Not yet tested with a physical phone's microphone; read-aloud only has unit tests for its text handling. The model is for Mandarin only: English words in mixed speech come out poorly, and it adds no punctuation (a comma is inserted at each pause).
- Approval cards (`approval/request`) share the code path with questions but have not been triggered under a real approval policy.

More detail: [docs/dsh-remote-api.md](docs/dsh-remote-api.md) (DSH API), [design/icon/README.md](design/icon/README.md) (icon), both in Chinese.

## License

[MIT](LICENSE)
