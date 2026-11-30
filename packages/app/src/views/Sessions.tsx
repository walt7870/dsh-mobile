/**
 * Sessions of one computer, grouped by workspace folder.
 *
 * - Each folder folds (state kept per computer); "全部收起 / 全部展开" in the toolbar.
 * - A long folder shows its latest sessions and "显示全部 N 个".
 * - New session: the folder's own "+" or the floating button (choose a folder in a sheet).
 * - Search filters titles across folders and opens every folder with a match.
 */
import {ConnectionBadge} from '../components/Connection';
import {CopyLine, olderThan, useDownloads} from '../components/Guide';
import {INSTALL_COMMAND} from '../lib/site';
import {useEffect, useState} from 'preact/hooks';
import {ChevronDown, CircleHelp, Folder, LaptopMinimal, Pin, Plus, RefreshCw, Search, ShieldAlert, UserRound, WifiOff, X} from 'lucide-preact';
import {desktopFor, type Desktop, type SessionRow, type Workspace} from '../lib/desktop';
import {go} from '../lib/router';
import {Alert, CenterState, Sheet, Spinner, TopBar, relativeTime} from '../components/ui';

export function useDesktop(deviceId: string): Desktop {
  const desktop = desktopFor(deviceId);
  const [, force] = useState(0);
  useEffect(() => desktop.subscribe(() => force(n => n + 1)), [desktop]);
  return desktop;
}

export function statusText(desktop: Desktop): string {
  switch (desktop.status) {
    case 'online':
      return '在线';
    case 'connecting':
      return '正在连接…';
    case 'offline':
      return '网络已断开，正在重连';
    case 'desktop-offline':
      return '电脑不在线';
    case 'unauthorized':
      return '登录已失效';
    case 'removed':
      return '这台电脑已被移除';
    case 'key-changed':
      return '安全码变了，已停止连接';
    case 'not-trusted':
      return '这台电脑还不信任这部手机';
  }
}

const PREVIEW_COUNT = 5;

/** Folded folders and fully shown folders, remembered per computer. */
function useFolderState(deviceId: string) {
  const key = `dshm:folders:${deviceId}`;
  const read = (): {folded: string[]; expanded: string[]} => {
    try {
      return {folded: [], expanded: [], ...(JSON.parse(localStorage.getItem(key) ?? '{}') as object)};
    } catch {
      return {folded: [], expanded: []};
    }
  };
  const [state, setState] = useState(read);
  const save = (next: {folded: string[]; expanded: string[]}) => {
    setState(next);
    localStorage.setItem(key, JSON.stringify(next));
  };
  return {
    folded: new Set(state.folded),
    expanded: new Set(state.expanded),
    toggleFold(id: string) {
      const folded = new Set(state.folded);
      if (folded.has(id)) folded.delete(id);
      else folded.add(id);
      save({...state, folded: [...folded]});
    },
    setAllFolded(ids: string[], fold: boolean) {
      save({...state, folded: fold ? ids : []});
    },
    toggleShowAll(id: string) {
      const expanded = new Set(state.expanded);
      if (expanded.has(id)) expanded.delete(id);
      else expanded.add(id);
      save({...state, expanded: [...expanded]});
    },
  };
}

