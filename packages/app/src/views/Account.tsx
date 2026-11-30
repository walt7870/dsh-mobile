import {useEffect, useState} from 'preact/hooks';
import {Laptop, LogOut} from 'lucide-preact';
import type {DeviceInfo, PublicUser} from '@dsh-mobile/protocol';
import {api, type RelayConfig} from '../lib/api';
import {back} from '../lib/router';
import {Alert, Sheet, TopBar, relativeTime} from '../components/ui';
import {FeishuIcon} from './Login';
import {APK_URL, shellVersion} from '../components/Guide';
import {SITE_LABEL} from '../lib/site';
import {p2pPreferred, setP2PPreferred} from '../lib/link';
import {useDevices} from './Devices';

export function Account(props: {user: PublicUser; config: RelayConfig | null; notice?: string | null; onUser: (u: PublicUser) => void; onSignedOut: () => void}) {
  const {devices, error, load} = useDevices();
  const [editing, setEditing] = useState<DeviceInfo | null>(null);
  const [password, setPassword] = useState(false);
  const [profile, setProfile] = useState(false);
  const [message, setMessage] = useState<{tone: 'info' | 'error'; text: string} | null>(props.notice ? {tone: 'info', text: props.notice} : null);
  const [busy, setBusy] = useState(false);
  const p2pSupported = typeof RTCPeerConnection !== 'undefined';
  const [p2p, setP2p] = useState(p2pPreferred());

  useEffect(() => void load(), []);

  const logout = async () => {
    setBusy(true);
    try {
      await api.logout();
      props.onSignedOut();
    } catch (e) {
      setMessage({tone: 'error', text: e instanceof Error ? e.message : '退出失败'});
      setBusy(false);
    }
  };

  const unlink = async () => {
    setBusy(true);
    try {
      const r = await api.unlinkFeishu();
      props.onUser(r.user);
      setMessage({tone: 'info', text: '已解除飞书绑定'});
    } catch (e) {
      setMessage({tone: 'error', text: e instanceof Error ? e.message : '操作失败'});
    } finally {
      setBusy(false);
    }
  };

  const u = props.user;
  return (
    <div class="screen">
      <TopBar title="账号" onBack={() => back({name: 'home'})} />
      <main class="content">
        {message ? <Alert tone={message.tone}>{message.text}</Alert> : null}
        <div class="section-head">
          <h2>个人信息</h2>
        </div>
        <div class="list">
          <button class="row" onClick={() => setProfile(true)}>
            <div class="row-main">
              <div class="row-title">{u.displayName}</div>
              <div class="row-sub">
                <span>用户名 {u.username}</span>
              </div>
            </div>
            <span class="row-trail">修改昵称</span>
          </button>
          {u.email ? (
            <div class="row" style={{cursor: 'default'}}>
              <div class="row-main">
                邮箱
                <div class="row-sub">
                  <span>{u.email}</span>
                </div>
              </div>
              <span class="row-trail">已验证</span>
            </div>
          ) : null}
          <button class="row" onClick={() => setPassword(true)}>
            <div class="row-main">登录密码</div>
            <span class="row-trail">修改</span>
          </button>
          {props.config?.feishu ? (
            u.feishu ? (
              <button class="row" onClick={() => void unlink()} disabled={busy}>
                <FeishuIcon />
                <div class="row-main">
                  飞书
                  <div class="row-sub">
                    <span>已绑定，可以用飞书登录</span>
                  </div>
                </div>
                <span class="row-trail">解除绑定</span>
              </button>
            ) : (
              <a class="row" href={api.feishuUrl('link')}>
                <FeishuIcon />
                <div class="row-main">
                  飞书
                  <div class="row-sub">
                    <span>未绑定</span>
                  </div>
                </div>
                <span class="row-trail">绑定</span>
              </a>
            )
          ) : null}
        </div>

        <div class="section-head">
          <h2>已连接的电脑</h2>
        </div>
        {error ? <Alert tone="error">{error}</Alert> : null}
        <div class="list">
          {devices?.length === 0 ? <div class="empty-row">还没有连接电脑</div> : null}
          {devices?.map(d => (
            <button class="row" key={d.id} onClick={() => setEditing(d)}>
              <Laptop size={20} strokeWidth={1.75} />
              <div class="row-main">
                <div class="row-title">{d.name}</div>
                <div class="row-sub">
                  <span class={`dot ${d.online ? 'on' : ''}`} />
                  <span>
                    {d.online ? '在线' : d.lastSeen ? `${relativeTime(d.lastSeen)}在线` : '尚未连接'}
                    {d.host?.platform ? ` · ${platformName(d.host.platform)}` : ''}
                  </span>
                </div>
              </div>
              <span class="row-trail">管理</span>
            </button>
          ))}
        </div>

        <div class="section-head">
          <h2>连接</h2>
        </div>
        <div class="list">
          <label class="row switch-row">
            <div class="row-main">
              点对点直连
              <div class="row-sub">
                <span>能直连时数据不经过服务器，更快；连不上会自动改走服务器</span>
              </div>
            </div>
            <input
              type="checkbox"
              class="switch"
              checked={p2p}
              disabled={!p2pSupported}
              onChange={e => {
                const on = e.currentTarget.checked;
                setP2PPreferred(on);
                setP2p(on);
                setMessage({tone: 'info', text: on ? '已开启点对点直连，重新进入电脑后生效' : '已关闭点对点直连，重新进入电脑后生效'});
              }}
            />
          </label>
        </div>

        {shellVersion() ? (
          <>
            <div class="section-head">
              <h2>App</h2>
            </div>
            <div class="list">
              <div class="row" style={{cursor: 'default'}}>
                <div class="row-main">
                  Android App
                  <div class="row-sub">
                    <span>版本 {window.DSHApp?.version() ?? shellVersion()}</span>
                  </div>
                </div>
                {window.DSHApp ? (
                  <button class="btn small" onClick={() => window.DSHApp?.checkUpdate()}>
                    检查更新
                  </button>
                ) : (
                  <a class="btn small" href={APK_URL} download="DSH随行.apk">
                    下载新版
                  </a>
                )}
              </div>
              {window.DSHApp?.changeServer ? (
                <div class="row" style={{cursor: 'default'}}>
                  <div class="row-main">
                    服务器
                    <div class="row-sub">
                      <span>{SITE_LABEL}</span>
                    </div>
                  </div>
                  <button class="btn small" onClick={() => window.DSHApp?.changeServer?.()}>
                    更换
                  </button>
                </div>
              ) : null}
            </div>
          </>
        ) : null}

        <div class="page-actions">
          <button class="btn danger block" onClick={() => void logout()} disabled={busy}>
            <LogOut size={18} />
            退出登录
          </button>
          <p class="muted" style={{textAlign: 'center'}}>
            DSH 随行 {props.config?.version ?? ''} · <a href="#/help">使用说明</a>
          </p>
        </div>
      </main>
      {editing ? (
        <DeviceSheet
          device={editing}
          onClose={() => setEditing(null)}
          onChanged={text => {
            setEditing(null);
            setMessage({tone: 'info', text});
            void load();
          }}
        />
      ) : null}
      {password ? (
        <PasswordSheet
          onClose={() => setPassword(false)}
          onDone={() => {
            setPassword(false);
            setMessage({tone: 'info', text: '密码已更新，其他设备上的登录已退出'});
          }}
        />
      ) : null}
      {profile ? (
        <ProfileSheet
          user={u}
          onClose={() => setProfile(false)}
          onDone={user => {
            setProfile(false);
            props.onUser(user);
          }}
        />
      ) : null}
    </div>
  );
}

