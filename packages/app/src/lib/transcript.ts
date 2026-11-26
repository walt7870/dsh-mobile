/**
 * Builds what the phone shows from DSH's durable session events (`session/follow`,
 * `session/events`) and the live assistant stream frames that come before each durable
 * `assistant/message`.
 *
 * Shown: the user's own messages (`source.kind` user / user-rpc), assistant text and reasoning,
 * tool calls with their results, slash commands, and turn failures or interruptions. Context the
 * Host injects for the model (runtime context, time, skill catalog, system prompt) is skipped, as
 * the desktop window does.
 */

export interface WireEvent {
  type: string;
  seq: number;
  time: number;
  data: any;
}

export type Block = {type: 'text' | 'reasoning'; text: string};

export type Item =
  | {kind: 'user'; key: string; seq: number; time: number; text: string; attachments: number; pending?: boolean}
  | {kind: 'assistant'; key: string; seq: number; time: number; blocks: Block[]; live: boolean}
  | {
      kind: 'tool';
      key: string;
      seq: number;
      time: number;
      callId: string;
      name: string;
      args: string;
      status: 'running' | 'done' | 'error' | 'interrupted';
      result?: string;
    }
  | {kind: 'command'; key: string; seq: number; time: number; name: string; args: string; status: 'running' | 'success' | 'error'; text?: string}
  | {kind: 'notice'; key: string; seq: number; time: number; tone: 'info' | 'warn' | 'error'; text: string};

interface LiveBlock {
  type: string;
  text: string;
  name?: string;
}

interface LiveAttempt {
  attemptId: string;
  startedAfterSeq: number;
  blocks: Map<number, LiveBlock>;
  /** Set once the stream ended committed; dropped when that durable seq is present. */
  committedSeq?: number;
}

/** Assistant messages the reader watched stream in; the chat keeps these unfolded. */
export const streamedKeys = new Set<string>();

const VISIBLE_USER_SOURCES = new Set(['user', 'user-rpc', 'retry']);

export class Transcript {
  private readonly events = new Map<number, WireEvent>();
  private live: LiveAttempt | undefined;
  private cache: Item[] | undefined;
  /** Lowest seq loaded; older pages come before it. */
  firstSeq = Number.POSITIVE_INFINITY;
  lastSeq = 0;
  hasMore = false;
  /** Locally sent prompts, shown until their durable message arrives (matched by requestId). */
  private readonly pending = new Map<string, {text: string; time: number}>();

  reset(): void {
    this.events.clear();
    this.sortedCache = undefined;
    this.live = undefined;
    this.firstSeq = Number.POSITIVE_INFINITY;
    this.lastSeq = 0;
    this.hasMore = false;
    this.cache = undefined;
  }

  /** `snapshot` frame of `session/follow`. */
  applySnapshot(snapshot: {records: {event: WireEvent}[]; hasMore: boolean; cursor: number; assistantStream?: any}): void {
    this.reset();
    for (const r of snapshot.records) this.add(r.event);
    this.hasMore = snapshot.hasMore;
    if (snapshot.records.length === 0) this.firstSeq = snapshot.cursor + 1;
    const active = snapshot.assistantStream?.activeAttempt;
    if (active) {
      this.live = {attemptId: active.attemptId, startedAfterSeq: active.startedAfterSeq ?? this.lastSeq, blocks: new Map()};
      for (const member of active.stream ?? []) this.applyCompact(member);
    }
    this.cache = undefined;
  }

  /** One page of older history (`session/events` with beforeSeq). */
  prepend(page: {records: {event: WireEvent}[]; hasMore: boolean}): void {
    for (const r of page.records) this.add(r.event);
    this.hasMore = page.hasMore;
    this.cache = undefined;
  }

  /** A live follow frame: `{type:'event', event}` or `{type:'assistant-stream', frame}`. */
  applyFrame(frame: any): void {
    if (frame?.type === 'event') {
      this.add(frame.event);
      if (this.live?.committedSeq !== undefined && this.events.has(this.live.committedSeq)) this.live = undefined;
      if (frame.event.type === 'turn/end' || frame.event.type === 'step/end') {
        if (this.live && this.live.committedSeq === undefined && frame.event.type === 'turn/end') this.live = undefined;
      }
    } else if (frame?.type === 'assistant-stream') {
      this.applyStream(frame.frame);
    }
    this.cache = undefined;
  }

  addPending(requestId: string, text: string): void {
    this.pending.set(requestId, {text, time: Date.now()});
    this.cache = undefined;
  }

  dropPending(requestId: string): void {
    this.pending.delete(requestId);
    this.cache = undefined;
  }

  /** The session is running a turn, judging from durable events alone. */
  get running(): boolean {
    let open = false;
    for (const e of this.sorted()) {
      if (e.type === 'turn/start') open = true;
      else if (e.type === 'turn/end') open = false;
    }
    return open || this.live !== undefined;
  }

