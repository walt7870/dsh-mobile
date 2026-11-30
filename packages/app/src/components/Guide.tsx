/**
 * How to use DSH 随行: install on the phone, install the desktop plugin, pair, FAQ.
 * Shown on the signed-out home page and on the signed-in help page (#/help).
 */
import {useEffect, useState} from 'preact/hooks';
import {Check, Copy, Download, FileText, MonitorSmartphone, Share, SquarePlus} from 'lucide-preact';

import {INSTALL_COMMAND, INSTALL_COMMAND_WINDOWS, OFFICIAL_APK, SITE_LABEL, SITE_URL, copyText, pairCommand} from '../lib/site';

const BASE = import.meta.env.BASE_URL; // '/dsh/'

export function CopyLine(props: {text: string; label: string}) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await copyText(props.text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div class="cmd">
      <code>{props.text}</code>
      <button class="btn small" onClick={() => void copy()} aria-label={props.label}>
        {copied ? <Check size={16} /> : <Copy size={16} />}
        {copied ? '已复制' : '复制'}
      </button>
    </div>
  );
}

type Platform = 'android' | 'ios' | 'desktop';

const BROWSER = typeof window !== 'undefined' && typeof document !== 'undefined';

export function platform(): Platform {
  if (!BROWSER) return 'desktop';
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) return 'android';
  if (/iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) return 'ios';
  return 'desktop';
}

/** Already running as the Android app or as an installed home-screen app. */
export function inInstalledApp(): boolean {
  if (!BROWSER) return false;
  return /DSHMobileApp\//.test(navigator.userAgent) || window.matchMedia('(display-mode: standalone)').matches || (navigator as {standalone?: boolean}).standalone === true;
}

/** Opened inside WeChat, Feishu/Lark, QQ and similar in-app browsers, where downloads and "add to home screen" don't work. */
export function inEmbeddedBrowser(): boolean {
  if (!BROWSER) return false;
  return /MicroMessenger|Lark|Feishu|QQ\/|DingTalk|WeiBo/i.test(navigator.userAgent);
}

interface Manifest {
  /** manifest.json has been read; without `apk` then, this server offers no Android package. */
  loaded?: true;
  apk?: {version: string; versionCode?: number; bytes: number; notes?: string[]};
  plugin?: {version: string; bytes: number};
}

let manifestPromise: Promise<Manifest> | null = null;
export function useDownloads(): Manifest {
  const [m, setM] = useState<Manifest>({});
  useEffect(() => {
    manifestPromise ??= fetch(`${BASE}download/manifest.json`, {cache: 'no-cache'})
      .then(async r => (r.ok ? {...((await r.json()) as Manifest), loaded: true as const} : {}))
      .catch(() => ({}));
    void manifestPromise.then(setM);
  }, []);
  return m;
}

function size(bytes?: number): string {
  if (!bytes) return '';
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export const APK_URL = `${BASE}download/dsh-mobile.apk`;

/** The Android shell: its version from the user agent, and its bridge (1.0.2+). */
declare global {
  interface Window {
    DSHApp?: {
      version(): string;
      versionCode(): number;
      checkUpdate(): void;
      /** 1.0.4+: ask for another server address and open it. */
      changeServer?(): void;
      /** 1.0.3+: read aloud with the phone's own speech engine. */
      canSpeak?(): boolean;
      speak?(text: string): void;
      stopSpeaking?(): void;
    };
    __dshmSpeech?: (event: 'start' | 'done' | 'error') => void;
  }
}

export function shellVersion(): string | null {
  if (!BROWSER) return null;
  return /DSHMobileApp\/([\d.]+)/.exec(navigator.userAgent)?.[1] ?? null;
}

export function olderThan(a: string, b: string): boolean {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x !== y) return x < y;
  }
  return false;
}

/**
 * Shells before 1.0.2 cannot update themselves; the page (always current) tells them.
 * Newer shells check on their own and show a native prompt, so they get no banner.
 */
export function ShellUpdateBanner() {
  const current = shellVersion();
  const {apk} = useDownloads();
  const [dismissed, setDismissed] = useState(false);
  if (!current || !apk || typeof window.DSHApp !== 'undefined' || !olderThan(current, apk.version)) return null;
  const key = `dshm:banner:${apk.version}`;
  if (dismissed || localStorage.getItem(key)) return null;
  return (
    <div class="update-banner" role="status">
      <div>
        <b>App 有新版本 {apk.version}</b>
        <span>新增自动更新。安装这一次，以后有新版本会自动提示。</span>
      </div>
      <a class="btn primary small" href={APK_URL} download="DSH随行.apk">
        <Download size={16} />
        更新
      </a>
      <button
        class="icon-btn"
        aria-label="稍后"
        onClick={() => {
          localStorage.setItem(key, '1');
          setDismissed(true);
        }}
      >
        ×
      </button>
    </div>
  );
}