function platformName(p: string): string {
  return p === 'darwin' ? 'macOS' : p === 'win32' ? 'Windows' : p === 'linux' ? 'Linux' : p;
}

function DeviceSheet(props: {device: DeviceInfo; onClose: () => void; onChanged: (message: string) => void}) {
  const [name, setName] = useState(props.device.name);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rename = async (e: Event) => {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.renameDevice(props.device.id, name.trim());
      props.onChanged('名称已保存');
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败');
      setBusy(false);
    }
  };
  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.removeDevice(props.device.id);
      props.onChanged(`已移除「${props.device.name}」，它不会再连接到这个账号`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '移除失败');
      setBusy(false);
    }
  };
  return (
    <Sheet title={props.device.name} onClose={props.onClose}>
      {error ? <Alert tone="error">{error}</Alert> : null}
      {confirming ? (
        <>
          <p>移除后，这台电脑上的 DSH 随行凭据立即失效，手机不能再查看它的会话。电脑上的会话不会被删除。需要时可以重新配对。</p>
          <div class="sheet-actions">
            <button class="btn danger" disabled={busy} onClick={() => void remove()}>
              {busy ? '正在移除…' : '移除这台电脑'}
            </button>
            <button class="btn" onClick={() => setConfirming(false)} disabled={busy}>
              取消
            </button>
          </div>
        </>
      ) : (
        <form onSubmit={rename}>
          <div class="field" style={{marginTop: '12px'}}>
            <label for="dname">名称</label>
            <input id="dname" class="input" maxLength={40} value={name} onInput={e => setName(e.currentTarget.value)} />
          </div>
          {props.device.host ? (
            <dl class="kv">
              <dt>主机名</dt>
              <dd>{props.device.host.hostname}</dd>
              <dt>插件版本</dt>
              <dd>{props.device.host.bridgeVersion}</dd>
            </dl>
          ) : null}
          <div class="sheet-actions">
            <button class="btn primary" type="submit" disabled={busy || !name.trim() || name.trim() === props.device.name}>
              保存名称
            </button>
            <button class="btn danger" type="button" onClick={() => setConfirming(true)}>
              移除这台电脑
            </button>
          </div>
        </form>
      )}
    </Sheet>
  );
}

