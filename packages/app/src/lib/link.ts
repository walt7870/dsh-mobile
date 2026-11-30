/**
 * The phone's link to one desktop: a WebSocket to the relay carrying DSH Remote calls.
 *
 * `rpc(endpoint, args)` resolves with the method's value or rejects with a {@link RemoteError}.
 * `stream(endpoint, args, onItem)` returns a handle; when the socket or the desktop drops, every
 * open stream receives `onEnd(error)` and the owner reopens it after `status` turns `online`.
 */
import {DEFAULT_ICE_SERVERS, P2P_CHANNEL, Reassembler, fragment, type AppFrame, type DeviceInfo, type IceCandidateInit, type IceServer, type PublicUser, type RelayToAppFrame, type RemoteFailure} from '@dsh-mobile/protocol';
import {Handshake, SecureChannel, fromBase64, keyPair, phoneCode, prologue, safetyCode, toBase64, type KeyPair} from '@dsh-mobile/protocol/e2e';
import {BASE, api} from './api';

export type Transport = 'relay' | 'p2p';

const P2P_KEY = 'dshm:p2p';
/** Same window the computer gives a new direct link before it gives up on it. */
const P2P_SETUP_MS = 20_000;
/** Direct is preferred: after a failed attempt try again soon, and keep trying at least once a minute. */
const P2P_RETRY_MS = [3_000, 10_000, 30_000, 60_000];
/** A direct link that was working and dropped (e.g. Wi-Fi ⇄ mobile data) is re-tried almost at once. */
const P2P_REOPEN_MS = 1_000;
/** How long a direct link may stay 'disconnected' before calls move back to the relay. */
const P2P_LOST_MS = 4_000;

/** Point-to-point is on unless the user turned it off (account page) or the browser lacks WebRTC. */
export function p2pPreferred(): boolean {
  try {
    return typeof RTCPeerConnection !== 'undefined' && localStorage.getItem(P2P_KEY) !== '0';
  } catch {
    return false;
  }
}

export function setP2PPreferred(on: boolean): void {
  localStorage.setItem(P2P_KEY, on ? '1' : '0');
}

let iceServers: Promise<IceServer[]> | undefined;
let iceAt = 0;
function getIceServers(): Promise<IceServer[]> {
  // TURN credentials in the answer expire after 12 hours.
  if (!iceServers || Date.now() - iceAt > 6 * 3600_000) {
    iceAt = Date.now();
    iceServers = api
      .ice()
      .then(c => (c.iceServers.length ? c.iceServers : DEFAULT_ICE_SERVERS))
      .catch(() => {
        iceAt = 0;
        return DEFAULT_ICE_SERVERS;
      });
  }
  return iceServers;
}

/** Where the direct channel stands, for the connection indicator. */
export type P2PPhase = 'off' | 'unsupported' | 'trying' | 'open' | 'failed' | 'idle';

/** What the connection details sheet shows: the route of the direct channel and a round trip. */
export interface PathDetails {
  /** lan: both ends on the same network; internet: through NAT hole punching; turn: through a TURN server. */
  route?: 'lan' | 'internet' | 'turn';
  /** Direct: phone ⇄ computer. Relay: phone ⇄ server only. */
  rttMs?: number;
}

export type LinkStatus =
  | 'connecting'
  | 'online'
  | 'desktop-offline'
  | 'offline'
  | 'unauthorized'
  | 'removed'
  /** The computer's key differs from the remembered one, or encryption it had is suddenly missing. */
  | 'key-changed'
  /** The computer only accepts phones it knows, and this is not one of them. */
  | 'not-trusted';

export class RemoteError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message);
  }
}

export interface StreamHandle {
  close(): void;
  send(value: unknown): void;
  /** No more uplink values (the stream itself stays open for the answer). */
  end(): void;
}

interface OpenStream {
  onItem: (value: unknown) => void;
  onEnd: (error?: RemoteError) => void;
  via: Transport;
}

type Listener = () => void;

