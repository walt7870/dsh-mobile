/**
 * The home page at /dsh/ for signed-out visitors, laid out like a product site:
 * hero → features → how it works → download (desktop plugin, Android, iPhone) → three steps →
 * security → FAQ → closing call to action. Sign-in and registration open in a sheet.
 *
 * The page is prerendered at build time. Which device's download comes first is decided by a
 * class the inline head script puts on <html> (pf-android / pf-ios / pf-desktop), so the
 * prerendered markup and the hydrated page are identical on every device and nothing flickers.
 */
import type {ComponentChildren} from 'preact';
import {useEffect, useState} from 'preact/hooks';
import {Check, ChevronDown, Copy, Download, Smartphone} from 'lucide-preact';
import type {PublicUser} from '@dsh-mobile/protocol';
import type {RelayConfig} from '../lib/api';
import {AuthCard} from './Login';
import {Sheet} from '../components/ui';
import {INSTALL_COMMAND, INSTALL_COMMAND_WINDOWS, OFFICIAL_APK, SITE_URL, copyText, pairCommand} from '../lib/site';
import {APK_URL, inInstalledApp, useDownloads} from '../components/Guide';

const BASE = import.meta.env.BASE_URL;
const ICON = `${BASE}icon.svg`;
const APK_ABSOLUTE = `${SITE_URL}download/dsh-mobile.apk`;

type AuthMode = 'login' | 'register';

