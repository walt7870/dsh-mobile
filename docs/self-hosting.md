# 自己部署 DSH 随行

[English](self-hosting.en.md)

## 先选一种方式

| 方式 | 适合 | 需要准备 | 数据经过谁 |
| --- | --- | --- | --- |
| **A. 官方服务** | 想马上用 | 无 | 直连时不经过服务器；打不通时经官方服务器转发 |
| **B. 只在家里 / 办公室用** | 手机和电脑在同一 Wi-Fi | 一台常开的电脑，装 Docker | 只在你的局域网 |
| **C. Tailscale 等组网** | 外出也要用，但不想要公网服务器 | 手机和电脑都装 Tailscale | 你自己的加密组网 |
| **D. 自己的云服务器** | 多人用，或要自己的域名 | 一台服务器和一个域名 | 直连时不经过服务器；打不通时经你的服务器转发 |

B 和 C 最接近「直接 P2P」：服务就跑在你自己的电脑上，不依赖任何人的公网服务器。

### 能不能完全不要服务器，直接 P2P？

不能。手机要先从某处打开网页、登录，并和电脑交换连接信息（信令），之后才能直连。但这个「某处」可以是你自己的电脑（方式 B、C）。

直连是自动的，四种方式都不用额外设置：能直连就直连，打不通自动走服务。会话页标题下的「直连 / 经服务器」标记显示当前走哪条路。

## B. 只在局域网用

查出这台电脑的局域网 IP（macOS：`ipconfig getifaddr en0`；Linux：`hostname -I`），替换下面的 `192.168.1.10`：

```bash
git clone https://github.com/walt7870/dsh-mobile.git && cd dsh-mobile
echo 'PUBLIC_ORIGIN=http://192.168.1.10:18930' > .env
docker compose up -d --build
```

