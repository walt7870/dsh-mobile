<p align="center"><img src="design/icon/dsh-mobile-icon.svg" width="96" height="96" alt="DSH 随行"></p>

# DSH 随行（dsh-mobile）

<p align="center"><b>中文</b> · <a href="README.en.md">English</a></p>

在手机上查看和继续电脑上的 DeepSeek Harness（DSH）桌面版会话：会话、回复、工具调用和桌面端实时一致；可以打字或说话发消息、新建会话、停止本轮、批准操作、回答 DSH 的提问。能直连时数据走点对点（WebRTC），连不上自动改走服务器中转。

线上体验：<https://www.niuwancheng.cn/dsh/>（官网与应用是同一个页面；Android 提供安装包，iPhone 用 Safari 添加到主屏幕）。

> DSH 随行是 DeepSeek Harness 的第三方扩展插件与移动端，不是 DeepSeek 官方产品。

## 功能

| | |
| --- | --- |
| 实时同步 | 手机读写的是电脑上 DSH 正在用的同一份会话（插件以「另一个桌面窗口」的身份调用 DSH 自己的接口），不是副本 |
| 继续对话 | 发消息、新建会话；运行中可以排队或插话；随时停止本轮 |
| 语音 | 说话下达任务：声音传到你自己的电脑，由插件用轻量离线模型识别，边说边出字；可停顿后自动发送；回复可朗读（手机自带语音引擎） |
| 确认与回答 | DSH 的审批与 `ask_user_question` 提问在手机上弹出卡片，任一端先回答即可 |
| 会话列表 | 按工作区文件夹分组、可折叠，长文件夹只显示最近 5 个；搜索；运行中 / 待确认状态 |
| 对话阅读 | 执行过程（思考 + 工具调用）折叠成一行；长消息折叠；Markdown、表格、代码块 |
| 账号 | 用户名密码注册（邮箱验证码）、飞书登录（可选）、多台电脑、移除后凭据立即失效 |
| 连接 | 点对点直连（WebRTC 数据通道）优先，失败自动回退到服务器中转 |
| Android App | WebView 外壳，页面热更新；外壳自带版本检查与应用内更新 |

## 选一种用法

