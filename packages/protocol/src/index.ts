/**
 * dsh-mobile wire protocol (`dsh-mobile.v1`).
 *
 * Three parties:
 *   app  (phone, browser)  ⇄  relay (server, holds accounts)  ⇄  bridge (DSH plugin on the desktop)
 *
 * The bridge tunnels DSH's own Remote protocol: a unary call is `{endpoint, payload}` answered with
 * DSH's `{ok, value}` / `{ok:false, error}` envelope, and a stream is opened on an endpoint and
 * yields items until `end` or `error`, exactly what DSH's `/api` route and `/api/remote.mux` carry
 * for the desktop window. The phone therefore reads and drives the very same sessions.
 *
 * The relay never interprets DSH payloads. It authenticates both ends, routes frames between one
 * device and the app connections of the same account, and tags each app connection with `c` when
 * talking to the device.
 */

export const PROTOCOL = 'dsh-mobile.v1';

/** Frames an app connection sends (the relay forwards them to the device, adding `c`). */
export type AppFrame =
  | {t: 'rpc'; id: number; endpoint: string; payload: unknown}
  | {t: 'open'; sid: number; endpoint: string; payload: unknown}
  | {t: 'up'; sid: number; value: unknown}
  | {t: 'upend'; sid: number}
  | {t: 'cancel'; sid: number}
  | {t: 'ping'}
  | P2PAppSignal
  | E2EFrame;

/** Frames the device sends towards one app connection (the relay strips `c`). */
export type DeviceFrame =
  | {t: 'rpc.result'; id: number; result: RpcEnvelope}
  | {t: 'item'; sid: number; value: unknown}
  | {t: 'end'; sid: number}
  | {t: 'error'; sid: number; error: RemoteFailure}
  | P2PDeviceSignal
  | E2EFrame
  | E2EDeviceFrame;

/** Handshake messages and sealed frames (see e2e.ts); opaque to the relay. */
export type E2EFrame = {t: 'e2e.hs'; n: 1 | 2 | 3; d: string} | {t: 'e2e'; d: string};
/** `ready` and `denied` only count inside a sealed frame; `reset`: no session here, shake hands again. */
export type E2EDeviceFrame = {t: 'e2e.ready'} | {t: 'e2e.denied'} | {t: 'e2e.reset'};

/** Frames the relay itself sends to an app connection. */
export type RelayToAppFrame =
  | DeviceFrame
  | {t: 'hello'; device: DeviceInfo | null; user: PublicUser}
  | {t: 'device'; device: DeviceInfo | null}
  | {t: 'pong'};

/** Frames between relay and device that are not forwarded app traffic. */
export type RelayToDeviceFrame =
  | (AppFrame & {c: string})
  | {t: 'client.open'; c: string; user: PublicUser}
  | {t: 'client.close'; c: string}
  | {t: 'welcome'; deviceId: string; deviceName: string};

export type DeviceToRelayFrame = (DeviceFrame & {c: string}) | {t: 'device.info'; info: DeviceHostInfo};

export type RpcEnvelope = {ok: true; value: unknown} | {ok: false; error: RemoteFailure};

export interface RemoteFailure {
  code: string;
  message: string;
  [key: string]: unknown;
}

export interface PublicUser {
  id: string;
  username: string;
  displayName: string;
  avatarUrl?: string | null;
  feishu: boolean;
  email?: string | null;
}

export interface DeviceHostInfo {
  hostname: string;
  platform: string;
  dshVersion?: string;
  bridgeVersion: string;
  /** 1: the plugin speaks end-to-end encryption. */
  e2e?: number;
}

export interface DeviceInfo {
  id: string;
  name: string;
  online: boolean;
  lastSeen: number | null;
  host?: DeviceHostInfo | null;
}

/** DSH namespaces the phone may call. Everything else is refused on the desktop. */
export const ALLOWED_NAMESPACES = [
  'session',
  'workspace',
  'skills',
  'fileReferences',
  'userApproval',
  'userQuestions',
  'remoteAccess',
] as const;

/** Endpoints outside the namespace rule: DSH's forwarded interaction stream and its answers. */
export const ALLOWED_ENDPOINTS = ['$events', '$events/result'] as const;