  items(): Item[] {
    if (this.cache) return this.cache;
    const items: Item[] = [];
    const tools = new Map<string, Extract<Item, {kind: 'tool'}>>();
    const commands = new Map<string, Extract<Item, {kind: 'command'}>>();
    const seenRpc = new Set<string>();
    for (const e of this.sorted()) {
      const d = e.data ?? {};
      switch (e.type) {
        case 'user/message': {
          const kind = d.source?.kind;
          if (!VISIBLE_USER_SOURCES.has(kind)) break;
          const text = textOf(d.content);
          const attachments = (d.content ?? []).filter((c: any) => c?.type === 'image' || c?.type === 'file').length;
          if (d.source?.rpcId) seenRpc.add(d.source.rpcId);
          if (kind === 'retry' && !text) {
            items.push({kind: 'notice', key: `n${e.seq}`, seq: e.seq, time: e.time, tone: 'info', text: '继续上一轮'});
            break;
          }
          items.push({kind: 'user', key: `u${e.seq}`, seq: e.seq, time: e.time, text, attachments});
          break;
        }
        case 'assistant/message': {
          const content: any[] = d.message?.content ?? [];
          const blocks: Block[] = [];
          for (const c of content) {
            if (c?.type === 'text' && c.text) blocks.push({type: 'text', text: c.text});
            else if (c?.type === 'reasoning' && c.text) blocks.push({type: 'reasoning', text: c.text});
          }
          if (blocks.length) items.push({kind: 'assistant', key: `a${e.seq}`, seq: e.seq, time: e.time, blocks, live: false});
          for (const c of content) {
            if (c?.type !== 'tool-call') continue;
            const tool: Extract<Item, {kind: 'tool'}> = {
              kind: 'tool',
              key: `t${c.id}`,
              seq: e.seq,
              time: e.time,
              callId: c.id,
              name: c.name,
              args: typeof c.arguments === 'string' ? c.arguments : JSON.stringify(c.arguments ?? {}),
              status: 'running',
            };
            tools.set(c.id, tool);
            items.push(tool);
          }
          break;
        }
        case 'tool/result': {
          const callId = d.message?.toolCallId ?? d.message?.source?.callId;
          const tool = tools.get(callId);
          if (!tool) break;
          tool.result = textOf(d.message?.content);
          tool.status = d.message?.isError || d.isError ? 'error' : 'done';
          break;
        }
        case 'command/run': {
          const cmd: Extract<Item, {kind: 'command'}> = {
            kind: 'command',
            key: `c${e.seq}`,
            seq: e.seq,
            time: e.time,
            name: d.name,
            args: (d.args ?? '').trim(),
            status: 'running',
          };
          commands.set(d.commandId, cmd);
          items.push(cmd);
          break;
        }
        case 'command/done': {
          const cmd = commands.get(d.commandId);
          if (!cmd) break;
          cmd.status = d.kind === 'error' ? 'error' : 'success';
          cmd.text = d.text;
          break;
        }
        case 'turn/end': {
          const reason = d.reason ?? {};
          for (const tool of tools.values()) if (tool.status === 'running') tool.status = 'interrupted';
          if (reason.kind === 'aborted' || reason.kind === 'interrupted') {
            items.push({kind: 'notice', key: `n${e.seq}`, seq: e.seq, time: e.time, tone: 'warn', text: '已停止'});
          } else if (reason.kind === 'error') {
            items.push({kind: 'notice', key: `n${e.seq}`, seq: e.seq, time: e.time, tone: 'error', text: `本轮出错${reason.error?.message ? `：${reason.error.message}` : ''}`});
          } else if (reason.kind === 'max-tokens') {
            items.push({kind: 'notice', key: `n${e.seq}`, seq: e.seq, time: e.time, tone: 'warn', text: '回复达到长度上限'});
          } else if (reason.kind === 'blocked') {
            items.push({kind: 'notice', key: `n${e.seq}`, seq: e.seq, time: e.time, tone: 'warn', text: '本轮被阻止'});
          }
          break;
        }
        default:
          break;
      }
    }
    if (this.live) {
      const blocks: Block[] = [];
      const order = [...this.live.blocks.entries()].sort((a, b) => a[0] - b[0]);
      for (const [, b] of order) {
        if ((b.type === 'text' || b.type === 'reasoning') && b.text) blocks.push({type: b.type, text: b.text});
      }
      const seq = this.live.startedAfterSeq + 0.5;
      if (blocks.length) items.push({kind: 'assistant', key: `live-${this.live.attemptId}`, seq, time: Date.now(), blocks, live: true});
      for (const [i, b] of order) {
        if (b.type !== 'tool-call') continue;
        items.push({kind: 'tool', key: `live-${this.live.attemptId}-${i}`, seq, time: Date.now(), callId: '', name: b.name ?? '工具', args: b.text, status: 'running'});
      }
    }
    for (const [requestId, p] of this.pending) {
      if (seenRpc.has(requestId)) {
        this.pending.delete(requestId);
        continue;
      }
      items.push({kind: 'user', key: `p${requestId}`, seq: Number.MAX_SAFE_INTEGER, time: p.time, text: p.text, attachments: 0, pending: true});
    }
    this.cache = items;
    return items;
  }

