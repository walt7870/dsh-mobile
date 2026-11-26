/**
 * Point-to-point links to phones: one WebRTC data channel per phone connection, set up with
 * signalling frames that travel over the relay (offer from the phone, answer and ICE candidates
 * back). Once the channel is open the phone sends its DSH calls over it; the relay link remains
 * for signalling and as the fallback. werift is a pure TypeScript WebRTC stack, so the plugin
 * stays one self-contained file on every platform.
 */
import {RTCIceCandidate, RTCPeerConnection, RTCSessionDescription, type RTCDataChannel} from 'werift';
import {
  DEFAULT_ICE_SERVERS,
  P2P_CHANNEL,
  Reassembler,
  fragment,
  type AppFrame,
  type DeviceFrame,
  type IceCandidateInit,
  type IceServer,
  type P2PDeviceSignal,
} from '@dsh-mobile/protocol';

export interface P2PHooks {
  /** Send a signalling frame to phone connection `c` through the relay. */
  signal(c: string, frame: P2PDeviceSignal): void;
  /** The channel is open: register a client that answers over `send`; returns its frame handler. */
  attach(key: string, user: string, send: (frame: DeviceFrame) => void): (frame: AppFrame) => void;
  /** The channel is gone: drop that client. */
  detach(key: string): void;
  log(message: string): void;
}

interface Link {
  pc: RTCPeerConnection;
  key: string;
  attached: boolean;
  pendingIce: IceCandidateInit[];
  remoteSet: boolean;
}

const MAX_LINKS = 16;
const CONNECT_TIMEOUT_MS = 20_000;

export class P2PLinks {
  private readonly links = new Map<string, Link>();

  constructor(private readonly hooks: P2PHooks) {}

  async offer(c: string, user: string, sdp: string, iceServers: IceServer[] | undefined): Promise<void> {
    this.close(c);
    if (this.links.size >= MAX_LINKS) {
      this.hooks.signal(c, {t: 'p2p.unavailable', reason: 'too many direct links'});
      return;
    }
    const pc = new RTCPeerConnection({iceServers: normalizeIce(iceServers?.length ? iceServers : DEFAULT_ICE_SERVERS)});
    const link: Link = {pc, key: `${c}#p2p`, attached: false, pendingIce: [], remoteSet: false};
    this.links.set(c, link);
    const timer = setTimeout(() => {
      if (!link.attached && this.links.get(c) === link) {
        this.hooks.log('[dsh-mobile] direct link did not open in time; staying on the relay');
        this.close(c);
      }
    }, CONNECT_TIMEOUT_MS);

    pc.onIceCandidate.subscribe(candidate => {
      if (!candidate || !candidate.candidate) return;
      const json = candidate.toJSON();
      this.hooks.signal(c, {t: 'p2p.ice', candidate: {candidate: json.candidate ?? '', sdpMid: json.sdpMid ?? null, sdpMLineIndex: json.sdpMLineIndex ?? null}});
    });
    pc.connectionStateChange.subscribe(state => {
      if (state === 'failed' || state === 'closed') {
        clearTimeout(timer);
        if (this.links.get(c) === link) this.close(c);
      }
    });
    pc.onDataChannel.subscribe(channel => {
      if (channel.label !== P2P_CHANNEL) return;
      const start = () => {
        if (link.attached) return;
        link.attached = true;
        clearTimeout(timer);
        const handle = this.hooks.attach(link.key, user, frame => sendOver(channel, frame));
        const joiner = new Reassembler();
        channel.onMessage.subscribe(data => {
          const text = joiner.push(typeof data === 'string' ? data : data.toString('utf8'));
          if (text === null) return;
          try {
            handle(JSON.parse(text) as AppFrame);
          } catch {
            // malformed frame from the phone: ignore it
          }
        });
      };
      if (channel.readyState === 'open') start();
      channel.stateChanged.subscribe(state => {
        if (state === 'open') start();
        if (state === 'closed' && this.links.get(c) === link) this.close(c);
      });
    });

    try {
      await pc.setRemoteDescription(new RTCSessionDescription(sdp, 'offer'));
      link.remoteSet = true;
      for (const cand of link.pendingIce.splice(0)) await this.addIce(pc, cand);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      this.hooks.signal(c, {t: 'p2p.answer', sdp: pc.localDescription?.sdp ?? answer.sdp});
    } catch (error) {
      clearTimeout(timer);
      this.hooks.log(`[dsh-mobile] direct link setup failed: ${error instanceof Error ? error.message : String(error)}`);
      this.hooks.signal(c, {t: 'p2p.unavailable', reason: 'setup failed'});
      this.close(c);
    }
  }

  async ice(c: string, candidate: IceCandidateInit): Promise<void> {
    const link = this.links.get(c);
    if (!link || !candidate?.candidate) return;
    if (!link.remoteSet) {
      link.pendingIce.push(candidate);
      return;
    }
    await this.addIce(link.pc, candidate);
  }

  close(c: string): void {
    const link = this.links.get(c);
    if (!link) return;
    this.links.delete(c);
    if (link.attached) this.hooks.detach(link.key);
    void link.pc.close().catch(() => undefined);
  }

  closeAll(): void {
    for (const c of [...this.links.keys()]) this.close(c);
  }

  private async addIce(pc: RTCPeerConnection, c: IceCandidateInit): Promise<void> {
    try {
      await pc.addIceCandidate(new RTCIceCandidate({candidate: c.candidate, sdpMid: c.sdpMid ?? undefined, sdpMLineIndex: c.sdpMLineIndex ?? undefined}));
    } catch {
      // a candidate the stack cannot use (e.g. mDNS .local from the browser) is simply skipped
    }
  }
}

function sendOver(channel: RTCDataChannel, frame: DeviceFrame): void {
  if (channel.readyState !== 'open') return;
  for (const part of fragment(JSON.stringify(frame))) channel.send(part);
}

/** werift takes one URL per entry and no TURN-less credentials. */
function normalizeIce(servers: IceServer[]): {urls: string; username?: string; credential?: string}[] {
  const out: {urls: string; username?: string; credential?: string}[] = [];
  for (const s of servers) {
    for (const url of Array.isArray(s.urls) ? s.urls : [s.urls]) {
      if (typeof url === 'string' && /^(stun|turn)s?:/.test(url)) out.push({urls: url, username: s.username, credential: s.credential});
    }
  }
  return out.slice(0, 6);
}