function Qr(props: {text: string; label: string}) {
  const [svg, setSvg] = useState('');
  useEffect(() => {
    void import('qrcode-generator').then(({default: qrcode}) => {
      const qr = qrcode(0, 'M');
      qr.addData(props.text);
      qr.make();
      setSvg(qr.createSvgTag({cellSize: 4, margin: 2, scalable: true}));
    });
  }, [props.text]);
  return <div class="qr" role="img" aria-label={props.label} dangerouslySetInnerHTML={{__html: svg}} />;
}

function AndroidCard(props: {primary: boolean; apk?: Manifest['apk']; none?: boolean}) {
  if (props.none) {
    return (
      <div class={`get-card ${props.primary ? 'primary' : ''}`}>
        <h4>Android 手机</h4>
        <p>用 Chrome 打开本站即可使用，或安装官方 App 再填本站地址。</p>
        <ol class="steps">
          <li>
            用 <b>Chrome</b> 打开 {SITE_LABEL}
          </li>
          <li>点右上角菜单，选「添加到主屏幕」</li>
        </ol>
        <a class="link" href={OFFICIAL_APK}>
          下载官方 Android App
        </a>
        <p class="muted">安装后在登录页点「使用自己的服务器」，填 {SITE_LABEL}（需 1.0.4 及以上）。</p>
      </div>
    );
  }
  return (
    <div class={`get-card ${props.primary ? 'primary' : ''}`}>
      <h4>Android 手机</h4>
      <a class={`btn ${props.primary ? 'primary' : ''} block`} href={APK_URL} download="DSH随行.apk">
        <Download size={18} />
        下载 Android App{props.apk ? `（${size(props.apk.bytes)}）` : ''}
      </a>
      <ol class="steps">
        <li>下载完成后点开 <b>DSH随行.apk</b> 安装。</li>
        <li>如提示「禁止安装未知来源应用」，按提示允许本次安装（浏览器或文件管理器）。</li>
        <li>打开桌面上的「DSH 随行」，登录即可。</li>
      </ol>
      <p class="muted">需要 Android 7.0 及以上。{props.apk ? `版本 ${props.apk.version}。` : ''}</p>
    </div>
  );
}

function IosCard(props: {primary: boolean}) {
  return (
    <div class={`get-card ${props.primary ? 'primary' : ''}`}>
      <h4>iPhone / iPad</h4>
      <p>iOS 不支持安装包下载，用 Safari 把 DSH 随行添加到主屏幕，效果与 App 相同（全屏打开、保持登录）。</p>
      <ol class="steps">
        <li>
          用 <b>Safari</b> 打开 {SITE_LABEL}
        </li>
        <li>
          点底部的分享按钮 <Share size={14} aria-label="分享" />
        </li>
        <li>
          向下滑，选「添加到主屏幕」<SquarePlus size={14} aria-hidden="true" />，再点右上角「添加」
        </li>
      </ol>
    </div>
  );
}

/** "Get the app" block: the visitor's own platform first, with a scan code on computers. */
export function GetApp(props: {compact?: boolean} = {}) {
  const p = platform();
  const downloads = useDownloads();
  if (inInstalledApp()) {
    return (
      <div class="guide-block">
        <h3>
          <MonitorSmartphone size={20} />
          手机 App
        </h3>
        <p class="ok-line">
          <Check size={16} />
          你正在使用 DSH 随行 App。
        </p>
      </div>
    );
  }
  return (
    <div class="guide-block" id="get-app">
      {props.compact ? null : (
        <h3>
          <MonitorSmartphone size={20} />
          下载手机 App
        </h3>
      )}
      {inEmbeddedBrowser() ? (
        <p class="warn-line">当前在微信、飞书等应用内打开，无法下载或添加到主屏幕。请点右上角「…」，选择「在浏览器中打开」。</p>
      ) : null}
      {p === 'desktop' ? (
        <div class="get-desktop">
          <Qr text={SITE_URL} label="用手机扫码打开 DSH 随行" />
          <div>
            <p>
              <b>用手机扫码</b>打开本页，按手机系统下载或添加到主屏幕。也可以直接把 Android 安装包发到手机上。
            </p>
          </div>
        </div>
      ) : null}
      <div class="get-grid">
        {p === 'ios' ? (
          <>
            <IosCard primary />
            <AndroidCard primary={false} apk={downloads.apk} none={downloads.loaded && !downloads.apk} />
          </>
        ) : (
          <>
            <AndroidCard primary={p === 'android'} apk={downloads.apk} none={downloads.loaded && !downloads.apk} />
            <IosCard primary={false} />
          </>
        )}
      </div>
    </div>
  );
}