export function Landing(props: {config: RelayConfig | null; error?: string | null; onSignedIn: (user: PublicUser) => void}) {
  const downloads = useDownloads();
  const noApk = downloads.loaded && !downloads.apk;
  const canRegister = props.config?.register !== false;
  const [auth, setAuth] = useState<AuthMode | null>(props.error ? 'login' : null);
  if (inInstalledApp()) return <AppSignIn {...props} />;
  const openAuth = (mode: AuthMode) => (e?: Event) => {
    e?.preventDefault();
    setAuth(mode);
  };

  return (
    <div class="landing">
      <a class="skip" href="#main" onClick={scrollTo('main')}>
        跳到正文
      </a>
      <header class="site-nav">
        <div class="wrap site-nav-inner">
          <a class="logo" href="#/" aria-label="DSH 随行 首页" onClick={scrollTo('top')}>
            <img src={ICON} alt="" width={28} height={28} />
            <span>DSH 随行</span>
          </a>
          <nav aria-label="主导航">
            <a href="#features" onClick={scrollTo('features')}>
              功能
            </a>
            <a href="#how" onClick={scrollTo('how')}>
              工作原理
            </a>
            <a href="#download" onClick={scrollTo('download')}>
              下载
            </a>
            <a href="#faq" onClick={scrollTo('faq')}>
              常见问题
            </a>
          </nav>
          <div class="nav-actions">
            <button class="nav-link" onClick={openAuth('login')}>
              登录
            </button>
            <button class="btn primary small" onClick={openAuth('register')}>
              注册
            </button>
          </div>
        </div>
      </header>

      <main id="main">
        <section class="hero" id="top">
          <div class="wrap hero-inner">
            <div class="hero-copy">
              <p class="eyebrow">DeepSeek Harness 的移动端</p>
              <h1>
                电脑上的 DSH，
                <br />
                随时在手机上继续。
              </h1>
              <p class="lede">离开工位，任务照常运行。在手机上实时查看电脑里的每个会话，发新指令、停止本轮；DSH 需要确认或提问时，直接在手机上回答。</p>
              <div class="cta">
                {noApk ? (
                  <a class="btn primary large only-android" href="#download" onClick={scrollTo('download')}>
                    <Smartphone size={18} />
                    添加到手机主屏幕
                  </a>
                ) : (
                  <a class="btn primary large only-android" href={APK_URL} download="DSH随行.apk">
                    <Download size={18} />
                    下载 Android App
                  </a>
                )}
                <a class="btn primary large only-ios" href="#download" onClick={scrollTo('download')}>
                  <Smartphone size={18} />
                  添加到 iPhone 主屏幕
                </a>
                <a class="btn primary large only-desktop" href="#download" onClick={scrollTo('download')}>
                  <Download size={18} />
                  下载
                </a>
                <button class="btn large" onClick={openAuth(canRegister ? 'register' : 'login')}>
                  {canRegister ? '免费注册' : '登录'}
                </button>
              </div>
              <ul class="facts" aria-label="要点">
                <li>
                  <Check size={15} />
                  与电脑同一份会话
                </li>
                <li>
                  <Check size={15} />
                  Android 与 iPhone
                </li>
                <li>
                  <Check size={15} />
                  无需开放端口
                </li>
              </ul>
            </div>
            <div class="hero-visual">
              <PhoneMock />
            </div>
          </div>
        </section>

        <section id="features" class="section">
          <div class="wrap">
            <SectionHead eyebrow="功能" title="不用守在电脑前" lede="手机上看到的，就是电脑上 DSH 正在用的那份会话，不是副本。" />
            <div class="cards cards-4">
              <Feature title="实时同步" text="工作区、会话列表、回复与工具调用逐字同步。电脑上发的消息，手机上马上看到，反过来也一样。">
                <path d="M4 12a8 8 0 0 1 14-5.3M20 12a8 8 0 0 1-14 5.3M18 3v4h-4M6 21v-4h4" />
              </Feature>
              <Feature title="继续对话" text="在任意会话里发新指令，或新建会话；也可以直接说话，说完自动发送，回复可以朗读出来。运行中可以排队或插话，随时停止本轮。">
                <path d="M4 5h16v11H8l-4 4z" />
                <path d="M8 10h8" />
              </Feature>
              <Feature title="确认与回答" text="DSH 需要你批准操作或回答问题时，手机上出现确认卡片。先在哪一端回答都可以。">
                <path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z" />
                <path d="M9 12l2 2 4-4" />
              </Feature>
              <Feature title="多台电脑" text="一个账号可以连接多台电脑，各自显示在线状态。可随时改名或移除，移除后凭据立即失效。">
                <rect x="3" y="4" width="13" height="10" rx="1.5" />
                <path d="M1.5 17h16" />
                <rect x="17" y="8" width="5.5" height="12" rx="1.2" />
              </Feature>
            </div>
          </div>
        </section>

        <section id="how" class="section tint">
          <div class="wrap">
            <SectionHead eyebrow="工作原理" title="手机直接驱动电脑上的 DSH" lede="手机登录同一账号后，调用电脑上 DSH 自己的接口：两端能互相连通时点对点直接传输，否则经中转服务转发。" />
            <Diagram />
            <div class="cards cards-3 plain">
              <div class="point">
                <h3>同一份会话</h3>
                <p>插件在 DSH 内部以「另一个窗口」的身份调用会话、工作区和事件接口，两端读写的是同一批数据。</p>
              </div>
              <div class="point">
                <h3>能直连就直连</h3>
                <p>同一 Wi-Fi 或网络允许打洞时，手机和电脑直接传输，不经过服务器；打不通自动改走服务器，功能不变。标题下的「直连 / 经服务器」标记显示当前走哪条路。</p>
              </div>
              <div class="point">
                <h3>服务器不存会话</h3>
                <p>服务器负责账号、配对和交换直连信息；经服务器时内容端到端加密，服务器看不到也不保存。电脑离线后重新打开 DSH 会自动重连。</p>
              </div>
            </div>
          </div>
        </section>

        <DownloadSection />

        <section id="start" class="section tint">
          <div class="wrap">
            <SectionHead eyebrow="开始使用" title="三步，大约 3 分钟" />
            <ol class="timeline">
              <li>
                <span class="tl-n">1</span>
                <h3>手机：安装 App 并注册</h3>
                <p>
                  从<a href="#download" onClick={scrollTo('download')}>下载</a>安装 App，用邮箱注册{props.config?.feishu ? '或飞书登录' : ''}。也可以先在网页上
                  <button class="text-link" onClick={openAuth('register')}>
                    注册账号
                  </button>
                  。
                </p>
              </li>
              <li>
                <span class="tl-n">2</span>
                <h3>电脑：安装插件</h3>
                <p>
                  在终端运行<a href="#download" onClick={scrollTo('download')}>下载</a>里的一行安装命令，然后重启 DSH 桌面版。
                </p>
              </li>
              <li>
                <span class="tl-n">3</span>
                <h3>配对</h3>
                <p>在 App 里点「添加电脑」得到配对码，在电脑上任意 DSH 会话里发送：</p>
                <code class="inline-cmd">{pairCommand('配对码')}</code>
              </li>
            </ol>
          </div>
        </section>

        <section id="security" class="section">
          <div class="wrap">
            <SectionHead eyebrow="安全" title="按电脑钥匙对待" lede="手机拥有和电脑上 DSH 窗口相同的能力，所以账号与配对凭据都按最高标准处理。" />
            <div class="cards cards-3">
              <Feature title="只连你自己的电脑" text="每台电脑绑定一个账号，手机只能连接同一账号下的电脑。在手机上移除电脑，凭据立即失效并断开。">
                <rect x="4" y="10" width="16" height="10" rx="2" />
                <path d="M8 10V7a4 4 0 0 1 8 0v3" />
              </Feature>
              <Feature title="凭据不落明文" text="注册需要邮箱验证。密码用 scrypt 加盐存储，登录会话与设备凭据只保存哈希值。">
                <circle cx="8" cy="15" r="4" />
                <path d="M11 12l9-9M16 7l3 3" />
              </Feature>
              <Feature title="收窄可调用的接口" text="插件只放行会话、工作区和确认相关接口，插件管理、设置和终端等接口在电脑端直接拒绝。">
                <path d="M4 6h16M7 12h10M10 18h4" />
              </Feature>
            </div>
          </div>
        </section>

        <section id="faq" class="section tint">
          <div class="wrap split">
            <SectionHead eyebrow="常见问题" title="还有疑问？" lede="在 App 的「使用说明」里也能随时查看。" />
            <div class="faq-list">
              {FAQ.map(([q, a]) => (
                <details class="faq" key={q}>
                  <summary>
                    <span>{q}</span>
                    <ChevronDown size={18} aria-hidden="true" />
                  </summary>
                  <p>{a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section class="section closing">
          <div class="wrap">
            <div class="closing-card">
              <div>
                <h2>现在就把 DSH 带在身上</h2>
                <p>手机装 App，电脑装插件，配对一次即可。</p>
              </div>
              <div class="cta">
                <a class="btn primary large" href="#download" onClick={scrollTo('download')}>
                  <Download size={18} />
                  前往下载
                </a>
                <button class="btn large" onClick={openAuth(canRegister ? 'register' : 'login')}>
                  {canRegister ? '免费注册' : '登录'}
                </button>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer class="footer">
        <div class="wrap footer-inner">
          <div class="footer-brand">
            <div class="logo small">
              <img src={ICON} alt="" width={22} height={22} />
              <span>DSH 随行</span>
            </div>
            <p>DSH 随行是 DeepSeek Harness（DSH）的扩展插件与移动端，不是 DeepSeek 官方产品。</p>
          </div>
          <nav aria-label="页脚">
            <a href="#download" onClick={scrollTo('download')}>
              下载
            </a>
            <a href="#security" onClick={scrollTo('security')}>
              安全
            </a>
            <a href="#faq" onClick={scrollTo('faq')}>
              常见问题
            </a>
            <button class="nav-link" onClick={openAuth('login')}>
              登录
            </button>
          </nav>
        </div>
      </footer>

      {noApk ? null : <MobileDownloadBar />}

      {auth ? (
        <Sheet title={auth === 'login' ? '登录' : '注册'} onClose={() => setAuth(null)}>
          <AuthCard key={auth} config={props.config} error={props.error} initialMode={auth} onSignedIn={props.onSignedIn} />
        </Sheet>
      ) : null}
    </div>
  );
}

const FAQ: [string, string][] = [
  ['Android 提示「未知来源」或「有风险」，能装吗？', 'DSH 随行没有上架应用商店，从本站下载的安装包会触发系统提示。确认安装包是从本站下载的，按提示允许本次安装即可。'],
  ['iPhone 为什么不能下载安装包？', 'iOS 只能从 App Store 安装应用。用 Safari 打开本页，点分享按钮选「添加到主屏幕」，效果与 App 相同：全屏打开、保持登录。'],
  ['收不到邮箱验证码？', '先看垃圾邮件或广告邮件文件夹，发件人名称是「DSH 随行」。60 秒后可以重新发送，验证码 10 分钟内有效。'],
  ['手机上能做什么，不能做什么？', '可以查看所有工作区和会话、发送消息、新建会话、停止运行中的轮次、批准或拒绝操作、回答 DSH 的提问。上传附件、切换模型、修改 DSH 设置请在电脑上操作。'],
  ['电脑关机或合上盖子会怎样？', '手机显示「电脑不在线」和上次在线时间。DSH 再次打开后插件自动重连。离线期间手机上看不到会话内容，因为数据只在你的电脑上。'],
  ['会话内容会存到服务器上吗？', '不会。中转服务只保存账号、设备名称和凭据哈希；会话内容端到端加密后才经它转发，它看不到内容。'],
  ['如何卸载插件？', '在 DSH 里运行 /mobile forget 解除配对，再从 ~/.dsh/profiles/desktop/package.json 删除 dsh-suixing（安装时留有备份），重启 DSH。'],
];

function SectionHead(props: {eyebrow: string; title: string; lede?: string}) {
  return (
    <div class="sec-head">
      <p class="eyebrow">{props.eyebrow}</p>
      <h2>{props.title}</h2>
      {props.lede ? <p class="section-lede">{props.lede}</p> : null}
    </div>
  );
}

function Feature(props: {title: string; text: string; children: ComponentChildren}) {
  return (
    <article class="card feature">
      <span class="icon-tile" aria-hidden="true">
        <svg viewBox="0 0 24 24">{props.children}</svg>
      </span>
      <h3>{props.title}</h3>
      <p>{props.text}</p>
    </article>
  );
}

/** Every platform side by side; CSS puts the visitor's device first and marks it. */
function DownloadSection() {
  const downloads = useDownloads();
  const apk = downloads.apk;
  const noApk = downloads.loaded && !apk;
  const apkMeta = apk ? `版本 ${apk.version} · ${Math.max(1, Math.round(apk.bytes / 1024))} KB · Android 7.0+` : noApk ? '通过 Chrome 添加到主屏幕' : 'Android 7.0+';
  return (
    <section id="download" class="section">
      <div class="wrap">
        <SectionHead eyebrow="下载" title="手机装 App，电脑装插件" lede="两端登录同一账号，配对一次即可。" />
        <p class="hint-box only-embedded">当前在微信、飞书等应用内打开，无法下载或添加到主屏幕。请点右上角「…」，选择「在浏览器中打开」。</p>
        <div class="dl-grid">
          <article class="card dl dl-desktop">
            <header>
              <PlatformIcon kind="desktop" />
              <div>
                <h3>电脑插件</h3>
                <p class="dl-meta">DSH 桌面版 0.2.x · macOS / Linux / Windows</p>
              </div>
              <span class="badge">当前设备</span>
            </header>
            <p class="dl-hint only-mobile">这一步在电脑上操作，可以把本页链接发到电脑上打开。</p>
            <div class="code-copy">
              <code>{INSTALL_COMMAND}</code>
              <CopyButton text={INSTALL_COMMAND} label="复制安装命令" />
            </div>
            <p class="dl-note">macOS / Linux 在终端运行，装好后重启 DSH。</p>
            <div class="code-copy">
              <code>{INSTALL_COMMAND_WINDOWS}</code>
              <CopyButton text={INSTALL_COMMAND_WINDOWS} label="复制 Windows 安装命令" />
            </div>
            <p class="dl-note">Windows 在 PowerShell 运行。</p>
            <footer>
              <a class="btn" href={`${BASE}download/dsh-suixing.tgz`} download>
                <Download size={16} />
                下载插件包
              </a>
              <a class="link" href={`${BASE}install.sh`} target="_blank" rel="noopener">
                查看安装脚本
              </a>
              <span class="only-mobile">
                <CopyButton text={SITE_URL} label="复制本页链接" idle="复制本页链接" />
              </span>
            </footer>
          </article>

          <article class="card dl dl-android">
            <header>
              <PlatformIcon kind="android" />
              <div>
                <h3>Android</h3>
                <p class="dl-meta">{apkMeta}</p>
              </div>
              <span class="badge">当前设备</span>
            </header>
            {noApk ? (
              <ol class="dl-steps">
                <li>用 Chrome 打开本页</li>
                <li>点右上角菜单，选「添加到主屏幕」</li>
                <li>
                  或安装<a href={OFFICIAL_APK}>官方 App</a>，在登录页填本站地址
                </li>
              </ol>
            ) : (
              <>
                <div class="qr-row only-desktop">
                  <Qr text={APK_ABSOLUTE} label="用 Android 手机扫码下载安装包" />
                  <p>用 Android 手机扫码，直接下载安装包。</p>
                </div>
                <p class="dl-note">安装时如提示「未知来源」，允许本次安装即可。</p>
                <footer>
                  <a class="btn primary-on-android" href={APK_URL} download="DSH随行.apk">
                    <Download size={16} />
                    下载安装包
                  </a>
                </footer>
              </>
            )}
          </article>

          <article class="card dl dl-ios">
            <header>
              <PlatformIcon kind="ios" />
              <div>
                <h3>iPhone / iPad</h3>
                <p class="dl-meta">通过 Safari 添加到主屏幕</p>
              </div>
              <span class="badge">当前设备</span>
            </header>
            <div class="qr-row only-desktop">
              <Qr text={SITE_URL} label="用 iPhone 相机扫码，在 Safari 中打开" />
              <p>用 iPhone 相机扫码，在 Safari 中打开本页。</p>
            </div>
            <ol class="dl-steps">
              <li>用 Safari 打开本页</li>
              <li>点底部的分享按钮</li>
              <li>选「添加到主屏幕」，再点「添加」</li>
            </ol>
          </article>
        </div>
      </div>
    </section>
  );
}

function PlatformIcon(props: {kind: 'desktop' | 'android' | 'ios'}) {
  return (
    <span class="icon-tile" aria-hidden="true">
      <svg viewBox="0 0 24 24">
        {props.kind === 'desktop' ? (
          <>
            <rect x="3" y="4" width="18" height="12" rx="1.5" />
            <path d="M8 20h8M12 16v4" />
          </>
        ) : props.kind === 'android' ? (
          <>
            <rect x="6" y="2.5" width="12" height="19" rx="2.5" />
            <path d="M10.5 18.5h3" />
          </>
        ) : (
          <>
            <rect x="6" y="2.5" width="12" height="19" rx="3" />
            <path d="M10.5 5.5h3" />
          </>
        )}
      </svg>
    </span>
  );
}

function Qr(props: {text: string; label: string}) {
  const [svg, setSvg] = useState('');
  useEffect(() => {
    void import('qrcode-generator').then(({default: qrcode}) => {
      const qr = qrcode(0, 'M');
      qr.addData(props.text);
      qr.make();
      setSvg(qr.createSvgTag({cellSize: 4, margin: 0, scalable: true}));
    });
  }, [props.text]);
  return <div class="qr" role="img" aria-label={props.label} dangerouslySetInnerHTML={{__html: svg}} />;
}

function CopyButton(props: {text: string; label: string; idle?: string}) {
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
    <button class="copy" onClick={() => void copy()} aria-label={props.label}>
      {copied ? <Check size={15} /> : <Copy size={15} />}
      {copied ? '已复制' : (props.idle ?? '复制')}
    </button>
  );
}

/**
 * Phones keep a download button in reach once the hero button has scrolled away, except while
 * the download section itself is on screen. Shown on Android only (CSS).
 */
function MobileDownloadBar() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const hero = document.querySelector('.hero .cta');
    const download = document.getElementById('download');
    let heroGone = false;
    let downloadVisible = false;
    const update = () => setShow(heroGone && !downloadVisible);
    const observers: IntersectionObserver[] = [];
    if (hero) {
      const o = new IntersectionObserver(([e]) => {
        heroGone = !e!.isIntersecting && e!.boundingClientRect.top < 0;
        update();
      });
      o.observe(hero);
      observers.push(o);
    }
    if (download) {
      const o = new IntersectionObserver(
        ([e]) => {
          downloadVisible = e!.isIntersecting;
          update();
        },
        {threshold: 0.05}
      );
      o.observe(download);
      observers.push(o);
    }
    return () => observers.forEach(o => o.disconnect());
  }, []);
  return (
    <div class={`download-bar only-android ${show ? 'shown' : ''}`} role="region" aria-label="下载 App" aria-hidden={!show}>
      <img src={ICON} alt="" width={30} height={30} />
      <span>
        <b>DSH 随行</b>
        <small>Android App</small>
      </span>
      <a class="btn primary small" href={APK_URL} download="DSH随行.apk" tabIndex={show ? 0 : -1}>
        <Download size={16} />
        下载
      </a>
    </div>
  );
}