/** How long the handshake with the computer may take before the connection starts over. */
const HANDSHAKE_MS = 10_000;
const KEY = 'dshm:key';
const PIN = 'dshm:pin:';

let phoneKeys: KeyPair | undefined;
/** This browser's own long-lived key. */
function myKeys(): KeyPair {
  if (phoneKeys) return phoneKeys;
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(KEY);
  } catch {
    // private mode: a key for this page load
  }
  phoneKeys = saved && /^[A-Za-z0-9+/]{43}=$/.test(saved) ? keyPair(fromBase64(saved)) : keyPair();
  if (!saved) {
    try {
      localStorage.setItem(KEY, toBase64(phoneKeys.secret));
    } catch {
      // as above
    }
  }
  return phoneKeys;
}

function pinned(deviceId: string): string | null {
  try {
    return localStorage.getItem(PIN + deviceId);
  } catch {
    return null;
  }
}

function pin(deviceId: string, key: string | null): void {
  try {
    if (key) localStorage.setItem(PIN + deviceId, key);
    else localStorage.removeItem(PIN + deviceId);
  } catch {
    // private mode: not remembered
  }
}

/** What the computer lists this phone as. */
function phoneName(): string {
  const ua = navigator.userAgent;
  const kind = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : '浏览器';
  return /DSHMobileApp/.test(ua) ? `${kind} App` : `${kind} 浏览器`;
}

export class DeviceLink {
  status: LinkStatus = 'connecting';
  /** Which path new calls take; bumps `transportVersion` when it changes so owners reopen streams. */
  transport: Transport = 'relay';
  transportVersion = 0;
  private pc: RTCPeerConnection | undefined;
  private dc: RTCDataChannel | undefined;
  private p2pTimer: number | undefined;
  private p2pFailures = 0;
  private p2pTrying = false;
  /** When the next automatic attempt is due after a failed one. */
  p2pRetryAt: number | undefined;
  /** Why the last attempt failed: the network, or the computer declined it. */
  p2pFailedBy: 'network' | 'desktop' = 'network';
  /** The data channel runs through a TURN server: still encrypted, but not direct. */
  viaTurn = false;
  private pongWaiters: (() => void)[] = [];
  /** End-to-end encryption over the relay: the handshake under way, or the session. */
  private handshake: Handshake | undefined;
  private channel: SecureChannel | undefined;
  /** This connection is encrypted (or must be): nothing goes out, and nothing counts, in the clear. */
  private encrypted = false;
  private handshakeTimer: number | undefined;
  private computerKey: Uint8Array | undefined;
  private readonly joiner = new Reassembler();
  device: DeviceInfo | null = null;
  user: PublicUser | null = null;
  private ws: WebSocket | undefined;
  private nextId = 1;
  private readonly calls = new Map<number, {resolve: (v: unknown) => void; reject: (e: RemoteError) => void}>();
  private readonly streams = new Map<number, OpenStream>();
  private readonly listeners = new Set<Listener>();
  private retry = 0;
  private timer: number | undefined;
  private ping: number | undefined;
  private closed = false;

