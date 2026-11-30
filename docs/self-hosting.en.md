# Self-hosting DSH Mobile

[中文](self-hosting.md)

The app's interface and the server's messages are in Chinese.

## Pick one

| Option | For | You need | Who your data passes through |
| --- | --- | --- | --- |
| **A. Public service** | Using it right now | Nothing | Nobody when direct; otherwise the public server forwards it |
| **B. Home / office only** | Phone and computer on the same Wi-Fi | An always-on computer with Docker | Only your LAN |
| **C. Tailscale or similar** | Away from home, without a public server | Tailscale on phone and computer | Your own encrypted network |
| **D. Your own cloud server** | Several people, or your own domain | A server and a domain | Nobody when direct; otherwise your server forwards it |

B and C are the closest to "just P2P": the service runs on your own computer and depends on nobody's public server.

### Can it be P2P with no server at all?

No. The phone has to load the page, sign in and exchange connection details with the computer (signaling) somewhere before a direct link can open. That somewhere can be your own computer (B or C).

Direct links are automatic in all four options: direct when it works, through the service otherwise. The 直连 (direct) / 经服务器 (relayed) badge under the session title shows which.

## B. LAN only

Find this computer's LAN IP (macOS: `ipconfig getifaddr en0`; Linux: `hostname -I`) and use it instead of `192.168.1.10`:

```bash
git clone https://github.com/walt7870/dsh-mobile.git && cd dsh-mobile
echo 'PUBLIC_ORIGIN=http://192.168.1.10:18930' > .env
docker compose up -d --build
```

Open `http://192.168.1.10:18930/dsh/` on the phone, then [connect a computer](#connect-a-computer).

- Plain HTTP is not encrypted: people on the same network may see your password and sessions. Use it on networks you trust; on public Wi-Fi use C.
- Browsers allow the microphone on HTTPS only, so **voice input does not work** here, and neither does installing as an offline app. Everything else does, including the direct link.
- If the IP changes, edit `.env`, run `docker compose up -d` and pair again. A fixed IP on the router avoids that.

## C. Tailscale

Sign phone and computer in to the same tailnet and enable MagicDNS and HTTPS certificates. Replace `my-mac.example.ts.net` with this computer's full name:

```bash
git clone https://github.com/walt7870/dsh-mobile.git && cd dsh-mobile
cat > .env <<'EOF'
PUBLIC_ORIGIN=https://my-mac.example.ts.net
RELAY_BIND=127.0.0.1
EOF
docker compose up -d --build
tailscale serve --bg 18930
```

With Tailscale on, open `https://my-mac.example.ts.net/dsh/` on the phone. It is HTTPS, so voice works.

> Written from Tailscale's documented usage and not tested yet. B is tested; D was tested with a local certificate, not with a real domain.

## D. Your own server

Point the domain at the server and open ports 80 and 443:

```bash
git clone https://github.com/walt7870/dsh-mobile.git && cd dsh-mobile
cat > .env <<'EOF'
DOMAIN=dsh.example.com
PUBLIC_ORIGIN=https://dsh.example.com
RELAY_BIND=127.0.0.1
TRUST_PROXY=true
EOF
chmod 600 .env
docker compose --profile https up -d --build
```

Caddy obtains the certificate. Open `https://dsh.example.com/dsh/` on the phone.

If you already run nginx, leave out `--profile https` and proxy to `127.0.0.1:18930` with [deploy/openresty-location.conf](../deploy/openresty-location.conf).

## Connect a computer

1. Open your address on the phone and register.
2. On the computer, run the install command **shown on your own page** (it carries your address), then restart DSH desktop:
   ```bash
   curl -fsSL https://your-address/dsh/install.sh | bash
   ```
3. Tap 添加电脑 (Add computer) and send the whole command it shows in any DSH session, e.g. `/mobile pair ABCD-1234 https://your-address/dsh/`. Keep the address at the end, or the plugin contacts the public service.

**Close registration once your accounts exist**: add `ALLOW_REGISTER=false` to `.env` and run `docker compose up -d` (with `--profile https` for D).

On Android, install the [official app](https://www.niuwancheng.cn/dsh/download/dsh-mobile.apk) (1.0.4+) and enter your address under 使用自己的服务器 on the sign-in page, or use Chrome's "Add to Home Screen". On iPhone, use Safari's "Add to Home Screen".

On a Windows computer run `irm https://your-address/dsh/install.ps1 | iex` in PowerShell.

## Maintenance

For D, write `docker compose --profile https …`.

| Task | Command |
| --- | --- |
| Status / logs | `docker compose ps`, `docker compose logs -f relay` |
| Upgrade | `git pull && docker compose up -d --build` |
| Back up (accounts and devices; no sessions) | `docker compose stop relay && docker compose cp relay:/data ./backup && docker compose start relay` |
| Reset a password | `docker compose exec relay node main.js reset-password <user>` |
| Stop | `docker compose down` (`-v` deletes the accounts) |

After upgrading the service, send `/mobile update` in DSH on the computer and restart DSH; no need to pair again (the phone reminds you).

## Options (in `.env`)

| Variable | Meaning |
| --- | --- |
| `ALLOW_REGISTER` | Whether sign-up is open, default `true` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Email codes for sign-up; without them no email is needed |
| `FEISHU_APP_ID`, `FEISHU_APP_SECRET` | Feishu sign-in; redirect URL `{PUBLIC_ORIGIN}/dsh/api/auth/feishu/callback` |
| `ICE_SERVERS` | Comma-separated STUN URLs; defaults to a built-in list |
| `TURN_URLS`, `TURN_SECRET` | Optional TURN for when hole punching fails (still encrypted), see below |

**TURN (optional)**: only for a Linux server with a public address. Without it the service itself forwards. Add `TURN_SECRET=<long random string>` and `TURN_URLS=turn:your-domain:3478` to `.env`, open 3478 (TCP/UDP) and 49160–49200 (UDP), and start with `--profile turn`

The computer downloads the speech model (26 MB) from Hugging Face on first use. To mirror it: `node scripts/fetch-asr-model.mjs` downloads it and prints the folder; then `docker compose exec relay mkdir -p /data/models` and `docker compose cp <folder> relay:/data/models/`.

## Troubleshooting

| What you see | What to do |
| --- | --- |
| 请求来源不被信任，请用 … 打开 | The address differs from `PUBLIC_ORIGIN`; use the one in the message |
| Back at sign-in after signing in | `PUBLIC_ORIGIN` is https but the page was opened over http |
| The phone cannot open the page | Different network, router "AP isolation", or a firewall blocking port 18930 |
| Pairing code invalid | The address at the end is missing, or 10 minutes have passed |
| 电脑不在线 (computer offline) | DSH is closed or the plugin is missing; send `/mobile status` on the computer |
| Always 经服务器 (relayed) | The two networks cannot connect directly; everything still works |
| Going back to the public service | Send `/mobile forget` on the computer first, then pair with a code from the public site |
| Forgot the password | With mail: 忘记密码？ on the sign-in page; without: the administrator runs the reset command above |
| 安全码变了 (safety code changed) | Normal after reinstalling the plugin: compare it with `/mobile status` first. Otherwise do not continue |
| 还不信任这部手机 (phone not trusted) | `/mobile lock` is on; send the `/mobile allow …` shown on the page |