function PhoneMock() {
  return (
    <div class="phone" role="img" aria-label="DSH 随行手机界面示意：一个正在运行的会话，DSH 在请求确认">
      <div class="phone-screen">
        <div class="m-top">
          <span class="m-back">‹</span>
          <div>
            <div class="m-title">整理周报数据</div>
            <div class="m-sub">
              <i class="m-dot busy" />
              正在运行
            </div>
          </div>
        </div>
        <div class="m-body">
          <div class="m-user">把 data/ 下本周的销售表汇总成一页周报，放到 reports/ 里</div>
          <div class="m-steps">› 前面还有 4 个步骤 · 共调用工具 3 次</div>
          <div class="m-tool">
            <b>✓</b>
            <code>read</code>
            <span>data/sales-w47.csv</span>
          </div>
          <div class="m-tool">
            <b>✓</b>
            <code>bash</code>
            <span>python3 scripts/summary.py</span>
          </div>
          <div class="m-text">
            汇总完成：本周销售额 128.4 万，环比上升 6.2%。已写入 <code>reports/w47.md</code>，准备提交。
          </div>
          <div class="m-ask">
            <div class="m-ask-h">需要你确认</div>
            <div class="m-ask-p">运行命令：git push origin main</div>
            <div class="m-ask-a">
              <span>拒绝</span>
              <span class="on">允许一次</span>
            </div>
          </div>
        </div>
        <div class="m-composer">
          <span>排队：本轮结束后发送</span>
          <i />
        </div>
      </div>
    </div>
  );
}