export function Sessions(props: {deviceId: string}) {
  const desktop = useDesktop(props.deviceId);
  const folders = useFolderState(props.deviceId);
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [creating, setCreating] = useState<string | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);

  useEffect(() => {
    localStorage.setItem('dshm:lastDevice', props.deviceId);
  }, [props.deviceId]);

  const name = desktop.link.device?.name ?? '电脑';
  const online = desktop.status === 'online';

  const newSession = async (workspaceId: string) => {
    if (creating) return;
    setChoosing(false);
    setCreating(workspaceId);
    setCreateError(null);
    try {
      const id = await desktop.createSession(workspaceId);
      go({name: 'chat', deviceId: props.deviceId, sessionId: id});
    } catch (e) {
      setCreateError(e instanceof Error ? e.message : '新建会话失败');
    } finally {
      setCreating(null);
    }
  };

  const q = query.trim().toLowerCase();
  const groups = desktop.workspaces
    .map(w => {
      const all = desktop.sessionsOf(w);
      return {w, all, rows: q ? all.filter(r => r.title.toLowerCase().includes(q)) : all};
    })
    .filter(g => !q || g.rows.length > 0);
  const allFolded = groups.length > 0 && groups.every(g => folders.folded.has(g.w.workspaceId));

  let body;
  if (desktop.status === 'unauthorized') {
    body = (
      <CenterState title="登录已失效" action={<a class="btn primary" href="#/login">重新登录</a>}>
        请重新登录后继续。
      </CenterState>
    );
  } else if (desktop.status === 'removed') {
    body = (
      <CenterState title="这台电脑已被移除" action={<a class="btn primary" href="#/">返回电脑列表</a>}>
        如需继续使用，请重新配对。
      </CenterState>
    );
  } else if (desktop.status === 'key-changed') {
    body = <KeyChanged desktop={desktop} />;
  } else if (desktop.status === 'not-trusted') {
    body = <NotTrusted desktop={desktop} />;
  } else if (desktop.status === 'desktop-offline' && !desktop.loaded) {
    const seen = desktop.link.device?.lastSeen;
    body = (
      <CenterState icon={<LaptopMinimal size={36} strokeWidth={1.5} />} title="电脑不在线">
        在电脑上打开 DSH 后会自动连接{seen ? `。上次在线：${relativeTime(seen)}` : ''}。如果已经打开，请在 DSH 里运行 <code>/mobile status</code> 查看连接状态。
      </CenterState>
    );
  } else if (!desktop.loaded) {
    body =
      desktop.status === 'offline' ? (
        <CenterState
          icon={<WifiOff size={32} strokeWidth={1.5} />}
          title="网络已断开"
          action={
            <button class="btn" onClick={() => desktop.link.reconnect()}>
              <RefreshCw size={16} />
              立即重连
            </button>
          }
        >
          恢复网络后会自动重连。
        </CenterState>
      ) : desktop.error ? (
        <Alert tone="error" action={<button class="btn small" onClick={() => void desktop.refreshSessions()}>重试</button>}>
          {desktop.error}
        </Alert>
      ) : (
        <ListSkeleton />
      );
  } else {
    body = (
      <>
        {!online ? <Alert tone="warn">{statusText(desktop)}，显示的是断开前的内容。</Alert> : null}
        {createError ? <Alert tone="error">{createError}</Alert> : null}
        {groups.length === 0 ? (
          <CenterState title={q ? '没有匹配的会话' : '还没有工作区'}>
            {q ? '换个关键词试试。' : '在电脑上的 DSH 里打开一个文件夹作为工作区，这里会同步显示。'}
          </CenterState>
        ) : (
          <div class="folder-toolbar">
            <span>
              {groups.length} 个文件夹 · {groups.reduce((n, g) => n + g.rows.length, 0)} 个会话
            </span>
            {!q ? (
              <button class="link-btn" onClick={() => folders.setAllFolded(groups.map(g => g.w.workspaceId), !allFolded)}>
                {allFolded ? '全部展开' : '全部收起'}
              </button>
            ) : null}
          </div>
        )}
        {groups.map(({w, all, rows}) => (
          <FolderGroup
            key={w.workspaceId}
            deviceId={props.deviceId}
            desktop={desktop}
            workspace={w}
            rows={rows}
            total={all.length}
            folded={!q && folders.folded.has(w.workspaceId)}
            showAll={Boolean(q) || folders.expanded.has(w.workspaceId)}
            onFold={() => folders.toggleFold(w.workspaceId)}
            onShowAll={() => folders.toggleShowAll(w.workspaceId)}
            onCreate={() => void newSession(w.workspaceId)}
            canCreate={online && creating === null}
            creating={creating === w.workspaceId}
          />
        ))}
      </>
    );
  }

  return (
    <div class="screen sessions-screen">
      {searching ? (
        <header class="topbar">
          <Search size={18} style={{marginLeft: '12px', color: 'var(--text-3)'}} />
          <input
            class="input search-input"
            placeholder="搜索会话标题"
            aria-label="搜索会话标题"
            value={query}
            autoFocus
            onInput={e => setQuery(e.currentTarget.value)}
          />
          <button
            class="icon-btn"
            aria-label="关闭搜索"
            onClick={() => {
              setQuery('');
              setSearching(false);
            }}
          >
            <X size={20} />
          </button>
        </header>
      ) : (
        <TopBar
          title={name}
          onBack={() => go({name: 'home'})}
          sub={
            <>
              <span class={`dot ${online ? 'on' : ''}`} />
              {statusText(desktop)}
              <ConnectionBadge link={desktop.link} />
            </>
          }
          actions={
            <>
              <button class="icon-btn" aria-label="搜索会话" onClick={() => setSearching(true)} disabled={!desktop.loaded}>
                <Search size={20} />
              </button>
              <a class="icon-btn" href="#/help" aria-label="使用说明">
                <CircleHelp size={20} />
              </a>
              <a class="icon-btn" href="#/account" aria-label="账号">
                <UserRound size={20} />
              </a>
            </>
          }
        />
      )}
      <main class="content">
        <PluginUpdate desktop={desktop} />
        {body}
      </main>
      {desktop.loaded && online && desktop.workspaces.length > 0 && !searching ? (
        <button class="fab" aria-label="新建会话" onClick={() => setChoosing(true)} disabled={creating !== null}>
          {creating ? <Spinner label="正在新建" /> : <Plus size={24} />}
        </button>
      ) : null}
      {choosing ? <ChooseFolder desktop={desktop} onPick={id => void newSession(id)} onClose={() => setChoosing(false)} /> : null}
    </div>
  );
}

