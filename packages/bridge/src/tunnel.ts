/**
 * The tunnel: one outbound WebSocket from this desktop DSH to the relay, carrying the phone's DSH
 * Remote calls into this Host's own API Gateway.
 *
 * Every phone connection gets its own owner Peer (DSH's `connection.createPeer`), so each phone
 * behaves exactly like another desktop window: it lists the same workspaces and sessions, follows
 * the same live event streams, and may answer approvals and questions through `$events`. Calls are
 * dispatched with the Gateway's in-process `dispatchRpc` / `openWireStream`, the same functions the
 * Host's `/api` route and `/api/remote.mux` socket use.
 */
import {hostname, platform} from 'node:os';
import WebSocket from 'ws';
import {
  ASR_ENDPOINT,
  CLOSE,
  MAX_FRAME_BYTES,
  PROTOCOL,
  endpointAllowed,
  SESSION_EVENT_ENDPOINTS,
  slimEventsPage,
  slimFollowItem,
  type AppFrame,
  type DeviceFrame,
  type DeviceToRelayFrame,
  type RelayToDeviceFrame,
  type RemoteFailure,
  type RpcEnvelope,
} from '@dsh-mobile/protocol';
import type {ApiGateway, ConnectionService, DshContext, Peer} from './dsh.js';
import {P2PLinks} from './p2p.js';
import {Asr, AsrError} from './asr.js';

export const BRIDGE_VERSION = '0.3.0';

export interface TunnelOptions {
  relayUrl: string;
  token: string;
  log: (message: string) => void;
  onState?: (state: TunnelState) => void;
  /** Extra namespaces the owner allowed (store.json `allowNamespaces`). */
  allowNamespaces?: readonly string[];
}

export type TunnelState =
  | {kind: 'connecting'; attempt: number}
  | {kind: 'online'; deviceName: string; clients: number}
  | {kind: 'offline'; reason: string; retryInMs?: number}
  | {kind: 'revoked'}
  | {kind: 'stopped'};

interface ClientState {
  peer: Peer;
  streams: Map<number, ActiveStream>;
  calls: Map<number, AbortController>;
  /** Where this client's answers go: the relay socket, or its own data channel. */
  send: (frame: DeviceFrame) => void;
}

interface ActiveStream {
  control: AbortController;
  uplink: UplinkQueue;
}

/** Bounded single-consumer queue handed to the Gateway as a stream's uplink. */
class UplinkQueue implements AsyncIterable<unknown> {
  private readonly items: unknown[] = [];
  private ended = false;
  private wake: (() => void) | undefined;
  push(value: unknown): void {
    if (this.ended) return;
    this.items.push(value);
    this.wake?.();
  }
  end(): void {
    this.ended = true;
    this.wake?.();
  }
  async *[Symbol.asyncIterator](): AsyncIterator<unknown> {
    try {
      for (;;) {
        if (this.items.length > 0) {
          yield this.items.shift();
          continue;
        }
        if (this.ended) return;
        await new Promise<void>(resolve => (this.wake = resolve));
        this.wake = undefined;
      }
    } finally {
      this.ended = true;
      this.items.length = 0;
    }
  }
}

export class Tunnel {
  private socket: WebSocket | undefined;
  private readonly clients = new Map<string, ClientState>();
  private stopped = false;
  private attempt = 0;
  private retryTimer: NodeJS.Timeout | undefined;
  private heartbeat: NodeJS.Timeout | undefined;
  private state: TunnelState = {kind: 'stopped'};
  private deviceName = '';
  private readonly p2p = new P2PLinks({
    signal: (c, frame) => this.send({...frame, c} as DeviceToRelayFrame),
    attach: (key, user, send) => {
      this.clients.set(key, {peer: this.newPeer(), streams: new Map(), calls: new Map(), send});
      this.options.log(`[dsh-mobile] direct (P2P) link open for ${user}`);
      return frame => void this.handle(key, frame).catch(error => this.options.log(`[dsh-mobile] p2p frame failed: ${String(error)}`));
    },
    detach: key => void this.dropClient(key),
    log: message => this.options.log(message),
  });
  private readonly users = new Map<string, string>();
  readonly asr = new Asr({relayUrl: () => this.options.relayUrl, log: message => this.options.log(message)});