手机打开 `http://192.168.1.10:18930/dsh/`，然后看[连接电脑](#连接电脑)。

- 局域网里的 HTTP 没有加密，同一网络里的人可能看到登录密码和会话内容。只在信任的网络里用，公共 Wi-Fi 请用 C。
- HTTP 下浏览器不给麦克风权限，**语音输入不能用**；也不能安装成离线应用。其余功能正常，直连也能用。
- IP 变了要改 `.env` 并重新 `docker compose up -d`，再重新配对。建议在路由器里给电脑固定 IP。

## C. Tailscale

手机和电脑登录同一个 Tailscale 账号，并在管理后台开启 MagicDNS 与 HTTPS 证书。把 `my-mac.example.ts.net` 换成 `tailscale status` 里这台电脑的完整域名：

```bash
git clone https://github.com/walt7870/dsh-mobile.git && cd dsh-mobile
cat > .env <<'EOF'
PUBLIC_ORIGIN=https://my-mac.example.ts.net
RELAY_BIND=127.0.0.1
EOF
docker compose up -d --build
tailscale serve --bg 18930
```

手机开着 Tailscale 打开 `https://my-mac.example.ts.net/dsh/`。有 HTTPS，所以语音可用。

> 这一节按 Tailscale 的公开用法编写，尚未实测；B 已实测；D 用本机证书实测，未用真实域名申请证书。

## D. 自己的服务器

域名解析到服务器，放行 80 和 443（443 用于 HTTPS，80 用于自动申请证书）：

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

Caddy 自动申请证书。手机打开 `https://dsh.example.com/dsh/`。

已经有 nginx 时不要加 `--profile https`，用 [deploy/openresty-location.conf](../deploy/openresty-location.conf) 反向代理到 `127.0.0.1:18930`。

## 连接电脑

1. 手机打开你的地址，注册账号。
2. 电脑上运行**你自己页面上显示的**安装命令（地址已经换成你的），再重启 DSH 桌面版：
   ```bash
   curl -fsSL https://你的地址/dsh/install.sh | bash
   ```
3. 手机点「添加电脑」，把页面上的整条命令发到任意 DSH 会话，例如 `/mobile pair ABCD-1234 https://你的地址/dsh/`。末尾的地址不能省，否则插件会去连官方服务。

**注册完自己的账号后请关闭注册**：在 `.env` 加 `ALLOW_REGISTER=false`，再运行 `docker compose up -d`（方式 D 加 `--profile https`）。

手机端：
- Android 可以装[官方 App](https://www.niuwancheng.cn/dsh/download/dsh-mobile.apk)（1.0.4 及以上），在登录页点「使用自己的服务器」填你的地址；也可以用 Chrome「添加到主屏幕」。
- iPhone 用 Safari 打开，选「添加到主屏幕」。

Windows 电脑在 PowerShell 运行 `irm https://你的地址/dsh/install.ps1 | iex`。

## 日常维护

以下命令，方式 D 都写成 `docker compose --profile https …`。

| 要做什么 | 命令 |
| --- | --- |
| 看状态 / 日志 | `docker compose ps`、`docker compose logs -f relay` |
| 升级 | `git pull && docker compose up -d --build` |
| 备份（账号与设备，不含会话） | `docker compose stop relay && docker compose cp relay:/data ./backup && docker compose start relay` |
| 重置某人的密码 | `docker compose exec relay node main.js reset-password <用户名>` |
| 停止 | `docker compose down`（加 `-v` 会删除账号数据） |

升级服务后，在电脑的 DSH 里发送 `/mobile update` 再重启 DSH，插件就会一起更新，不用重新配对（手机上也会提示）。

## 可选配置（写在 `.env`）

| 变量 | 作用 |
| --- | --- |
| `ALLOW_REGISTER` | 是否开放注册，默认 `true` |
| `SMTP_HOST`、`SMTP_PORT`、`SMTP_USER`、`SMTP_PASS`、`SMTP_FROM` | 注册需要邮箱验证码；不设就不需要邮箱 |
| `FEISHU_APP_ID`、`FEISHU_APP_SECRET` | 飞书登录，重定向 URL 填 `{PUBLIC_ORIGIN}/dsh/api/auth/feishu/callback` |
| `ICE_SERVERS` | 逗号分隔的 STUN 地址，默认用内置列表 |
| `TURN_URLS`、`TURN_SECRET` | 可选的 TURN，打洞失败时转发（仍加密），见下 |

**TURN（可选）**：只适合有公网地址的 Linux 服务器。不配也能用，打洞失败时会走服务本身；配了可以减轻它的压力。在 `.env` 加 `TURN_SECRET=<随机长字符串>` 和 `TURN_URLS=turn:你的域名:3478`，放行 3478（TCP/UDP）和 49160–49200（UDP），启动时加 `--profile turn`

语音模型（26 MB）首次使用时由电脑从 Hugging Face 下载。下载慢时可以把模型放到服务的 `/data/models/` 作镜像：先用 `node scripts/fetch-asr-model.mjs` 下载，它会打印模型目录，再用 `docker compose cp <目录> relay:/data/models/` 放进去（先 `docker compose exec relay mkdir -p /data/models`）。

## 遇到问题

| 现象 | 处理 |
| --- | --- |
| 「请求来源不被信任，请用 … 打开」 | 打开的地址和 `PUBLIC_ORIGIN` 不一致，用提示里的地址 |
| 登录后又回到登录页 | `PUBLIC_ORIGIN` 是 https，实际却用 http 打开 |
| 手机打不开网页 | 不在同一网络、路由器开了「AP 隔离」，或电脑防火墙拦了 18930 端口 |
| 配对失败：配对码无效 | 命令末尾漏了你的地址，或配对码过了 10 分钟 |
| 「电脑不在线」 | DSH 没开，或没装好插件；在电脑上发 `/mobile status` 看原因 |
| 一直「经服务器」 | 两端网络打不通，功能不受影响；见 [README](../README.md) 的架构说明 |
| 想换回官方服务 | 电脑上先发 `/mobile forget`，再用官方页面的配对码配对 |
| 忘记密码 | 配了邮件：登录页「忘记密码？」；没配：管理员用上面的重置命令 |
| 「安全码变了」 | 电脑重装过插件属正常，先核对 `/mobile status` 的安全码；没动过就不要继续 |
| 「还不信任这部手机」 | 电脑开了 `/mobile lock`，在电脑上发页面给出的 `/mobile allow …` |