| | 官方服务 | 自己部署：局域网 | 自己部署：Tailscale | 自己部署：云服务器 |
| --- | --- | --- | --- | --- |
| 适合 | 马上开始用 | 只在家里或办公室用 | 外出也用，不要公网服务器 | 多人使用、自己的域名 |
| 准备 | 无 | 装有 Docker 的电脑 | Docker + Tailscale | 服务器 + 域名 |
| 语音输入 | 可用 | 不可用（浏览器要求 HTTPS） | 可用 | 可用 |
| Android App | 直接用 | 在 App 里填你的地址 | 在 App 里填你的地址 | 在 App 里填你的地址 |
| 怎么做 | [使用](#使用) | [步骤](docs/self-hosting.md#b-只在局域网用) | [步骤](docs/self-hosting.md#c-tailscale) | [步骤](docs/self-hosting.md#d-自己的服务器) |

都会自动优先点对点直连。**完全不要服务器的 P2P 做不到**（手机要先从某处打开网页并和电脑交换连接信息），但这个「某处」可以是你自己的电脑，也就是局域网和 Tailscale 两种方式。

## 架构

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/architecture-zh-dark.svg">
  <img src="docs/images/architecture-zh-light.svg" alt="架构：手机经 HTTPS 与 WSS 连接中转服务，电脑上的插件主动连出到中转服务；两端能打通时走 WebRTC 点对点数据通道">
</picture>

- **服务器做什么**：账号、配对、按账号转发，以及给 WebRTC 交换连接信息（信令）。互联网上的两台设备第一次互相找到对方，至少需要一个双方都能访问的地方，所以「完全不要服务器」做不到；直连建立后，会话数据不再经过服务器。
- **电脑不开放端口**：插件主动连出到中转服务；直连靠 STUN 打洞（同一局域网时走局域网）。
- **能直连就直连**：手机连上中转服务、电脑在线后，立即尝试建立 WebRTC 数据通道（最多等 20 秒，与电脑端一致），期间请求照常走中转。通道打开后，新的请求和订阅改走直连，正在订阅的会话自动在新通道上重新订阅。没打通时在 3 秒、10 秒、30 秒后再试，之后每分钟一次；手机切换网络（Wi-Fi ⇄ 流量）或 App 回到前台时立即再试。用着的直连断开（连接 `disconnected` 超过 4 秒、`failed`，或通道关闭）时退回中转，约 1 秒后重新建立直连。两条路传的是同样的帧（直连时长帧按 3.2 万字符分片），所以功能完全一样。
- **界面上能看到当前走哪条路**：电脑页和会话页标题下有「直连 / 正在直连… / 经服务器」标记。点开可以看到：
  - 线路：同一局域网、公网直连（NAT 穿透）或经 TURN，由 WebRTC 选中的候选对判断。
  - 往返延迟：直连时是手机到电脑，经服务器时是手机到服务器。
  - 经服务器的原因：直连已关闭、浏览器不支持、网络打不通，或电脑端拒绝（连接数已满或插件版本较旧），并显示下次自动重试的倒计时，可以立即重试。
- **会话内容瘦身**：只传手机显示要用的事件，去掉回复里重复的流式过程、模型上下文、工具定义等，工具输出截到 8000 字；WebSocket 开启 permessage-deflate。实测一页历史在线路上从 208 KB 降到 87 KB。
- **首页加载**：构建时预渲染、按页面拆包、启动请求提前并行；手机 4G 模拟下首屏主要内容从 1.3 秒降到 0.65 秒。
- **语音识别在电脑上做**：手机把麦克风音频降到 16 kHz、16 bit 单声道，每 200 ms 一帧经直连或中转发给插件（约 43 KB/s）；插件在工作线程里用 [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx)（WebAssembly，无原生依赖）跑流式中文模型 `streaming-zipformer-small-ctc-zh-int8`（26 MB），识别速度约为实时的 25 倍，边说边回传文字。模型在首次使用时下载到 `~/.config/dsh-mobile/models/`，先从中转服务的镜像取、再回退到 Hugging Face，按固定的 SHA-256 校验；空闲 10 分钟后释放内存（工作线程约 200 MB）。这样手机和 App 不需要内置模型，也不依赖第三方语音服务。

### 数据怎么保持一致

手机上没有会话副本。插件以「另一个桌面窗口」的身份调用 DSH 进程内的接口，手机读写的就是电脑上正在用的那一份，所以不存在合并和冲突；中转服务只存账号与设备，不存会话内容，转发的内容端到端加密。

```mermaid
sequenceDiagram
    autonumber
    participant P as 手机
    participant B as 插件（电脑）
    participant D as DSH 桌面版
    P->>B: 打开会话：session/follow
    B->>D: openWireStream（与桌面窗口相同的接口）
    D-->>P: 快照：最近消息 + 当前序号 + 正在生成的回复
    loop 会话进行中
        D-->>P: 新事件（消息、工具调用、状态）
        D-->>P: 回复流式片段（逐字显示，写定后以正式记录替换）
    end
    P->>B: 发消息 / 停止 / 回答审批与提问
    B->>D: dispatchRpc
    Note over P,D: 桌面上的操作经同一条事件流出现在手机上
    P--xB: 断线（网络切换、App 进入后台）
    P->>B: 自动重连后重新订阅，拿新快照补齐，不丢不重
```

| 内容 | 怎么来的 |
| --- | --- |
| 会话列表 | `session/list` 读一次，之后订阅 DSH 的 `$events`，有会话新增、删除、状态或标题变化时重读 |
| 会话内容 | `session/follow`：快照 + 之后逐条推送的事件；往上翻时按序号分页取更早的历史（`session/events`） |
| 发出的消息 | 先在界面显示「发送中」，DSH 记录后以它的那条为准 |
| 审批与提问 | 跟着 DSH 的交互事件流过来，任一端先回答，两端同时消失 |
| 断线 | 自动重连（退避，最长 15 秒一次），重连后重新订阅并用新快照补齐 |
| 切换直连 / 中转 | 正在订阅的会话在新通道上重新订阅，同样用快照补齐 |
| 电脑离线 | 显示「电脑不在线」，已加载的内容仍可看，不能发消息；手机不做离线缓存 |

- 协议定义在 `packages/protocol`；摸清的 DSH 0.2.x 内部接口见 [docs/dsh-remote-api.md](docs/dsh-remote-api.md)。

## 目录

| 目录 | 内容 |
| --- | --- |
| `packages/protocol` | `dsh-mobile.v1` 帧定义、手机端可调用的 DSH 命名空间白名单、会话内容瘦身、WebRTC 信令与分片 |
| `packages/bridge` | DSH 插件 `dsh-suixing`（0.4 前叫 `dsh-mobile-bridge`）：`/mobile pair <配对码> \| status \| on \| off \| forget \| update \| lock \| phones …`；中转连接与 WebRTC 直连（[werift](https://github.com/shinyoshiaki/werift-webrtc)，纯 TypeScript，打包成单文件）；语音识别（`asr.ts` + `asr-worker.ts`，sherpa-onnx WebAssembly） |
| `packages/relay` | 中转服务（Node 24 单文件，`node:sqlite`，无原生依赖）：账号、邮箱验证、飞书 OAuth、配对、WebSocket 转发、静态页面 |
| `packages/app` | Vite + Preact 网页应用（PWA），同时是首页（构建时预渲染） |
| `android/` | Android 外壳 App，`build.sh` 不依赖 Gradle（javac → d8 → aapt2 → apksigner） |
| `site/install.sh` | 电脑插件一键安装脚本 |
| `deploy/` | 部署脚本、nginx location、环境变量模板 |
| `design/icon/` | 图标源文件 |
| `docs/` | DSH 内部接口说明、README 架构图（`docs/images/`） |
| `scripts/` | 构建、截图、性能测量、端到端与直连测试替身；`conn-e2e.mjs` 验证连接方式标记；`draw-architecture.mjs` 生成架构图 |
| `tests/` | vitest：中转服务集成测试、会话转写、内容瘦身、分片、朗读文本处理 |

## 使用

以下是官方服务的步骤；自己部署见 [docs/self-hosting.md](docs/self-hosting.md)。

1. 手机打开站点，下载 Android App 或在 iPhone 上「添加到主屏幕」，注册并登录。
2. 电脑（macOS / Linux，DSH 桌面版 0.2.x）安装插件：
   ```bash
   curl -fsSL https://www.niuwancheng.cn/dsh/install.sh | bash
   ```
   脚本把插件放到 `~/.dsh/plugins/dsh-suixing`，加入 DSH 的 desktop 配置（先备份），然后重启 DSH。Windows 在 PowerShell 运行 `irm https://www.niuwancheng.cn/dsh/install.ps1 | iex`。装过 0.3 的再运行一次即可升级，不用重新配对；0.4 起用 `/mobile update` 更新。
3. 在 App 里点「添加电脑」拿到配对码，在任意 DSH 会话里发送 `/mobile pair 配对码`。

> 插件没有发布到 npm，只通过上面的脚本或插件包安装。npm 上的 `dsh-mobile-bridge` 是另一个项目，与本项目无关。

## 开发

```bash
pnpm install
pnpm test                                  # vitest
pnpm typecheck && (cd packages/app && pnpm exec tsc --noEmit -p .)
node scripts/build-static.mjs              # 网页应用（含首页预渲染）、插件包、APK、manifest.json → static/web；中转服务 → packages/relay/dist
SKIP_APK=1 node scripts/build-static.mjs   # 不重新打 APK
DATA_DIR=./data STATIC_DIR=./static PUBLIC_ORIGIN=http://127.0.0.1:18930 node packages/relay/dist/main.js
```

- **本机调试插件**：在 `~/.dsh/profiles/desktop/package.json` 的 `dependencies` 加 `"dsh-suixing": "link:<本仓库>/packages/bridge"`，并加进 `dsh.profile.bundles`；`pnpm --filter dsh-suixing build` 后重启 DSH；`/mobile pair <配对码> http://127.0.0.1:18930/dsh/` 连本地中转。
- **不连真实 DSH 的测试替身**：`scripts/fake-device.mjs`（固定会话，界面评审用）；`scripts/p2p-harness.ts`（运行真实插件连接模块 + 假 DSH 接口，验证浏览器 ⇄ 插件的 WebRTC 直连和语音）；`scripts/voice-e2e.mjs`（本地中转 + 上面的替身 + Chrome 用 WAV 文件模拟麦克风，验证模型从镜像下载、边说边出字、发送、停顿自动发送）；`scripts/asr-harness.ts`（只测插件的识别模块，可用 DSH 自带的 Electron 以 `ELECTRON_RUN_AS_NODE=1` 运行）。
- **其他脚本**：`probe.mjs` / `probe-live.mjs` 经中转直接调 DSH 接口；`shot-*.mjs` 截图；`perf.mjs` 测首页加载；`e2e-ask.mjs` 手机界面发消息并回答提问；`dsh-command.mjs` 通过调试端口在 DSH 窗口输入命令（DSH 需以 `--remote-debugging-port=9333` 启动）；`icons.mjs` 生成图标位图。需要账号的脚本从环境变量 `U` / `P` 读取测试账号。

## 部署

自己用推荐 Docker Compose，见 [docs/self-hosting.md](docs/self-hosting.md)。下面是官方站点用的脚本部署方式。

中转服务是一个 Docker 容器（`node:24-alpine` 直接运行 `main.js`），前面由 nginx / OpenResty 提供 HTTPS，挂在站点的 `/dsh/` 路径下。

1. 服务器上创建 `/etc/dsh-mobile/relay.env`（0600），模板见 [deploy/relay.env.example](deploy/relay.env.example)：

   | 变量 | 说明 |
   | --- | --- |
   | `PUBLIC_ORIGIN`、`BASE_PATH` | 对外地址，例如 `https://example.com`；`BASE_PATH` 固定为 `/dsh`（网页按此路径构建） |
   | `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` / `SMTP_FROM` | 注册邮箱验证码；不设 `SMTP_HOST` 则关闭邮箱验证 |
   | `FEISHU_APP_ID` / `FEISHU_APP_SECRET` | 飞书自建应用；重定向 URL 填 `{PUBLIC_ORIGIN}{BASE_PATH}/api/auth/feishu/callback` |
   | `ICE_SERVERS` | 逗号分隔的 `stun:` / `turn:` 地址；不设时用内置列表（国内可用的小米、哔哩哔哩、芒果 TV，以及 Cloudflare、Google） |
   | `TURN_URLS`、`TURN_SECRET` | 可选 TURN（coturn `use-auth-secret`）：只给已登录的手机发 12 小时有效的临时凭据 |
   | `ALLOW_REGISTER`、`TRUST_PROXY` | 是否开放注册；是否信任反向代理的客户端 IP |

2. 在站点的 server 块里 include [deploy/openresty-location.conf](deploy/openresty-location.conf)（含 WebSocket 升级头），检查并重载 nginx。
3. 语音模型镜像（一次）：`DEPLOY_SSH=root@your-server deploy/deploy.sh models`，把模型放到服务器的 `/var/lib/dsh-mobile/models/`，由中转服务在 `/dsh/download/models/` 提供。不放镜像时插件会直接从 Hugging Face 下载（国内较慢）。
4. 部署：`DEPLOY_SSH=root@your-server deploy/deploy.sh`（构建 → 上传到 `/opt/dsh-mobile/releases/<时间>` → 切换 `current` → 重启容器 → 健康检查）。只改了环境变量时用 `deploy/deploy.sh restart`。

自建部署不用改代码：页面、二维码、安装命令和配对命令自动使用 `PUBLIC_ORIGIN`。Android App 1.0.4 起可以在登录页或账号页改服务器地址（外网必须 https，局域网可以 http）。

## Android App

- 外壳加载线上 `/dsh/`，页面部署后即生效；只有图标、版本、原生能力变化才需要发 APK。
- 发版：改 `android/AndroidManifest.xml` 的 `versionCode`（+1）/ `versionName` 并同步 `BuildInfo.java`，在 `android/release.json` 写更新说明，然后部署。`/dsh/download/manifest.json` 会带上版本号、大小和说明。
- 1.0.3 起支持麦克风（`WebChromeClient.onPermissionRequest` + `RECORD_AUDIO`，只对本站页面授权）和朗读（系统 `TextToSpeech`，页面经 `DSHApp.speak` 调用）。更早的版本点麦克风时页面会提示更新。
- 1.0.2 起 App 启动时检查更新（每 6 小时最多一次，账号页可手动检查），应用内下载后交给系统 `PackageInstaller` 安装。不用 `DownloadManager`：它要等网络被判定为「已验证」，很多国内手机（没有 Google 联网检测）一直等不到。
- 签名密钥在 `~/.config/dsh-mobile/android/`（`build.sh` 首次运行生成，不在仓库里）。换密钥后已安装的用户无法覆盖升级，务必备份。

## 安全

- 手机拥有与电脑上 DSH 窗口相同的能力，所以插件只放行会话、工作区、技能、文件引用和确认相关的命名空间（`ALLOWED_NAMESPACES`），插件管理、设置、终端等在电脑端直接拒绝。
- 密码 scrypt 加盐；登录会话与设备凭据只保存哈希；状态变更接口要求自定义请求头并校验来源；登录、注册、配对、验证码都有频率限制；配对码 8 位、10 分钟、一次性。
- **端到端加密（插件 0.4.0 起）**：经服务器转发的内容用 Noise `XX_25519_ChaChaPoly_SHA256` 握手后的会话密钥加密（`packages/protocol/src/e2e.ts`，用公开测试向量校验），服务器只看到密文和流量大小。直连信令也走这条加密通道，所以 DTLS 直连和两端身份绑定。
- **防冒充电脑**：手机首次连接时记住电脑的公钥，之后公钥变化或加密突然消失就停止连接并要求核对。安全码在手机「连接方式」和电脑 `/mobile status` 里都能看到，一致即没有中间人。首次连接时请核对一次。
- **防冒充手机**：默认登录同一账号的手机都能用；`/mobile lock` 后电脑只接受信任的手机密钥，服务器或盗号者也进不来，用 `/mobile allow <手机码>` 放行。未锁定时，恶意服务器仍可冒充手机。
- **加密管不到的**：网页由服务器下发，恶意服务器可以下发改过的网页。不信任官方服务就自己部署。
- 找回密码：邮箱验证码重置（同时退出所有登录），或管理员运行 `node main.js reset-password <用户名>`。
- 已知限制：所有手机连接共用电脑上 DSH 的 owner 权限，尚未做逐设备的权限分级。

## 验证情况与限制

- 端到端加密：官方测试向量、篡改 / 重放 / 降级、锁定与放行有自动化测试；安全码、换密钥提醒、锁定、TURN 用 Chrome + 真实插件 + 假 DSH 走通。
- 安装脚本：`install.sh` 和 `install.ps1`（macOS 上的 PowerShell 7.7）验证了安装、0.3 改名迁移、不动第三方同名包、`/mobile update`；没有在真实 Windows 上测过。
- 自动化测试：中转服务（CSRF/来源、注册登录、邮箱验证码、配对一次性、转发、跨账号隔离、离线、移除设备）、会话转写、内容瘦身、分片。
- 真实 DSH 桌面版 0.2.2-rc.1：手机发消息 → DSH 提问 → 手机作答，桌面同步显示。
- 直连：Chrome ⇄ 插件（werift）在本机经 STUN 建立数据通道并完成会话加载；连接方式标记的四种状态（直连、正在直连、关闭直连后经服务器、直连失败后经服务器及立即重试）由 `scripts/conn-e2e.mjs` 在 Chrome 中验证（失败通过去掉 ICE 候选模拟）；同一脚本还验证了首次失败后自动转为直连（最近一次实测约 8 秒）、电脑端断开直连后约 10 秒发现、再过 1–6 秒重新直连；自部署的局域网 HTTP 与 Caddy HTTPS 两种方式用 Docker 走通了注册、安装脚本、配对和直连（Chrome + 真实插件 + 假 DSH，HTTPS 用本机证书）；尚未在不同网络（移动网络 ⇄ 家庭宽带）的真机间验证穿透成功率。两端都在对称型 NAT 后时无法直连，会回退中转（官方未部署 TURN；支持自建，TURN 中继在 Chrome 强制中继下验证）。
- Android：模拟器（API 34）上验证安装、更新横幅、应用内更新、切换到自建服务器再恢复；真机未测。iOS 未在真机测试。
- 语音：Chrome（以 WAV 文件模拟麦克风）⇄ 本地中转 ⇄ 真实插件识别模块全流程通过；识别模块在 DSH 自带的 Electron 44 / Node 24 运行时中验证。尚未在手机真机上录音测试；朗读回复只做了文本处理的单元测试。识别模型只针对普通话，中英混说时英文单词识别较差，也不加标点（停顿处补逗号）。
- 工具审批卡片（`approval/request`）的代码路径与提问相同，但未在真实审批策略下触发验证。

更多实现细节：[docs/dsh-remote-api.md](docs/dsh-remote-api.md)（DSH 接口）、[design/icon/README.md](design/icon/README.md)（图标）。

## 许可证

[MIT](LICENSE)