/** Install the plugin into DSH desktop. */
export function DesktopInstall() {
  return (
    <div class="guide-block">
      <h3>
        <Download size={20} />
        下载电脑插件
      </h3>
      <p>
        {platform() !== 'desktop' ? (
          <span class="warn-line">
            这一步在电脑上操作。复制本页链接，发到电脑上打开：
            <CopyLine text={SITE_URL} label="复制本页链接" />
          </span>
        ) : null}
        插件 <code>dsh-suixing</code> 装在电脑上的 DSH 桌面版（0.2.x）里，负责把会话连到手机。macOS 和 Linux 在终端运行：
      </p>
      <CopyLine text={INSTALL_COMMAND} label="复制安装命令" />
      <p>Windows 在 PowerShell 运行：</p>
      <CopyLine text={INSTALL_COMMAND_WINDOWS} label="复制 Windows 安装命令" />
      <p class="muted">
        脚本会把插件放到 <code>~/.dsh/plugins/dsh-suixing</code>，加入 DSH 的 desktop 配置（原文件先备份），装好后重启 DSH。
      </p>
      <div class="link-row">
        <a class="btn small" href={`${BASE}download/dsh-suixing.tgz`} download>
          <Download size={16} />
          下载插件包（.tgz）
        </a>
        <a class="btn small" href={`${BASE}install.sh`} target="_blank" rel="noopener">
          <FileText size={16} />
          查看安装脚本
        </a>
      </div>
      <details class="faq">
        <summary>手动安装（不想运行脚本）</summary>
        <ol class="steps">
          <li>下载插件包并解压，得到 <code>package</code> 文件夹，放到固定位置。</li>
          <li>
            编辑 <code>~/.dsh/profiles/desktop/package.json</code>：在 <code>dependencies</code> 里加{' '}
            <code>"dsh-suixing": "link:&lt;解压路径&gt;"</code>，在 <code>dsh.profile.bundles</code> 里加 <code>"dsh-suixing"</code>。
          </li>
          <li>重启 DSH 桌面版。</li>
        </ol>
      </details>
    </div>
  );
}

export function Pairing() {
  return (
    <div class="guide-block">
      <h3>
        <SquarePlus size={20} />
        把电脑连到手机
      </h3>
      <ol class="steps">
        <li>在手机上登录，点「添加电脑」，得到 8 位配对码。</li>
        <li>
          在电脑上任意 DSH 会话里发送 <code>{pairCommand('配对码')}</code>。
        </li>
        <li>手机上自动出现这台电脑。只要电脑上的 DSH 开着，就能随时查看和继续会话。</li>
      </ol>
      <p class="muted">
        配对码 10 分钟内有效，只能用一次。电脑上 <code>/mobile status</code> 查看连接，<code>/mobile off</code> 暂停，<code>/mobile forget</code> 解除配对，<code>/mobile update</code> 更新插件，<code>/mobile lock</code> 只允许信任的手机。
      </p>
    </div>
  );
}

export function Faq() {
  return (
    <div class="guide-block">
      <h3>常见问题</h3>
      <details class="faq">
        <summary>手机上能做什么？</summary>
        <p>查看所有工作区和会话，打字或用语音发消息、新建会话、停止运行中的轮次，批准或拒绝操作，回答 DSH 的提问。上传附件、切换模型、修改 DSH 设置请在电脑上操作。</p>
      </details>
      <details class="faq">
        <summary>语音输入怎么用？声音会上传到哪里？</summary>
        <p>
          在会话输入框点麦克风，说出要做的事，文字会边说边出现，点「发送」或「转为文字」修改后再发；勾选「停顿后自动发送」后，说完停一秒就会发出。声音直接传到你自己的电脑上识别（首次使用时电脑会下载约 26 MB 的语音模型），不经过第三方语音服务；经服务器转发时也是端到端加密的。Android App 需 1.0.3 及以上。
        </p>
      </details>
      <details class="faq">
        <summary>电脑关机或合上盖子会怎样？</summary>
        <p>手机显示「电脑不在线」和上次在线时间。DSH 再次打开后自动重连，手机不用操作。会话数据只在你的电脑上，离线期间看不到内容。</p>
      </details>
      <details class="faq">
        <summary>会话内容会存到服务器上吗？</summary>
        <p>不会。服务器只保存账号、电脑名称和凭据的哈希值。会话内容经服务器转发时端到端加密（插件 0.4.0 及以上），服务器看不到内容。</p>
      </details>
      <details class="faq">
        <summary>标题下的「直连」和「经服务器」是什么意思？</summary>
        <p>
          「直连」：手机和电脑之间直接传输，会话和语音不经过服务器，通常也更快。「经服务器」：两端的网络打不通（常见于手机流量和公司网络之间），或你在账号页关闭了直连，这时数据端到端加密后经服务器转发，功能完全一样。点这个标记可以看到线路（同一局域网或公网）、延迟和原因；直连失败后会自动再试，也可以点「立即重试直连」。
        </p>
      </details>
      <details class="faq">
        <summary>什么是安全码？什么是「只允许信任的手机」？</summary>
        <p>
          手机会记住每台电脑的密钥，点标题下的连接标记可以看到安全码，与电脑上 <code>/mobile status</code> 显示的一致，就说明中间没有人冒充电脑。想更严格，可以在电脑上运行 <code>/mobile lock</code>：之后只有信任的手机能连，其他手机即使登录了同一账号也会被拒绝，用 <code>/mobile allow 手机码</code> 放行。
        </p>
      </details>
      <details class="faq">
        <summary>如何卸载插件？</summary>
        <p>
          在 DSH 里运行 <code>/mobile forget</code>，再从 <code>~/.dsh/profiles/desktop/package.json</code> 删除 <code>dsh-suixing</code>（安装时留有备份），重启 DSH。
        </p>
      </details>
    </div>
  );
}