function Diagram() {
  return (
    <figure class="diagram">
      <svg viewBox="0 0 880 282" role="img" aria-labelledby="dg-t dg-d">
        <title id="dg-t">连接示意</title>
        <desc id="dg-d">
          电脑上的插件主动连到中转服务，手机通过 HTTPS 和 WebSocket 连到中转服务，用于登录、配对和交换直连信息；两端能互相连通时，手机与电脑之间建立点对点直连，会话数据不经过服务器，打不通时经中转服务转发。
        </desc>
        <defs>
          <marker id="ar" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0 0L10 5L0 10z" class="dg-arrow" />
          </marker>
          <marker id="ara" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0 0L10 5L0 10z" class="dg-arrow accent" />
          </marker>
        </defs>
        <path d="M110 186V222Q110 236 124 236H756Q770 236 770 222V186" class="dg-direct" marker-start="url(#ara)" marker-end="url(#ara)" />
        <rect x="270" y="222" width="340" height="28" rx="14" class="dg-pill" />
        <text x="440" y="241" class="dg-n">点对点直连 · 能打通时数据不经过服务器</text>
        <text x="440" y="272" class="dg-l">打不通时自动改走上面的服务器</text>
        <rect x="10" y="90" width="200" height="96" rx="8" class="dg-box" />
        <text x="110" y="132" class="dg-h">手机</text>
        <text x="110" y="158" class="dg-s">DSH 随行 App</text>
        <rect x="340" y="20" width="200" height="116" rx="8" class="dg-box" />
        <text x="440" y="62" class="dg-h">中转服务</text>
        <text x="440" y="88" class="dg-s">账号 · 配对 · 交换直连信息</text>
        <text x="440" y="112" class="dg-s">打不通时转发</text>
        <rect x="670" y="90" width="200" height="96" rx="8" class="dg-box" />
        <text x="770" y="132" class="dg-h">电脑上的 DSH</text>
        <text x="770" y="158" class="dg-s">dsh-suixing 插件</text>
        <line x1="214" y1="113" x2="336" y2="113" class="dg-line" marker-start="url(#ar)" marker-end="url(#ar)" />
        <text x="275" y="102" class="dg-l">HTTPS · WSS</text>
        <line x1="544" y1="113" x2="666" y2="113" class="dg-line" marker-start="url(#ar)" marker-end="url(#ar)" />
        <text x="605" y="102" class="dg-l">电脑主动连出</text>
        <text x="605" y="134" class="dg-l">不开放端口</text>
      </svg>
      <ol class="flow" aria-hidden="true">
        <li>
          <b>手机</b>
          <span>DSH 随行 App</span>
        </li>
        <li class="flow-link">HTTPS · WSS</li>
        <li>
          <b>中转服务</b>
          <span>账号 · 配对 · 交换直连信息，打不通时转发</span>
        </li>
        <li class="flow-link">电脑主动连出（不开放端口）</li>
        <li>
          <b>电脑上的 DSH</b>
          <span>dsh-suixing 插件</span>
        </li>
        <li class="flow-note">能互相连通时，手机与电脑点对点直连，会话数据不经过服务器。</li>
      </ol>
    </figure>
  );
}

/** Inside the installed app: just sign-in, with the guide one tap away. */
function AppSignIn(props: {config: RelayConfig | null; error?: string | null; onSignedIn: (user: PublicUser) => void}) {
  return (
    <main class="auth">
      <div class="brand">
        <img src={ICON} alt="" width={36} height={36} />
        <div class="brand-name">DSH 随行</div>
      </div>
      <p class="lede">在手机上查看和继续电脑上的 DSH 会话。</p>
      <AuthCard config={props.config} error={props.error} onSignedIn={props.onSignedIn} />
      <p class="legal">
        <a href="#/help">使用说明 · 电脑插件安装</a>
      </p>
    </main>
  );
}

/** In-page anchors without touching the hash router. */
function scrollTo(id: string) {
  return (e: Event) => {
    e.preventDefault();
    const el = document.getElementById(id);
    if (!el) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({top: el.getBoundingClientRect().top + window.scrollY - 72, behavior: reduce ? 'auto' : 'smooth'});
  };
}
