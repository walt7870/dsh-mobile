/**
 * Live state of one desktop: its workspaces and sessions, which sessions are running, and the
 * approvals and questions DSH forwards to every attached window (`$events`).
 *
 * Opened streams: `workspace/follow` (workspace membership and order) and `$events` (session
 * status, activity, additions and removals; approval and question requests). The session list
 * itself is `session/list`, re-read whenever `$events` says a session appeared, changed or left.
 */
import {DeviceLink, RemoteError, type LinkStatus, type StreamHandle} from './link';

export interface SessionRow {
  sessionId: string;
  title: string;
  updatedAt: number;
  running: boolean;
  blank: boolean;
  cwd: string;
  agentAvailable: boolean;
  model?: string;
  origin?: string;
  subagent: boolean;
}

export interface Workspace {
  workspaceId: string;
  path: string;
  title: string;
  sessionIds: string[];
}

export interface ApprovalRequest {
  kind: 'approval';
  eventId: string;
  agentId: string;
  toolName: string;
  callId?: string;
  reason?: string;
}

export interface QuestionRequest {
  kind: 'question';
  eventId: string;
  agentId: string;
  callId?: string;
  questions: {id: string; question: string; detail?: string; header?: string; multiSelect?: boolean; options?: {label: string; description?: string}[]}[];
}

export type Interaction = ApprovalRequest | QuestionRequest;

type Listener = () => void;

export class Desktop {
  readonly link: DeviceLink;
  workspaces: Workspace[] = [];
  archived = new Set<string>();
  pinned: string[] = [];
  sessions = new Map<string, SessionRow>();
  interactions: Interaction[] = [];
  loaded = false;
  error: string | null = null;
  private clientId: string | undefined;
  private streams: StreamHandle[] = [];
  private readonly listeners = new Set<Listener>();
  private refreshTimer: number | undefined;
  private unsubscribeLink: () => void;
  private lastStatus: LinkStatus;
  private lastTransport = 0;

  constructor(deviceId: string) {
    this.link = new DeviceLink(deviceId);
    this.lastStatus = this.link.status;
    this.unsubscribeLink = this.link.subscribe(() => {
      const status = this.link.status;
      if (status === 'online' && this.lastStatus !== 'online') this.open();
      else if (status === 'online' && this.link.transportVersion !== this.lastTransport) this.open(); // moved to / from the direct link
      if (status !== 'online') this.closeStreams();
      this.lastStatus = status;
      this.lastTransport = this.link.transportVersion;
      this.emit();
    });
  }