function PasswordSheet(props: {onClose: () => void; onDone: () => void}) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: Event) => {
    e.preventDefault();
    if (busy) return;
    if (next.length < 8) return setError('新密码至少 8 位');
    if (next !== confirm) return setError('两次输入的新密码不一致');
    setBusy(true);
    setError(null);
    try {
      await api.changePassword(current, next);
      props.onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : '修改失败');
      setBusy(false);
    }
  };
  return (
    <Sheet title="修改密码" onClose={props.onClose}>
      <p>飞书注册的账号可以留空当前密码，直接设置一个密码。</p>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <form onSubmit={submit}>
        <input type="text" autocomplete="username" class="visually-hidden" tabIndex={-1} aria-hidden="true" />
        <div class="field">
          <label for="cur">当前密码</label>
          <input id="cur" class="input" type="password" autocomplete="current-password" value={current} onInput={e => setCurrent(e.currentTarget.value)} />
        </div>
        <div class="field">
          <label for="new">新密码</label>
          <input id="new" class="input" type="password" autocomplete="new-password" value={next} onInput={e => setNext(e.currentTarget.value)} />
          <span class="hint">至少 8 位</span>
        </div>
        <div class="field">
          <label for="new2">确认新密码</label>
          <input id="new2" class="input" type="password" autocomplete="new-password" value={confirm} onInput={e => setConfirm(e.currentTarget.value)} />
        </div>
        <div class="sheet-actions">
          <button class="btn primary" type="submit" disabled={busy}>
            {busy ? '正在保存…' : '保存新密码'}
          </button>
        </div>
      </form>
    </Sheet>
  );
}

function ProfileSheet(props: {user: PublicUser; onClose: () => void; onDone: (u: PublicUser) => void}) {
  const [name, setName] = useState(props.user.displayName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: Event) => {
    e.preventDefault();
    if (busy || !name.trim()) return;
    setBusy(true);
    try {
      props.onDone((await api.setDisplayName(name.trim())).user);
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败');
      setBusy(false);
    }
  };
  return (
    <Sheet title="修改昵称" onClose={props.onClose}>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <form onSubmit={submit}>
        <div class="field" style={{marginTop: '12px'}}>
          <label for="nick">昵称</label>
          <input id="nick" class="input" maxLength={40} value={name} onInput={e => setName(e.currentTarget.value)} />
        </div>
        <div class="sheet-actions">
          <button class="btn primary" type="submit" disabled={busy || !name.trim()}>
            保存
          </button>
        </div>
      </form>
    </Sheet>
  );
}