  constructor(
    private readonly ctx: DshContext,
    private readonly options: TunnelOptions
  ) {}

  get current(): TunnelState {
    return this.state;
  }

  start(): void {
    this.stopped = false;
    this.connect();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.retryTimer);
    clearInterval(this.heartbeat);
    this.socket?.close(1000, 'bridge stopped');
    this.socket = undefined;
    await this.dropAllClients();
    await this.asr.dispose();
    this.setState({kind: 'stopped'});
  }

  private setState(state: TunnelState): void {
    this.state = state;
    this.options.onState?.(state);
  }

  private connect(): void {
    if (this.stopped) return;
    this.attempt += 1;
    this.setState({kind: 'connecting', attempt: this.attempt});
    const url = new URL('api/device', ensureSlash(this.options.relayUrl));
    url.protocol = url.protocol === 'http:' ? 'ws:' : url.protocol === 'https:' ? 'wss:' : url.protocol;
    const socket = new WebSocket(url, PROTOCOL, {
      headers: {authorization: `Bearer ${this.options.token}`},
      maxPayload: MAX_FRAME_BYTES,
      handshakeTimeout: 15_000,
      perMessageDeflate: {threshold: 1024, zlibDeflateOptions: {level: 4}},
    });
    this.socket = socket;
    let alive = true;
    socket.on('open', () => {
      this.attempt = 0;
      this.send({
        t: 'device.info',
        info: {hostname: hostname(), platform: platform(), dshVersion: dshVersion(), bridgeVersion: BRIDGE_VERSION},
      });
      clearInterval(this.heartbeat);
      this.heartbeat = setInterval(() => {
        if (!alive) {
          socket.terminate();
          return;
        }
        alive = false;
        socket.ping();
      }, 25_000);
    });
    socket.on('pong', () => (alive = true));
    socket.on('message', data => {
      alive = true;
      let frame: RelayToDeviceFrame;
      try {
        frame = JSON.parse(String(data)) as RelayToDeviceFrame;
      } catch {
        return;
      }
      void this.receive(frame).catch(error => this.options.log(`[dsh-mobile] frame failed: ${String(error)}`));
    });
    socket.on('unexpected-response', (_req, res) => {
      if (res.statusCode === 401 || res.statusCode === 403) {
        this.stopped = true;
        this.setState({kind: 'revoked'});
      }
    });
    socket.on('error', error => this.options.log(`[dsh-mobile] relay socket: ${error.message}`));
    socket.on('close', (code, reason) => {
      clearInterval(this.heartbeat);
      if (this.socket === socket) this.socket = undefined;
      void this.dropAllClients();
      if (code === CLOSE.revoked || code === CLOSE.unauthorized) {
        this.stopped = true;
        this.setState({kind: 'revoked'});
        return;
      }
      if (this.stopped) return;
      const retryInMs = Math.min(30_000, 1000 * 2 ** Math.min(this.attempt, 5)) * (0.5 + Math.random() / 2);
      this.setState({kind: 'offline', reason: reason.toString() || `code ${code}`, retryInMs});
      this.retryTimer = setTimeout(() => this.connect(), retryInMs);
    });
  }

  private send(frame: DeviceToRelayFrame): void {
    const socket = this.socket;
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify(frame));
  }

  private gateway(): ApiGateway {
    const gateway = this.ctx.get('typertGateway') as ApiGateway | undefined;
    if (!gateway) throw failure('bridge/gateway-unavailable', 'DSH API Gateway 未就绪');
    return gateway;
  }

  private connection(): ConnectionService {
    const connection = this.ctx.get('connection') as ConnectionService | undefined;
    if (!connection) throw failure('bridge/connection-unavailable', 'DSH Connection 服务未就绪');
    return connection;
  }

  private newPeer(): Peer {
    return this.connection().createPeer({principal: {kind: 'owner'}, interactions: 'answer'});
  }

  private async receive(frame: RelayToDeviceFrame): Promise<void> {
    switch (frame.t) {
      case 'welcome':
        this.deviceName = frame.deviceName;
        this.setState({kind: 'online', deviceName: frame.deviceName, clients: this.clients.size});
        return;
      case 'client.open': {
        const c = frame.c;
        this.clients.set(c, {peer: this.newPeer(), streams: new Map(), calls: new Map(), send: f => this.send({...f, c} as DeviceToRelayFrame)});
        this.users.set(c, frame.user.username);
        this.options.log(`[dsh-mobile] phone connected (${frame.user.username})`);
        this.setState({kind: 'online', deviceName: this.deviceName, clients: this.clients.size});
        return;
      }
      case 'client.close':
        this.p2p.close(frame.c);
        this.users.delete(frame.c);
        await this.dropClient(frame.c);
        this.setState({kind: 'online', deviceName: this.deviceName, clients: this.clients.size});
        return;
      case 'p2p.offer':
        return this.p2p.offer(frame.c, this.users.get(frame.c) ?? 'phone', frame.sdp, frame.iceServers);
      case 'p2p.ice':
        return this.p2p.ice(frame.c, frame.candidate);
      case 'p2p.close':
        this.p2p.close(frame.c);
        return;
      default:
        return this.handle(frame.c, frame);
    }
  }

  /** One DSH call or stream control from a client, over the relay or its data channel. */
  private async handle(key: string, frame: AppFrame): Promise<void> {
    const client = this.clients.get(key);
    if (!client) return;
    switch (frame.t) {
      case 'rpc':
        return this.rpc(client, frame.id, frame.endpoint, frame.payload);
      case 'open':
        if (frame.endpoint === ASR_ENDPOINT) return this.openAsr(client, frame.sid);
        return this.open(client, frame.sid, frame.endpoint, frame.payload);
      case 'up':
        client.streams.get(frame.sid)?.uplink.push(frame.value);
        return;
      case 'upend':
        client.streams.get(frame.sid)?.uplink.end();
        return;
      case 'cancel':
        client.streams.get(frame.sid)?.control.abort(new Error('cancelled by phone'));
        return;
      default:
        return;
    }
  }

  private async rpc(client: ClientState, id: number, endpoint: string, payload: unknown): Promise<void> {
    let result: RpcEnvelope;
    if (!endpointAllowed(endpoint, this.options.allowNamespaces)) {
      result = {ok: false, error: failure('bridge/endpoint-forbidden', `手机端不允许调用 ${endpoint}`)};
    } else {
      const abort = new AbortController();
      client.calls.set(id, abort);
      try {
        result = (await this.gateway().dispatchRpc(endpoint, payload, abort.signal, client.peer)) as RpcEnvelope;
        if (result.ok && SESSION_EVENT_ENDPOINTS.has(endpoint)) result = {ok: true, value: slimEventsPage(result.value)};
      } catch (error) {
        result = {ok: false, error: toFailure(error)};
      } finally {
        client.calls.delete(id);
      }
    }
    client.send({t: 'rpc.result', id, result});
  }

  private async open(client: ClientState, sid: number, endpoint: string, payload: unknown): Promise<void> {
    if (!endpointAllowed(endpoint, this.options.allowNamespaces)) {
      client.send({t: 'error', sid, error: failure('bridge/endpoint-forbidden', `手机端不允许订阅 ${endpoint}`)});
      return;
    }
    const control = new AbortController();
    const uplink = new UplinkQueue();
    client.streams.set(sid, {control, uplink});
    try {
      const source = await this.gateway().openWireStream(endpoint, payload, uplink, client.peer, control.signal, control, {
        maxBytes: MAX_FRAME_BYTES,
        frameOverheadBytes: 64,
      });
      const slim = SESSION_EVENT_ENDPOINTS.has(endpoint);
      for await (const value of source) {
        if (control.signal.aborted) break;
        const out = slim ? slimFollowItem(value) : value;
        if (out !== null) client.send({t: 'item', sid, value: out});
      }
      if (!control.signal.aborted) client.send({t: 'end', sid});
    } catch (error) {
      if (!control.signal.aborted || isRemoteFailure(control.signal.reason)) {
        client.send({t: 'error', sid, error: toFailure(error, this.gateway())});
      }
    } finally {
      uplink.end();
      client.streams.delete(sid);
    }
  }

  /** Voice input: audio in over the uplink, recognized text out as items (see `AsrEvent`). */
  private async openAsr(client: ClientState, sid: number): Promise<void> {
    const control = new AbortController();
    const uplink = new UplinkQueue();
    client.streams.set(sid, {control, uplink});
    control.signal.addEventListener('abort', () => uplink.end(), {once: true});
    const fail = (error: unknown) => {
      if (control.signal.aborted && !(error instanceof AsrError)) return;
      const e = error instanceof AsrError ? {code: error.code, message: error.message} : toFailure(error);
      client.send({t: 'error', sid, error: e});
    };
    let utterance: ReturnType<Asr['open']> | undefined;
    try {
      utterance = this.asr.open(
        value => client.send({t: 'item', sid, value}),
        error => {
          fail(error);
          control.abort(error);
          uplink.end();
        }
      );
      for await (const value of uplink) {
        if (control.signal.aborted) break;
        const pcm = (value as {pcm?: unknown} | null)?.pcm;
        if (typeof pcm === 'string') utterance.audio(pcm);
      }
      if (control.signal.aborted) return;
      const text = await utterance.finish();
      client.send({t: 'item', sid, value: {type: 'final', text}});
      client.send({t: 'end', sid});
    } catch (error) {
      if (!control.signal.aborted) fail(error);
    } finally {
      utterance?.drop();
      uplink.end();
      client.streams.delete(sid);
    }
  }

  private async dropClient(c: string): Promise<void> {
    const client = this.clients.get(c);
    if (!client) return;
    this.clients.delete(c);
    for (const stream of client.streams.values()) stream.control.abort(new Error('phone disconnected'));
    for (const call of client.calls.values()) call.abort(new Error('phone disconnected'));
    await Promise.resolve(client.peer.dispose()).catch(() => undefined);
  }

  private async dropAllClients(): Promise<void> {
    this.p2p.closeAll();
    this.users.clear();
    await Promise.all([...this.clients.keys()].map(c => this.dropClient(c)));
  }
}

function ensureSlash(url: string): string {
  return url.endsWith('/') ? url : `${url}/`;
}

function failure(code: string, message: string): RemoteFailure {
  return {code, message};
}

function isRemoteFailure(value: unknown): boolean {
  return typeof value === 'object' && value !== null && typeof (value as {code?: unknown}).code === 'string';
}

function toFailure(error: unknown, gateway?: ApiGateway): RemoteFailure {
  try {
    const mapped = gateway?.wireStream?.failure?.(error);
    if (mapped && typeof mapped.code === 'string') return mapped as RemoteFailure;
  } catch {
    // fall through to the generic mapping
  }
  if (isRemoteFailure(error)) {
    const e = error as {code: string; message?: string; details?: unknown};
    return {code: e.code, message: e.message ?? e.code, details: e.details};
  }
  return {code: 'bridge/internal', message: error instanceof Error ? error.message : String(error)};
}

function dshVersion(): string | undefined {
  return process.env.DSH_VERSION ?? process.env.npm_package_version;
}