  private add(event: WireEvent): void {
    if (!event || typeof event.seq !== 'number') return;
    this.events.set(event.seq, event);
    this.sortedCache = undefined;
    this.firstSeq = Math.min(this.firstSeq, event.seq);
    this.lastSeq = Math.max(this.lastSeq, event.seq);
  }

  private sortedCache: WireEvent[] | undefined;
  private sorted(): WireEvent[] {
    this.sortedCache ??= [...this.events.values()].sort((a, b) => a.seq - b.seq);
    return this.sortedCache;
  }

  private applyStream(frame: any): void {
    if (!frame) return;
    if (frame.type === 'start') {
      this.live = {attemptId: frame.attemptId, startedAfterSeq: frame.startedAfterSeq ?? this.lastSeq, blocks: new Map()};
      return;
    }
    if (!this.live || frame.attemptId !== this.live.attemptId) return;
    if (frame.type === 'chunk') this.applyChunk(frame.chunk);
    else if (frame.type === 'end') {
      if (frame.outcome?.kind === 'committed') streamedKeys.add(`a${frame.outcome.seq}`);
      if (frame.outcome?.kind === 'committed' && !this.events.has(frame.outcome.seq)) this.live.committedSeq = frame.outcome.seq;
      else this.live = undefined;
    }
  }

  private applyChunk(chunk: any): void {
    const live = this.live;
    if (!live || !chunk) return;
    const index = typeof chunk.index === 'number' ? chunk.index : 0;
    if (chunk.type === 'block-start') {
      live.blocks.set(index, {type: chunk.blockType ?? 'text', text: '', name: chunk.name});
      return;
    }
    if (chunk.type === 'block-end') {
      const block = chunk.block ?? {};
      const prev = live.blocks.get(index);
      live.blocks.set(index, {
        type: block.type ?? prev?.type ?? 'text',
        text: block.text ?? block.arguments ?? prev?.text ?? '',
        name: block.name ?? prev?.name,
      });
      return;
    }
    if (typeof chunk.type === 'string' && chunk.type.endsWith('-delta')) {
      const prev: LiveBlock = live.blocks.get(index) ?? {type: chunk.type.replace(/-delta$/, '').replace('tool-call-args', 'tool-call'), text: ''};
      const piece = chunk.text ?? chunk.delta ?? chunk.argumentsDelta ?? '';
      prev.text += typeof piece === 'string' ? piece : '';
      if (chunk.name) prev.name = chunk.name;
      live.blocks.set(index, prev);
    }
  }

  /** Members of the compact stream carried by an opening baseline. */
  private applyCompact(member: any): void {
    if (!member || !this.live) return;
    if (member.type === 'chunk') return this.applyChunk(member.chunk);
    const index = member.index ?? 0;
    if (member.type === 'text-chunks' || member.type === 'reasoning-chunks') {
      const type = member.type === 'text-chunks' ? 'text' : 'reasoning';
      const prev = this.live.blocks.get(index) ?? {type, text: ''};
      prev.type = type;
      prev.text += (member.texts ?? []).join('');
      this.live.blocks.set(index, prev);
    } else if (member.type === 'tool-call-chunks') {
      const prev = this.live.blocks.get(index) ?? {type: 'tool-call', text: ''};
      prev.type = 'tool-call';
      prev.name = member.name ?? prev.name;
      prev.text += (member.args ?? []).join('');
      this.live.blocks.set(index, prev);
    }
  }
}

export function textOf(content: unknown): string {
  if (!Array.isArray(content)) return typeof content === 'string' ? content : '';
  return content
    .filter((c: any) => c?.type === 'text' && typeof c.text === 'string')
    .map((c: any) => c.text as string)
    .join('\n');
}

/** Short, human label for a tool call: the most telling argument. */
export function toolSummary(name: string, args: string): string {
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(args || '{}') as Record<string, unknown>;
  } catch {
    return '';
  }
  const pick = ['command', 'path', 'file_path', 'pattern', 'query', 'url', 'description', 'ref', 'text'];
  for (const key of pick) {
    const v = parsed[key];
    if (typeof v === 'string' && v.trim()) return v.trim().split('\n')[0]!.slice(0, 160);
  }
  if (Array.isArray(parsed.paths)) return (parsed.paths as unknown[]).join(', ').slice(0, 160);
  return '';
}
