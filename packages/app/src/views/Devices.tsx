import {useEffect, useRef, useState} from 'preact/hooks';
import {ChevronRight, CircleHelp, Copy, Laptop, Plus, UserRound} from 'lucide-preact';
import type {DeviceInfo} from '@dsh-mobile/protocol';
import {api} from '../lib/api';
import {copyText, pairCommand} from '../lib/site';
import {go} from '../lib/router';
import {Alert, CenterState, Sheet, Spinner, TopBar, relativeTime} from '../components/ui';

export function useDevices() {
  const [devices, setDevices] = useState<DeviceInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = async () => {
    try {
      const r = await api.devices();
      setDevices(r.devices);
      setError(null);
      return r.devices;
    } catch (e) {
      setError(e instanceof Error ? e.message : '读取失败');
      return null;
    }
  };
  return {devices, error, load};
}

export function Devices(props: {autoOpen: boolean}) {
  const {devices, error, load} = useDevices();
  const [pairing, setPairing] = useState(false);

  useEffect(() => {
    void load().then(list => {
      if (!props.autoOpen || !list) return;
      const last = localStorage.getItem('dshm:lastDevice');
      const target = list.find(d => d.id === last) ?? (list.length === 1 ? list[0] : undefined);
      if (target) go({name: 'sessions', deviceId: target.id}, true);
    });
    const timer = window.setInterval(() => void load(), 15_000);
    return () => clearInterval(timer);
  }, []);

  return (
    <div class="screen">
      <TopBar
        title="我的电脑"
        actions={
          <>
            <a class="icon-btn" href="#/help" aria-label="使用说明">
              <CircleHelp size={22} />
            </a>
            <a class="icon-btn" href="#/account" aria-label="账号">
              <UserRound size={22} />
            </a>
          </>
        }
      />
      <main class="content">
        {error ? (
          <Alert tone="error" action={<button class="btn small" onClick={() => void load()}>重试</button>}>
            {error}
          </Alert>
        ) : null}
        {devices === null && !error ? (
          <CenterState icon={<Spinner />} title="正在读取" />
        ) : devices && devices.length === 0 ? (
          <CenterState
            icon={<Laptop size={36} strokeWidth={1.5} />}
            title="还没有连接电脑"
            action={
              <button class="btn primary" onClick={() => setPairing(true)}>
                <Plus size={18} />
                添加电脑
              </button>
            }
          >
            先在电脑上的 DSH 里装好插件（<a href="#/help">安装说明</a>），再点「添加电脑」用配对码把它连到这个账号。
          </CenterState>
        ) : devices ? (
          <>
            <div class="list">
              {devices.map(d => (
                <a class="row" key={d.id} href={`#/d/${encodeURIComponent(d.id)}`}>
                  <Laptop size={22} strokeWidth={1.75} />
                  <div class="row-main">
                    <div class="row-title">{d.name}</div>
                    <div class="row-sub">
                      <span class={`dot ${d.online ? 'on' : ''}`} />
                      <span>{d.online ? '在线' : d.lastSeen ? `离线 · ${relativeTime(d.lastSeen)}在线` : '离线 · 尚未连接'}</span>
                    </div>
                  </div>
                  <ChevronRight size={18} class="row-trail" />
                </a>
              ))}
              <button class="row add-row" onClick={() => setPairing(true)}>
                <Plus size={22} />
                <div class="row-main">添加电脑</div>
              </button>
            </div>
          </>
        ) : null}
      </main>
      {pairing ? (
        <PairSheet
          known={devices?.map(d => d.id) ?? []}
          onClose={() => setPairing(false)}
          onPaired={device => {
            setPairing(false);
            void load();
            go({name: 'sessions', deviceId: device.id});
          }}
        />
      ) : null}
    </div>
  );
}

export function PairSheet(props: {known: string[]; onClose: () => void; onPaired: (device: DeviceInfo) => void}) {
  const [code, setCode] = useState<{code: string; expiresAt: number} | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const [copied, setCopied] = useState(false);
  const known = useRef(new Set(props.known));

  const fetchCode = async () => {
    setError(null);
    setCode(null);
    try {
      setCode(await api.pairCode());
    } catch (e) {
      setError(e instanceof Error ? e.message : '获取配对码失败');
    }
  };

  useEffect(() => {
    void fetchCode();
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    // Watch for the desktop to claim the code.
    const poll = window.setInterval(async () => {
      try {
        const {devices} = await api.devices();
        const fresh = devices.find(d => !known.current.has(d.id));
        if (fresh) props.onPaired(fresh);
      } catch {
        // keep waiting; the code stays valid
      }
    }, 2500);
    return () => {
      clearInterval(tick);
      clearInterval(poll);
    };
  }, []);

  const shown = code ? `${code.code.slice(0, 4)}-${code.code.slice(4)}` : '';
  const command = pairCommand(shown);
  const remaining = code ? Math.max(0, Math.ceil((code.expiresAt - now) / 1000)) : 0;
  const expired = code !== null && remaining === 0;

  const copy = async () => {
    try {
      await copyText(command);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <Sheet title="添加电脑" onClose={props.onClose}>
      <p>在电脑上完成两步，这台电脑就会出现在列表里。</p>
      <ol class="steps">
        <li>
          在电脑上装好 DSH 随行插件并重启 DSH（<a href="#/help">怎么安装</a>）。
        </li>
        <li>在任意 DSH 会话里发送下面这条命令：</li>
      </ol>
      {error ? (
        <Alert tone="error" action={<button class="btn small" onClick={() => void fetchCode()}>重新获取</button>}>
          {error}
        </Alert>
      ) : !code ? (
        <div class="center-state" style={{padding: '24px'}}>
          <Spinner />
        </div>
      ) : (
        <>
          <div class="pair-code" aria-label={`配对码 ${shown}`}>
            {expired ? '已过期' : shown}
          </div>
          {!expired ? (
            <div class="cmd">
              {/* the server address must be readable when typing this on the computer */}
              <code style={{whiteSpace: 'normal', overflowWrap: 'anywhere'}}>{command}</code>
              <button class="btn small" onClick={copy} aria-label="复制命令">
                <Copy size={16} />
                {copied ? '已复制' : '复制'}
              </button>
            </div>
          ) : null}
          <p class="muted" style={{marginTop: '10px'}} aria-live="polite">
            {expired ? '配对码已过期。' : `等待电脑确认 · ${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')} 后过期，只能使用一次`}
          </p>
        </>
      )}
      <div class="sheet-actions">
        {expired ? (
          <button class="btn primary" onClick={() => void fetchCode()}>
            重新获取配对码
          </button>
        ) : null}
        <button class="btn" onClick={props.onClose}>
          关闭
        </button>
      </div>
    </Sheet>
  );
}