export function endpointAllowed(endpoint: string, extra: readonly string[] = []): boolean {
  if ((ALLOWED_ENDPOINTS as readonly string[]).includes(endpoint)) return true;
  const [namespace, method, rest] = endpoint.split('/');
  if (!namespace || !method || rest !== undefined) return false;
  return (ALLOWED_NAMESPACES as readonly string[]).includes(namespace) || extra.includes(namespace);
}

export const MAX_FRAME_BYTES = 8 * 1024 * 1024;
/** On the sockets: a sealed frame is base64 of the above. */
export const MAX_SOCKET_BYTES = 12 * 1024 * 1024;

/** WebSocket close codes used by the relay. */
export const CLOSE = {
  unauthorized: 4401,
  replaced: 4409,
  revoked: 4403,
} as const;

// ---------------------------------------------------------------------------------------------
// Slimming. Session history and live frames carry much the phone never shows: the compact stream
// duplicated inside every assistant message, tool definitions in request headers, model context,
// job bookkeeping. Dropping it before the network shrinks a typical page several times. Applied
// by the bridge (saves the desktop's upload) and again by the relay (covers older bridges).
// ---------------------------------------------------------------------------------------------

/** Event types the phone renders or needs for state; everything else is dropped. */
export const PHONE_EVENT_TYPES: ReadonlySet<string> = new Set([
  'user/message',
  'assistant/message',
  'tool/result',
  'command/run',
  'command/done',
  'turn/start',
  'turn/end',
  'session/title',
]);

export const MAX_TOOL_RESULT_CHARS = 8000;

/** Endpoints whose results/items carry session events. */
export const SESSION_EVENT_ENDPOINTS: ReadonlySet<string> = new Set(['session/follow', 'session/events', 'session/page']);

type Json = any;

function slimEvent(event: Json): Json | null {
  if (!event || typeof event !== 'object' || typeof event.type !== 'string') return event;
  if (!PHONE_EVENT_TYPES.has(event.type)) return null;
  const data = event.data;
  if (!data || typeof data !== 'object') return event;
  if (event.type === 'assistant/message') {
    const {stream: _stream, usage: _usage, ...rest} = data;
    const message = rest.message;
    if (message && typeof message === 'object') {
      const source = message.source && typeof message.source === 'object' ? {kind: message.source.kind, model: message.source.model} : message.source;
      rest.message = {...message, source};
    }
    return {...event, data: rest};
  }
  if (event.type === 'tool/result' && data.message && Array.isArray(data.message.content)) {
    const content = data.message.content.map((c: Json) => {
      if (c?.type === 'text' && typeof c.text === 'string' && c.text.length > MAX_TOOL_RESULT_CHARS) {
        return {type: 'text', text: `${c.text.slice(0, MAX_TOOL_RESULT_CHARS)}\n…（共 ${c.text.length} 字，手机端只显示前 ${MAX_TOOL_RESULT_CHARS} 字）`};
      }
      if (c?.type === 'image') return {type: 'text', text: '［图片］'};
      return c;
    });
    return {...event, data: {...data, message: {...data.message, content}}};
  }
  if (event.type === 'user/message' && Array.isArray(data.content)) {
    const content = data.content.map((c: Json) => (c?.type === 'image' && typeof c.data === 'string' ? {type: 'image', name: c.name, mediaType: c.mediaType} : c));
    return {...event, data: {...data, content}};
  }
  return event;
}

function slimRecords(records: Json): Json {
  if (!Array.isArray(records)) return records;
  const out = [];
  for (const r of records) {
    if (r?.type === 'event') {
      const e = slimEvent(r.event);
      if (e) out.push(e === r.event ? r : {...r, event: e});
    } else out.push(r);
  }
  return out;
}

/** One item of `session/follow` (snapshot, event, or assistant-stream frame). Null = drop it. */
export function slimFollowItem(item: Json): Json | null {
  if (!item || typeof item !== 'object') return item;
  if (item.type === 'snapshot') {
    const {projections: _p, ...rest} = item;
    return {...rest, records: slimRecords(item.records)};
  }
  if (item.type === 'event') {
    const e = slimEvent(item.event);
    return e ? (e === item.event ? item : {...item, event: e}) : null;
  }
  if (item.type === 'assistant-stream') {
    const chunk = item.frame?.chunk;
    // usage / finish chunks carry provider replay state; the phone only needs text and tool calls.
    if (item.frame?.type === 'chunk' && chunk && (chunk.type === 'usage' || chunk.type === 'finish')) return {...item, frame: {...item.frame, chunk: {type: chunk.type}}};
  }
  return item;
}

