/**
 * Connection indicator: a small pill in the header says whether data goes straight to the
 * computer (直连) or through the server (经服务器); tapping it explains the current path, why it
 * is not direct, the route and a measured round trip.
 */
import {useEffect, useState} from 'preact/hooks';
import {Laptop, RotateCcw, Server, Smartphone} from 'lucide-preact';
import type {DeviceLink, PathDetails} from '../lib/link';
import {Portal, Sheet} from './ui';

export function ConnectionBadge(props: {link: DeviceLink}) {
  const [open, setOpen] = useState(false);
  const {link} = props;
  if (link.status !== 'online') return null;
  const phase = link.p2pPhase;
  const direct = phase === 'open' && !link.viaTurn;
  const label = direct ? '直连' : phase === 'trying' ? '正在直连…' : '经服务器';
  return (
    <>
      <button
        type="button"
        class={`via ${direct ? 'p2p' : phase === 'trying' ? 'trying' : 'relay'}`}
        onClick={e => {
          e.stopPropagation();
          setOpen(true);
        }}
        aria-haspopup="dialog"
        aria-label={`连接方式：${label}，查看详情`}
      >
        {label}
      </button>
      {open ? (
        <Portal>
          <ConnectionSheet link={link} onClose={() => setOpen(false)} />
        </Portal>
      ) : null}
    </>
  );
}

const ROUTE_TEXT: Record<NonNullable<PathDetails['route']>, string> = {
  lan: '同一局域网',
  internet: '公网直连（NAT 穿透）',
  turn: '经 TURN 服务器转发',
};

function ConnectionSheet(props: {link: DeviceLink; onClose: () => void}) {
  const {link} = props;
  const [, tick] = useState(0);
  const [details, setDetails] = useState<PathDetails | null>(null);
  const phase = link.p2pPhase;
  const turn = phase === 'open' && link.viaTurn;
  const direct = phase === 'open' && !turn;

  // follow phase changes while open, re-measure every few seconds, and keep the countdown fresh
  useEffect(() => {
    const off = link.subscribe(() => tick(n => n + 1));
    let alive = true;
    const measure = () => void link.pathDetails().then(d => alive && setDetails(d));
    measure();
    const every = window.setInterval(measure, 4000);
    const clock = window.setInterval(() => tick(n => n + 1), 1000);
    return () => {
      alive = false;
      off();
      clearInterval(every);
      clearInterval(clock);
    };
  }, [link, direct]);

  const wait = link.p2pRetryAt ? Math.max(0, Math.ceil((link.p2pRetryAt - Date.now()) / 1000)) : 0;
  const rtt = details?.rttMs;

  return (
    <Sheet title="连接方式" onClose={props.onClose}>
      <div class={`conn-path ${direct ? 'direct' : 'relay'}`} aria-hidden="true">
        <span class="conn-node">
          <Smartphone size={18} />
          手机
        </span>
        <span class="conn-mid">
          <span class="conn-line" />
          <span class={`conn-node small ${direct ? 'bypassed' : ''}`}>
            <Server size={15} />
            服务器
          </span>
          <span class="conn-line" />
        </span>
        <span class="conn-node">
          <Laptop size={18} />
          电脑
        </span>
      </div>

      <dl class="conn-facts">
        <div>
          <dt>当前</dt>
          <dd>
            <strong>{direct ? '点对点直连' : turn ? '经 TURN 服务器中转' : '经服务器中转'}</strong>
          </dd>
        </div>
        {direct ? (
          <div>
            <dt>线路</dt>
            <dd>{details?.route ? ROUTE_TEXT[details.route] : '读取中…'}</dd>
          </div>
        ) : null}
        <div>
          <dt>加密</dt>
          <dd>{link.safety ? '端到端加密' : direct || turn ? '直连加密' : '分段加密（电脑插件需更新）'}</dd>
        </div>
        <div>
          <dt>{direct || turn ? '手机 ⇄ 电脑' : '手机 ⇄ 服务器'}</dt>
          <dd>{rtt !== undefined ? `往返 ${rtt} ms` : details ? '暂时测不到' : '测量中…'}</dd>
        </div>
      </dl>

      <p class="conn-note">{turn ? '两端的网络不允许直接连通，数据经 TURN 服务器转发。内容在手机与电脑之间加密，服务器看不到。' : explain(phase, wait, link.p2pFailedBy, link.safety !== null)}</p>

      {link.safety ? (
        <details class="faq">
          <summary>核对安全码</summary>
          <p class="safety-code">{link.safety}</p>
          <p class="muted">
            在电脑的 DSH 里运行 <code>/mobile status</code>，两边的安全码一致，说明中间没有人冒充。安全码变化时手机会停止连接并提醒你。
          </p>
          <p class="muted">
            本机手机码 <code>{link.myCode}</code>。想让电脑只接受信任的手机，在电脑上运行 <code>/mobile lock</code>。
          </p>
        </details>
      ) : null}

      {phase === 'failed' || phase === 'idle' ? (
        <div class="sheet-actions">
          <button class="btn" onClick={() => link.retryP2P()}>
            <RotateCcw size={15} />
            立即重试直连
          </button>
        </div>
      ) : phase === 'off' ? (
        <div class="sheet-actions">
          <a class="btn" href="#/account" onClick={props.onClose}>
            去账号页开启直连
          </a>
        </div>
      ) : null}
    </Sheet>
  );
}

function explain(phase: DeviceLink['p2pPhase'], wait: number, by: DeviceLink['p2pFailedBy'], e2e: boolean): string {
  const relay = e2e ? '经服务器转发，内容端到端加密，服务器看不到' : '经服务器转发（两段传输都加密），服务器不保存会话内容';
  switch (phase) {
    case 'open':
      return '会话内容和语音在手机与电脑之间直接传输（加密），不经过服务器。直连断开时会自动改走服务器，不影响使用。';
    case 'trying':
      return `正在和电脑建立直连，大约需要几秒。期间数据${relay}，不影响使用。`;
    case 'failed':
      return `这次没能直连：${by === 'desktop' ? '电脑端暂时不接受直连（连接数已满或插件版本较旧）' : '两端的网络不允许直接连通（常见于手机流量与公司网络之间）'}。现在${relay}。${wait > 0 ? `${wait} 秒后自动再试。` : '马上自动再试。'}`;
    case 'off':
      return `你在账号页关闭了点对点直连，所有数据${relay}。`;
    case 'unsupported':
      return `当前浏览器不支持直连，数据${relay}。可以换用系统浏览器或 DSH 随行 App。`;
    default:
      return `数据${relay}。`;
  }
}