function FolderGroup(props: {
  deviceId: string;
  desktop: Desktop;
  workspace: Workspace;
  rows: SessionRow[];
  total: number;
  folded: boolean;
  showAll: boolean;
  onFold: () => void;
  onShowAll: () => void;
  onCreate: () => void;
  canCreate: boolean;
  creating: boolean;
}) {
  const {workspace: w, rows} = props;
  const running = rows.filter(r => r.running).length;
  const waiting = rows.filter(r => props.desktop.interactionsFor(r.sessionId).length > 0).length;
  const shown = props.showAll ? rows : rows.slice(0, PREVIEW_COUNT);
  const hidden = rows.length - shown.length;
  const panelId = `folder-${w.workspaceId}`;
  return (
    <section class={`folder ${props.folded ? 'folded' : ''}`}>
      <div class="folder-head">
        <button class="folder-toggle" aria-expanded={!props.folded} aria-controls={panelId} onClick={props.onFold}>
          <ChevronDown size={18} class="folder-chevron" />
          <Folder size={17} class="folder-icon" />
          <span class="folder-name" title={w.path}>
            {w.title}
          </span>
          <span class="folder-count">{props.total}</span>
          {waiting ? <span class="tag wait">{waiting} 个待确认</span> : running ? <span class="tag run">{running} 个运行中</span> : null}
        </button>
        <button class="icon-btn folder-add" aria-label={`在「${w.title}」新建会话`} onClick={props.onCreate} disabled={!props.canCreate}>
          {props.creating ? <Spinner label="正在新建" /> : <Plus size={19} />}
        </button>
      </div>
      {props.folded ? null : (
        <div class="list" id={panelId}>
          {rows.length === 0 ? <div class="empty-row">还没有会话，点右上角「+」新建</div> : null}
          {shown.map(row => (
            <SessionItem key={row.sessionId} deviceId={props.deviceId} row={row} pinned={props.desktop.pinned.includes(row.sessionId)} waiting={props.desktop.interactionsFor(row.sessionId).length > 0} />
          ))}
          {hidden > 0 || (props.showAll && rows.length > PREVIEW_COUNT) ? (
            <button class="row more-row" onClick={props.onShowAll}>
              {hidden > 0 ? `显示全部 ${rows.length} 个会话` : '只显示最近 5 个'}
            </button>
          ) : null}
        </div>
      )}
    </section>
  );
}

function SessionItem(props: {deviceId: string; row: SessionRow; pinned: boolean; waiting: boolean}) {
  const {row} = props;
  const state = props.waiting ? 'wait' : row.running ? 'run' : 'idle';
  return (
    <a class="row session-row" href={`#/d/${encodeURIComponent(props.deviceId)}/s/${encodeURIComponent(row.sessionId)}`}>
      <span class={`state-dot ${state}`} aria-hidden="true" />
      <div class="row-main">
        <div class="row-title">{row.title}</div>
        <div class="row-sub">
          {props.pinned ? <Pin size={12} aria-label="已置顶" /> : null}
          <span>{props.waiting ? '等待你确认' : row.running ? '正在运行' : relativeTime(row.updatedAt)}</span>
        </div>
      </div>
    </a>
  );
}