/** The value of `session/events` / `session/page`. */
export function slimEventsPage(value: Json): Json {
  if (!value || typeof value !== 'object' || !Array.isArray(value.records)) return value;
  return {...value, records: slimRecords(value.records)};
}

// ---------------------------------------------------------------------------------------------
// Point-to-point (WebRTC data channel). The relay only carries these small signalling frames;
// once the channel opens, the phone sends its DSH calls over it straight to the desktop and the
// relay connection stays as the fallback. Frames on the channel are the same AppFrame /
// DeviceFrame JSON, split into `frag` pieces when long.
// ---------------------------------------------------------------------------------------------

export interface IceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export interface IceCandidateInit {
  candidate: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
}

export type P2PAppSignal =
  | {t: 'p2p.offer'; sdp: string; iceServers: IceServer[]}
  | {t: 'p2p.ice'; candidate: IceCandidateInit}
  | {t: 'p2p.close'};

export type P2PDeviceSignal = {t: 'p2p.answer'; sdp: string} | {t: 'p2p.ice'; candidate: IceCandidateInit} | {t: 'p2p.unavailable'; reason: string};

/** Public STUN servers that answer from mainland China (checked 2026-11-26), then global ones. */
export const DEFAULT_ICE_SERVERS: IceServer[] = [
  {urls: ['stun:stun.miwifi.com:3478', 'stun:stun.chat.bilibili.com:3478', 'stun:stun.hitv.com:3478']},
  {urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302']},
];

export const P2P_CHANNEL = 'dsh-mobile';
/** Characters per data-channel message; longer frames are split. */
export const FRAGMENT_CHARS = 32_000;

let nextFragment = 1;
/** Split one serialized frame into data-channel messages. */
export function fragment(text: string): string[] {
  if (text.length <= FRAGMENT_CHARS) return [text];
  const id = nextFragment++;
  const n = Math.ceil(text.length / FRAGMENT_CHARS);
  const out: string[] = [];
  for (let i = 0; i < n; i++) out.push(JSON.stringify({t: 'frag', id, i, n, d: text.slice(i * FRAGMENT_CHARS, (i + 1) * FRAGMENT_CHARS)}));
  return out;
}

/** Joins `frag` pieces back into frames; whole frames pass through. */
export class Reassembler {
  private readonly pending = new Map<number, {parts: string[]; got: number}>();
  push(message: string): string | null {
    if (!message.startsWith('{"t":"frag"')) return message;
    const f = JSON.parse(message) as {id: number; i: number; n: number; d: string};
    let entry = this.pending.get(f.id);
    if (!entry) {
      if (this.pending.size > 64) this.pending.clear();
      entry = {parts: new Array<string>(f.n), got: 0};
      this.pending.set(f.id, entry);
    }
    if (entry.parts[f.i] === undefined) {
      entry.parts[f.i] = f.d;
      entry.got += 1;
    }
    if (entry.got < f.n) return null;
    this.pending.delete(f.id);
    return entry.parts.join('');
  }
}

// ---------- voice input (speech recognition on the desktop) ----------

/**
 * Stream handled by the plugin itself, not DSH: the phone opens it, sends 16 kHz mono 16-bit PCM
 * as base64 `up` values, and ends the uplink when the speaker is done. The plugin answers with
 * `AsrEvent` items and ends the stream after `final`.
 */
export const ASR_ENDPOINT = 'mobile/asr';
export const ASR_SAMPLE_RATE = 16_000;
/** Longest utterance one stream accepts, in seconds. */
export const ASR_MAX_SECONDS = 120;

export interface AsrUp {
  /** base64 of little-endian Int16 samples at ASR_SAMPLE_RATE. */
  pcm: string;
}

export type AsrEvent =
  /** First use on this computer: the model is being downloaded (bytes). */
  | {type: 'model'; received: number; total: number}
  | {type: 'ready'}
  /** Everything recognized so far; earlier pauses are joined with a comma. */
  | {type: 'partial'; text: string}
  /** The speaker paused after saying something (about 1.2 s of silence). */
  | {type: 'pause'; text: string}
  | {type: 'final'; text: string};