  get status(): LinkStatus {
    return this.link.status;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  dispose(): void {
    this.closeStreams();
    this.unsubscribeLink();
    this.link.dispose();
  }

  /** Sessions of one workspace in the desktop's order, without archived and subagent rows. */
  sessionsOf(workspace: Workspace): SessionRow[] {
    const rows: SessionRow[] = [];
    for (const id of workspace.sessionIds) {
      if (this.archived.has(id)) continue;
      const row = this.sessions.get(id);
      if (row && !row.subagent) rows.push(row);
    }
    const pinned = new Set(this.pinned);
    return rows.sort((a, b) => Number(pinned.has(b.sessionId)) - Number(pinned.has(a.sessionId)) || b.updatedAt - a.updatedAt);
  }

  interactionsFor(sessionId: string): Interaction[] {
    return this.interactions.filter(i => i.agentId === sessionId || i.agentId.startsWith(`${sessionId}:`));
  }

  async refreshSessions(): Promise<void> {
    try {
      const value = await this.link.rpc<{items: any[]}>('session/list', {_request: {}});
      const next = new Map<string, SessionRow>();
      for (const item of value.items ?? []) {
        const p = item.projections?.values ?? {};
        next.set(item.sessionId, {
          sessionId: item.sessionId,
          title: typeof p.title === 'string' && p.title.trim() ? p.title : item.blank ? '新会话' : '未命名会话',
          updatedAt: Math.max(item.updatedAt ?? 0, p.sessionListMetadata?.lastPromptAt ?? 0),
          running: item.running === true,
          blank: item.blank === true,
          cwd: item.cwd ?? '',
          agentAvailable: item.agentAvailable === true,
          model: p.modelSelection?.next?.model ?? p.modelSelection?.lastUsed?.model,
          origin: item.origin,
          subagent: item.origin === 'subagent' || Boolean(p.subagent),
        });
      }
      this.sessions = next;
      this.loaded = true;
      this.error = null;
    } catch (error) {
      this.error = error instanceof RemoteError ? error.message : '读取会话失败';
    }
    this.emit();
  }

  async createSession(workspaceId: string): Promise<string> {
    const value = await this.link.rpc<{sessionId: string}>('session/create', {request: {workspaceId}});
    await this.refreshSessions();
    return value.sessionId;
  }

  async answer(interaction: Interaction, value: unknown): Promise<void> {
    if (!this.clientId) throw new RemoteError('link/offline', '尚未连接');
    await this.link.rpc('$events/result', {clientId: this.clientId, eventId: interaction.eventId, outcome: {kind: 'result', value}});
    this.interactions = this.interactions.filter(i => i.eventId !== interaction.eventId);
    this.emit();
  }

  private emit(): void {
    for (const l of this.listeners) l();
  }

  private scheduleRefresh(): void {
    clearTimeout(this.refreshTimer);
    this.refreshTimer = window.setTimeout(() => void this.refreshSessions(), 300);
  }

  private closeStreams(): void {
    for (const s of this.streams) s.close();
    this.streams = [];
    this.clientId = undefined;
    this.interactions = [];
  }

  private open(): void {
    this.closeStreams();
    void this.refreshSessions();
    this.streams.push(
      this.link.stream(
        'workspace/follow',
        {},
        item => this.onWorkspace(item),
        error => this.onStreamEnd(error)
      ),
      this.link.stream(
        '$events',
        {},
        item => this.onEvent(item),
        error => this.onStreamEnd(error)
      )
    );
  }

  private onStreamEnd(error?: RemoteError): void {
    if (this.link.status !== 'online' || error?.code === 'link/transport') return;
    // A stream the desktop ended while still online: reopen once after a short pause.
    if (error) this.error = error.message;
    window.setTimeout(() => {
      if (this.link.status === 'online') this.open();
    }, 1500);
    this.emit();
  }

  private onWorkspace(item: any): void {
    const value = item?.type === 'baseline' ? item.value : item?.value ?? item;
    if (!value) return;
    if (Array.isArray(value.items)) {
      this.workspaces = value.items.map((w: any) => ({workspaceId: w.workspaceId, path: w.path, title: w.title || lastSegment(w.path), sessionIds: w.sessionIds ?? []}));
    }
    if (Array.isArray(value.archivedSessionIds)) this.archived = new Set(value.archivedSessionIds);
    if (Array.isArray(value.pinnedSessionIds)) this.pinned = value.pinnedSessionIds;
    this.emit();
    this.scheduleRefresh();
  }

  private onEvent(item: any): void {
    if (!item) return;
    if (item.type === 'ready') {
      this.clientId = item.clientId;
      return;
    }
    if (item.type === 'emit') {
      const [first, second] = item.args ?? [];
      if (item.event === 'api-session/status' && typeof first === 'string') {
        const row = this.sessions.get(first);
        if (row) {
          row.running = second === true;
          this.sessions = new Map(this.sessions);
          this.emit();
        }
        if (!row) this.scheduleRefresh();
      } else if (item.event === 'api-session/added' || item.event === 'api-session/removed' || item.event === 'api-session/activity') {
        this.scheduleRefresh();
      } else if (item.event.startsWith?.('session/title') || item.event === 'api-session/error') {
        this.scheduleRefresh();
      }
      return;
    }
    if (item.type === 'waterfall') {
      const request = item.request ?? {};
      if (item.event === 'approval/request') {
        this.interactions = [
          ...this.interactions,
          {
            kind: 'approval',
            eventId: item.eventId,
            agentId: String(item.agentId ?? ''),
            toolName: request.toolName ?? '工具',
            callId: request.callId,
            reason: pickReason(request),
          },
        ];
      } else if (item.event === 'user-questions/request' && Array.isArray(request.questions)) {
        this.interactions = [
          ...this.interactions,
          {kind: 'question', eventId: item.eventId, agentId: String(item.agentId ?? ''), callId: request.wait?.callId, questions: request.questions},
        ];
      } else {
        // An interaction this app cannot answer: hand it on so the desktop window can.
        void this.link
          .rpc('$events/result', {clientId: this.clientId, eventId: item.eventId, outcome: {kind: 'next'}})
          .catch(() => undefined);
        return;
      }
      this.emit();
      return;
    }
    if (item.type === 'cancel') {
      this.interactions = this.interactions.filter(i => i.eventId !== item.eventId);
      this.emit();
    }
  }
}

function pickReason(request: any): string | undefined {
  const display = request.displayReason;
  if (display && typeof display === 'object') return display['zh-CN'] ?? display.zh ?? display.en ?? Object.values(display)[0];
  return typeof request.reason === 'string' ? request.reason : undefined;
}

function lastSegment(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

const desktops = new Map<string, Desktop>();

/** One live Desktop per device for the lifetime of the page. */
export function desktopFor(deviceId: string): Desktop {
  let d = desktops.get(deviceId);
  if (!d) {
    d = new Desktop(deviceId);
    desktops.set(deviceId, d);
  }
  return d;
}

export function disposeDesktops(): void {
  for (const d of desktops.values()) d.dispose();
  desktops.clear();
}