/** Pick the folder for a new session; the most recently used first. */
function ChooseFolder(props: {desktop: Desktop; onPick: (workspaceId: string) => void; onClose: () => void}) {
  const latest = (w: Workspace) => Math.max(0, ...props.desktop.sessionsOf(w).map(r => r.updatedAt));
  const ordered = [...props.desktop.workspaces].sort((a, b) => latest(b) - latest(a));
  return (
    <Sheet title="新建会话" onClose={props.onClose}>
      <p>选择在哪个文件夹里开始。</p>
      <div class="list">
        {ordered.map(w => (
          <button class="row" key={w.workspaceId} onClick={() => props.onPick(w.workspaceId)}>
            <Folder size={18} />
            <div class="row-main">
              <div class="row-title">{w.title}</div>
              <div class="row-sub">
                <span>{w.path}</span>
              </div>
            </div>
          </button>
        ))}
      </div>
    </Sheet>
  );
}

function ListSkeleton() {
  return (
    <div class="skeleton" aria-busy="true" aria-label="正在读取会话">
      {[0, 1].map(g => (
        <div key={g} class="skeleton-group">
          <span class="sk sk-title" />
          <div class="list">
            {[0, 1, 2].map(i => (
              <div class="row" key={i}>
                <div class="row-main">
                  <span class="sk sk-line" />
                  <span class="sk sk-line short" />
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** The computer is not (provably) the one this phone connected to before. */
export function KeyChanged(props: {desktop: Desktop}) {
  const {link} = props.desktop;
  const code = link.newSafety;
  const [sure, setSure] = useState(false);
  return (
    <CenterState
      icon={<ShieldAlert size={36} strokeWidth={1.5} />}
      title={code ? '这台电脑的安全码变了' : '端到端加密不可用'}
      action={
        <div class="center-body">
          {code ? (
            <>
              <p>可能是电脑重装了插件，也可能有人在冒充这台电脑。请在电脑的 DSH 里运行 <code>/mobile status</code>，确认安全码是否为：</p>
              <p class="safety-code">{code}</p>
            </>
          ) : (
            <p>这台电脑以前支持端到端加密，现在没有了。可能是插件换回了旧版本，也可能是服务器隐藏了它。建议在电脑上更新插件。</p>
          )}
          <label class="check-line">
            <input type="checkbox" checked={sure} onChange={e => setSure(e.currentTarget.checked)} />
            {code ? '我已核对，两边的安全码一致' : '我知道原因，允许不加密地经服务器连接'}
          </label>
          <button class="btn primary" disabled={!sure} onClick={() => link.trustAgain()}>
            继续连接
          </button>
        </div>
      }
    />
  );
}

/** `/mobile lock` is on and this phone is not on the list. */
export function NotTrusted(props: {desktop: Desktop}) {
  const command = `/mobile allow ${props.desktop.link.myCode}`;
  return (
    <CenterState
      icon={<ShieldAlert size={36} strokeWidth={1.5} />}
      title="这台电脑还不信任这部手机"
      action={
        <div class="center-body">
          <p>电脑开启了「只允许信任的手机」。在电脑的任意 DSH 会话里发送：</p>
          <CopyLine text={command} label="复制命令" />
          <p>允许后这里会自动连上。</p>
        </div>
      }
    />
  );
}

/** The computer runs an older plugin than this server offers. */
function PluginUpdate(props: {desktop: Desktop}) {
  const {plugin, loaded} = useDownloads();
  const current = props.desktop.link.device?.host?.bridgeVersion;
  const key = `dshm:plugin:${plugin?.version}`;
  const [hidden, setHidden] = useState(false);
  if (!loaded || !plugin || !current || props.desktop.status !== 'online' || !olderThan(current, plugin.version) || hidden || localStorage.getItem(key)) return null;
  const canUpdate = !olderThan(current, '0.4.0');
  return (
    <div class="plugin-update" role="status">
      <div>
        <b>电脑插件有新版本 {plugin.version}</b>
        <span>{canUpdate ? '在电脑的 DSH 会话里发送，然后重启 DSH：' : '在电脑终端运行，然后重启 DSH（不用重新配对）：'}</span>
      </div>
      <CopyLine text={canUpdate ? '/mobile update' : INSTALL_COMMAND} label="复制更新命令" />
      <button
        class="btn small"
        onClick={() => {
          localStorage.setItem(key, '1');
          setHidden(true);
        }}
      >
        这个版本不再提醒
      </button>
    </div>
  );
}