  constructor(readonly deviceId: string) {
    this.connect();
    document.addEventListener('visibilitychange', this.onVisible);
    window.addEventListener('online', this.onVisible);
    (navigator as any).connection?.addEventListener?.('change', this.onNetworkChange);
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  get p2pPhase(): P2PPhase {
    if (typeof RTCPeerConnection === 'undefined') return 'unsupported';
    if (!p2pPreferred()) return 'off';
    if (this.transport === 'p2p') return 'open';
    if (this.status !== 'online') return 'idle';
    if (this.p2pTrying) return 'trying';
    return this.p2pRetryAt ? 'failed' : 'idle';
  }

  /** Encrypted end to end, and the code both ends show for the computer's key. */
  get safety(): string | null {
    return this.computerKey && this.channel ? safetyCode(this.computerKey) : null;
  }

  /** While `key-changed`: the code of the key the computer presents now, if it presented one. */
  get newSafety(): string | null {
    return this.status === 'key-changed' && this.computerKey ? safetyCode(this.computerKey) : null;
  }

  /** What the computer's `/mobile allow` takes for this phone. */
  get myCode(): string {
    return phoneCode(myKeys().public);
  }

  /** The user checked the code (or knows why encryption is gone): start over with what is there now. */
  trustAgain(): void {
    pin(this.deviceId, this.computerKey ? toBase64(this.computerKey) : null);
    this.ws?.close(4000);
  }

  /** Try the direct channel again now instead of waiting for the next automatic attempt. */
  retryP2P(): void {
    if (this.transport === 'p2p' || this.p2pTrying) return;
    clearTimeout(this.p2pTimer);
    this.p2pRetryAt = undefined;
    this.p2pFailures = 0;
    this.startP2P();
    this.notify();
  }

  /** Route and round trip of the current path, read when the details are shown. */
  async pathDetails(): Promise<PathDetails> {
    if (this.transport === 'p2p' && this.pc) {
      try {
        const stats = await this.pc.getStats();
        let pair: any;
        stats.forEach((v: any) => {
          if (v.type === 'transport' && v.selectedCandidatePairId) pair = stats.get(v.selectedCandidatePairId);
        });
        if (!pair) stats.forEach((v: any) => v.type === 'candidate-pair' && v.state === 'succeeded' && (v.nominated || !pair) && (pair = v));
        if (!pair) return {};
        const mine = stats.get(pair.localCandidateId);
        const local = mine?.candidateType;
        const remote = stats.get(pair.remoteCandidateId)?.candidateType;
        // a TURN allocation seen through another NAT shows as prflx; its relay protocol gives it away
        const route = local === 'relay' || remote === 'relay' || mine?.relayProtocol || /^turns?:/.test(mine?.url ?? '') ? 'turn' : local === 'host' && remote === 'host' ? 'lan' : 'internet';
        return {route, rttMs: typeof pair.currentRoundTripTime === 'number' ? Math.round(pair.currentRoundTripTime * 1000) : undefined};
      } catch {
        return {};
      }
    }
    const ws = this.ws;
    if (this.status !== 'online' || ws?.readyState !== WebSocket.OPEN) return {};
    const start = performance.now();
    const ok = await new Promise<boolean>(resolve => {
      const timer = window.setTimeout(() => resolve(false), 5000);
      this.pongWaiters.push(() => {
        clearTimeout(timer);
        resolve(true);
      });
      ws.send('{"t":"ping"}');
    });
    return ok ? {rttMs: Math.round(performance.now() - start)} : {};
  }

  private notify(): void {
    for (const l of this.listeners) l();
  }

  dispose(): void {
    this.closed = true;
    clearTimeout(this.timer);
    clearInterval(this.ping);
    document.removeEventListener('visibilitychange', this.onVisible);
    window.removeEventListener('online', this.onVisible);
    (navigator as any).connection?.removeEventListener?.('change', this.onNetworkChange);
    this.stopP2P(false);
    this.ws?.close(1000);
    this.failAll(new RemoteError('link/closed', '连接已关闭'));
  }

  /** Reconnect now (e.g. after the user taps retry). */
  reconnect(): void {
    if (this.closed) return;
    clearTimeout(this.timer);
    this.retry = 0;
    if (!this.ws || this.ws.readyState === WebSocket.CLOSED) this.connect();
  }

  rpc<T>(endpoint: string, args: Record<string, unknown>, timeoutMs = 30_000): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (this.status !== 'online' || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
        reject(new RemoteError('link/offline', this.status === 'desktop-offline' ? '电脑不在线' : '尚未连接'));
        return;
      }
      const id = this.nextId++;
      const timer = window.setTimeout(() => {
        this.calls.delete(id);
        reject(new RemoteError('link/timeout', '电脑没有响应，请稍后重试'));
      }, timeoutMs);
      this.calls.set(id, {
        resolve: v => {
          clearTimeout(timer);
          resolve(v as T);
        },
        reject: e => {
          clearTimeout(timer);
          reject(e);
        },
      });
      this.sendFrame({t: 'rpc', id, endpoint, payload: {args}}, this.transport);
    });
  }

  /** Send over the data channel when that is the current path, else over the relay socket. */
  private sendFrame(frame: AppFrame, via: Transport): void {
    if (via === 'p2p' && this.dc?.readyState === 'open') {
      for (const part of fragment(JSON.stringify(frame))) this.dc.send(part);
      return;
    }
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    if (!this.encrypted) this.ws.send(JSON.stringify(frame));
    else if (this.channel) this.ws.send(JSON.stringify({t: 'e2e', d: this.channel.seal(frame)}));
  }

  stream(endpoint: string, args: Record<string, unknown>, onItem: (value: unknown) => void, onEnd: (error?: RemoteError) => void): StreamHandle {
    const sid = this.nextId++;
    const ws = this.ws;
    if (this.status !== 'online' || !ws || ws.readyState !== WebSocket.OPEN) {
      queueMicrotask(() => onEnd(new RemoteError('link/offline', '尚未连接')));
      return {close() {}, send() {}, end() {}};
    }
    const via: Transport = this.transport === 'p2p' && this.dc?.readyState === 'open' ? 'p2p' : 'relay';
    this.streams.set(sid, {onItem, onEnd, via});
    this.sendFrame({t: 'open', sid, endpoint, payload: {args}}, via);
    return {
      close: () => {
        if (this.streams.delete(sid)) this.sendFrame({t: 'cancel', sid}, via);
      },
      send: value => this.sendFrame({t: 'up', sid, value}, via),
      end: () => this.sendFrame({t: 'upend', sid}, via),
    };
  }

  private readonly onVisible = () => {
    if (document.visibilityState !== 'visible') return;
    if (this.status === 'offline' || this.status === 'connecting') this.reconnect();
    else this.preferDirect();
  };

  private netType: string | undefined = (navigator as any).connection?.type;

  /**
   * The phone switched networks (Wi-Fi ⇄ mobile data): a direct link that rode the old network is
   * dead, and one may now be possible where it was not. Bandwidth estimate updates fire the same
   * event, so only a change of network type counts.
   */
  private readonly onNetworkChange = () => {
    const type: string | undefined = (navigator as any).connection?.type;
    if (type === this.netType) return;
    this.netType = type;
    if (this.transport === 'p2p') this.stopP2P(true); // reopens on the new network in about a second
    else this.preferDirect();
  };

  /** On the relay while a direct link might work: try now instead of waiting out the backoff. */
  private preferDirect(): void {
    if (this.status === 'online' && this.transport === 'relay' && !this.p2pTrying && p2pPreferred()) this.retryP2P();
  }

  private setStatus(status: LinkStatus): void {
    this.status = status;
    for (const l of this.listeners) l();
  }

  private connect(): void {
    const url = new URL(`${BASE}/api/client`, location.href);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.searchParams.set('device', this.deviceId);
    this.setStatus('connecting');
    const ws = new WebSocket(url, 'dsh-mobile.v1');
    this.ws = ws;
    let opened = false;
    ws.onopen = () => {
      opened = true;
      this.retry = 0;
      clearInterval(this.ping);
      this.ping = window.setInterval(() => ws.readyState === WebSocket.OPEN && ws.send('{"t":"ping"}'), 25_000);
    };
    ws.onmessage = event => {
      let frame: RelayToAppFrame;
      try {
        frame = JSON.parse(String(event.data)) as RelayToAppFrame;
      } catch {
        return;
      }
      this.fromRelay(frame);
    };
    ws.onclose = event => {
      clearInterval(this.ping);
      if (this.ws !== ws) return;
      this.stopP2P(false);
      this.endSecure();
      this.failAll(new RemoteError('link/offline', '连接已断开'));
      if (this.closed) return;
      if (event.code === 4401 || (!opened && event.code === 1006 && this.retry > 2 && navigator.onLine)) {
        // The upgrade was refused: check whether the login is still valid before retrying forever.
        void fetch(`${BASE}/api/me`, {credentials: 'same-origin'})
          .then(r => r.json())
          .then((body: {user: unknown}) => {
            if (!body.user) this.setStatus('unauthorized');
            else this.schedule();
          })
          .catch(() => this.schedule());
        return;
      }
      if (event.code === 4403) {
        this.setStatus('removed');
        return;
      }
      this.schedule();
    };
  }

  private schedule(): void {
    this.setStatus('offline');
    const delay = Math.min(15_000, 500 * 2 ** this.retry) * (0.6 + Math.random() * 0.4);
    this.retry += 1;
    this.timer = window.setTimeout(() => this.connect(), document.visibilityState === 'hidden' ? Math.max(delay, 10_000) : delay);
  }

  // ---------- end-to-end encryption ----------

  /** The relay speaks for itself only about who is there; everything else must come sealed. */
  private fromRelay(frame: RelayToAppFrame): void {
    switch (frame.t) {
      case 'hello':
      case 'device':
      case 'pong':
        return this.receive(frame);
      case 'e2e.hs':
        if (frame.n === 2) this.finishHandshake(frame.d);
        return;
      case 'e2e': {
        if (!this.channel) return;
        let inner: RelayToAppFrame;
        try {
          inner = this.channel.open(frame.d) as RelayToAppFrame;
        } catch {
          this.ws?.close(4000); // out of step or tampered with: start over
          return;
        }
        if (inner.t === 'e2e.ready') return this.goOnline();
        if (inner.t === 'e2e.denied') {
          clearTimeout(this.handshakeTimer);
          this.setStatus('not-trusted');
          return;
        }
        if (inner.t === 'hello' || inner.t === 'device' || inner.t === 'pong') return;
        return this.receive(inner);
      }
      case 'e2e.reset':
        if (this.encrypted && this.status !== 'key-changed') this.startSecure();
        return;
      default:
        if (!this.encrypted) this.receive(frame);
    }
  }

  /** The computer is there: shake hands if its plugin can, and insist on it if it once did. */
  private meetComputer(): void {
    if (this.device?.host?.e2e) return this.startSecure();
    this.endSecure();
    if (pinned(this.deviceId)) {
      this.encrypted = true; // an older plugin, or a server hiding encryption: let the user decide
      this.setStatus('key-changed');
      return;
    }
    this.goOnline();
  }

  private startSecure(): void {
    const ws = this.ws;
    if (ws?.readyState !== WebSocket.OPEN) return;
    this.stopP2P(false);
    this.endSecure();
    this.encrypted = true;
    this.failAll(new RemoteError('link/transport', '正在重新连接'));
    const handshake = new Handshake(true, myKeys(), prologue(this.deviceId));
    this.handshake = handshake;
    this.setStatus('connecting');
    this.handshakeTimer = window.setTimeout(() => this.ws === ws && ws.close(4000), HANDSHAKE_MS);
    ws.send(JSON.stringify({t: 'e2e.hs', n: 1, d: toBase64(handshake.write1())}));
  }

  private finishHandshake(message: string): void {
    const handshake = this.handshake;
    if (!handshake) return;
    this.handshake = undefined;
    try {
      handshake.read2(fromBase64(message));
    } catch {
      this.ws?.close(4000);
      return;
    }
    this.computerKey = handshake.remoteStatic;
    const key = toBase64(handshake.remoteStatic);
    const known = pinned(this.deviceId);
    if (known && known !== key) {
      clearTimeout(this.handshakeTimer);
      this.setStatus('key-changed');
      return;
    }
    pin(this.deviceId, key);
    const last = handshake.write3(new TextEncoder().encode(JSON.stringify({name: phoneName()})));
    this.channel = new SecureChannel(handshake, 'phone');
    this.ws?.send(JSON.stringify({t: 'e2e.hs', n: 3, d: toBase64(last)}));
  }

  private endSecure(): void {
    clearTimeout(this.handshakeTimer);
    this.handshake = undefined;
    this.channel = undefined;
    this.computerKey = undefined;
    this.encrypted = false;
  }

  private goOnline(): void {
    clearTimeout(this.handshakeTimer);
    this.setStatus('online');
    this.startP2P();
  }

  private receive(frame: RelayToAppFrame): void {
    switch (frame.t) {
      case 'hello':
        this.user = frame.user;
        this.device = frame.device;
        if (frame.device?.online) this.meetComputer();
        else this.setStatus('desktop-offline');
        return;
      case 'device': {
        const hadE2E = Boolean(this.device?.host?.e2e);
        const wasThere = Boolean(this.device?.online);
        this.device = frame.device;
        if (!frame.device?.online) {
          this.stopP2P(false);
          this.endSecure();
          this.failAll(new RemoteError('link/desktop-offline', '电脑已离线'));
          this.setStatus('desktop-offline');
        } else if (!wasThere || hadE2E !== Boolean(frame.device.host?.e2e)) this.meetComputer();
        else this.notify(); // renamed
        return;
      }
      case 'p2p.answer':
        void this.pc?.setRemoteDescription({type: 'answer', sdp: frame.sdp}).catch(() => this.stopP2P(true));
        return;
      case 'p2p.ice':
        if (frame.candidate?.candidate) void this.pc?.addIceCandidate(frame.candidate).catch(() => undefined);
        return;
      case 'p2p.unavailable':
        this.stopP2P(true, 'desktop');
        return;
      case 'rpc.result': {
        const call = this.calls.get(frame.id);
        if (!call) return;
        this.calls.delete(frame.id);
        if (frame.result.ok) call.resolve(frame.result.value);
        else call.reject(toError(frame.result.error));
        return;
      }
      case 'item':
        this.streams.get(frame.sid)?.onItem(frame.value);
        return;
      case 'end': {
        const s = this.streams.get(frame.sid);
        this.streams.delete(frame.sid);
        s?.onEnd();
        return;
      }
      case 'error': {
        const s = this.streams.get(frame.sid);
        this.streams.delete(frame.sid);
        s?.onEnd(toError(frame.error));
        return;
      }
      case 'pong': {
        const waiters = this.pongWaiters;
        this.pongWaiters = [];
        for (const w of waiters) w();
        return;
      }
    }
  }

  // ---------- point-to-point ----------

  /** Try a direct data channel to the desktop; the relay keeps working meanwhile. */
  startP2P(): void {
    if (this.closed || this.pc || !p2pPreferred() || this.status !== 'online') return;
    clearTimeout(this.p2pTimer);
    void getIceServers().then(servers => {
      if (this.closed || this.pc || this.status !== 'online') return;
      let pc: RTCPeerConnection;
      try {
        pc = new RTCPeerConnection({iceServers: servers as RTCIceServer[]});
      } catch {
        return;
      }
      this.pc = pc;
      this.p2pTrying = true;
      this.notify();
      const dc = pc.createDataChannel(P2P_CHANNEL, {ordered: true});
      this.dc = dc;
      const setup = window.setTimeout(() => {
        if (this.pc === pc && this.transport !== 'p2p') this.stopP2P(true);
      }, P2P_SETUP_MS);
      pc.onicecandidate = e => {
        if (e.candidate && this.pc === pc) this.sendFrame({t: 'p2p.ice', candidate: e.candidate.toJSON() as IceCandidateInit}, 'relay');
      };
      // 'failed' can take ~30 s to arrive after the network goes away; 'disconnected' shows within a
      // few seconds. Give it a moment to recover on its own, then fall back and reconnect.
      let lost: number | undefined;
      pc.onconnectionstatechange = () => {
        if (this.pc !== pc) return;
        const state = pc.connectionState;
        if (state === 'failed' || state === 'closed') this.stopP2P(true);
        else if (state === 'disconnected') lost ??= window.setTimeout(() => this.pc === pc && pc.connectionState !== 'connected' && this.stopP2P(true), P2P_LOST_MS);
        else if (state === 'connected') lost = (clearTimeout(lost), undefined);
      };
      dc.onopen = () => {
        clearTimeout(setup);
        if (this.pc !== pc) return;
        this.p2pFailures = 0;
        this.p2pTrying = false;
        this.p2pRetryAt = undefined;
        this.viaTurn = false;
        this.setTransport('p2p');
        void this.pathDetails().then(d => {
          if (this.pc !== pc || d.route !== 'turn') return;
          this.viaTurn = true;
          this.notify();
        });
      };
      // The computer's WebRTC stack never finishes a channel close, so 'closing' is as good as closed.
      dc.onclose = dc.onclosing = () => {
        if (this.pc === pc) this.stopP2P(true);
      };
      dc.onmessage = e => {
        const text = this.joiner.push(typeof e.data === 'string' ? e.data : '');
        if (text === null) return;
        try {
          this.receive(JSON.parse(text) as RelayToAppFrame);
        } catch {
          // ignore a malformed frame
        }
      };
      void pc
        .createOffer()
        .then(offer => pc.setLocalDescription(offer))
        .then(() => {
          if (this.pc === pc && pc.localDescription) this.sendFrame({t: 'p2p.offer', sdp: pc.localDescription.sdp, iceServers: servers.filter(v => !v.credential)}, 'relay');
        })
        .catch(() => this.stopP2P(true));
    });
  }

  /** Close the direct channel; streams that ran over it end so their owners reopen them on the relay. */
  stopP2P(retry: boolean, by: 'network' | 'desktop' = 'network'): void {
    const pc = this.pc;
    this.pc = undefined;
    const dc = this.dc;
    this.dc = undefined;
    if (pc) {
      try {
        dc?.close();
        pc.close();
      } catch {
        // already closed
      }
      this.sendFrame({t: 'p2p.close'}, 'relay');
    }
    const wasOpen = this.transport === 'p2p';
    if (this.transport === 'p2p') {
      const moved = [...this.streams.entries()].filter(([, s]) => s.via === 'p2p');
      for (const [sid, s] of moved) {
        this.streams.delete(sid);
        s.onEnd(new RemoteError('link/transport', '连接方式已切换'));
      }
      this.setTransport('relay');
    }
    clearTimeout(this.p2pTimer);
    const wasTrying = this.p2pTrying;
    this.p2pTrying = false;
    this.p2pRetryAt = undefined;
    if (retry && !this.closed) {
      if (wasOpen) this.p2pFailures = 0;
      const delay = wasOpen ? P2P_REOPEN_MS : P2P_RETRY_MS[Math.min(this.p2pFailures, P2P_RETRY_MS.length - 1)]!;
      if (!wasOpen) this.p2pFailures += 1;
      this.p2pRetryAt = Date.now() + delay;
      this.p2pFailedBy = by;
      this.p2pTimer = window.setTimeout(() => {
        this.p2pRetryAt = undefined;
        this.startP2P();
      }, delay);
    }
    if (wasTrying || retry) this.notify();
  }

  private setTransport(t: Transport): void {
    if (this.transport === t) return;
    this.transport = t;
    this.transportVersion += 1;
    for (const l of this.listeners) l();
  }

  private failAll(error: RemoteError): void {
    for (const call of this.calls.values()) call.reject(error);
    this.calls.clear();
    const streams = [...this.streams.values()];
    this.streams.clear();
    for (const s of streams) s.onEnd(error);
  }
}

function toError(failure: RemoteFailure): RemoteError {
  return new RemoteError(failure.code, friendly(failure));
}

/** User-facing text for DSH failures; raw codes stay out of the interface. */
function friendly(failure: RemoteFailure): string {
  const code = failure.code;
  if (code === 'relay/device-offline' || code === 'link/desktop-offline') return '电脑不在线';
  if (code === 'bridge/endpoint-forbidden') return '手机端不支持这个操作';
  if (code === 'session/writer-held') return '这个会话正被其他程序占用';
  if (code === 'session/not-found') return '会话不存在或已删除';
  if (code === 'remote-access/denied') return '没有权限执行这个操作';
  if (code.startsWith('gateway/')) return '电脑上的 DSH 暂时无法处理这个请求，请稍后重试';
  return failure.message && /[一-龥]/.test(failure.message) ? failure.message : '操作失败，请稍后重试';
}
