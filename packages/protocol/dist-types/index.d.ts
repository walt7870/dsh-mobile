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
export declare const PROTOCOL = "dsh-mobile.v1";
/** Frames an app connection sends (the relay forwards them to the device, adding `c`). */
export type AppFrame = {
    t: 'rpc';
    id: number;
    endpoint: string;
    payload: unknown;
} | {
    t: 'open';
    sid: number;
    endpoint: string;
    payload: unknown;
} | {
    t: 'up';
    sid: number;
    value: unknown;
} | {
    t: 'upend';
    sid: number;
} | {
    t: 'cancel';
    sid: number;
} | {
    t: 'ping';
} | P2PAppSignal;
/** Frames the device sends towards one app connection (the relay strips `c`). */
export type DeviceFrame = {
    t: 'rpc.result';
    id: number;
    result: RpcEnvelope;
} | {
    t: 'item';
    sid: number;
    value: unknown;
} | {
    t: 'end';
    sid: number;
} | {
    t: 'error';
    sid: number;
    error: RemoteFailure;
} | P2PDeviceSignal;
/** Frames the relay itself sends to an app connection. */
export type RelayToAppFrame = DeviceFrame | {
    t: 'hello';
    device: DeviceInfo | null;
    user: PublicUser;
} | {
    t: 'device';
    device: DeviceInfo | null;
} | {
    t: 'pong';
};
/** Frames between relay and device that are not forwarded app traffic. */
export type RelayToDeviceFrame = (AppFrame & {
    c: string;
}) | {
    t: 'client.open';
    c: string;
    user: PublicUser;
} | {
    t: 'client.close';
    c: string;
} | {
    t: 'welcome';
    deviceId: string;
    deviceName: string;
};
export type DeviceToRelayFrame = (DeviceFrame & {
    c: string;
}) | {
    t: 'device.info';
    info: DeviceHostInfo;
};
export type RpcEnvelope = {
    ok: true;
    value: unknown;
} | {
    ok: false;
    error: RemoteFailure;
};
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
}
export interface DeviceInfo {
    id: string;
    name: string;
    online: boolean;
    lastSeen: number | null;
    host?: DeviceHostInfo | null;
}
/** DSH namespaces the phone may call. Everything else is refused on the desktop. */
export declare const ALLOWED_NAMESPACES: readonly ["session", "workspace", "skills", "fileReferences", "userApproval", "userQuestions", "remoteAccess"];
/** Endpoints outside the namespace rule: DSH's forwarded interaction stream and its answers. */
export declare const ALLOWED_ENDPOINTS: readonly ["$events", "$events/result"];
export declare function endpointAllowed(endpoint: string, extra?: readonly string[]): boolean;
export declare const MAX_FRAME_BYTES: number;
/** WebSocket close codes used by the relay. */
export declare const CLOSE: {
    readonly unauthorized: 4401;
    readonly replaced: 4409;
    readonly revoked: 4403;
};
/** Event types the phone renders or needs for state; everything else is dropped. */
export declare const PHONE_EVENT_TYPES: ReadonlySet<string>;
export declare const MAX_TOOL_RESULT_CHARS = 8000;
/** Endpoints whose results/items carry session events. */
export declare const SESSION_EVENT_ENDPOINTS: ReadonlySet<string>;
type Json = any;
/** One item of `session/follow` (snapshot, event, or assistant-stream frame). Null = drop it. */
export declare function slimFollowItem(item: Json): Json | null;
/** The value of `session/events` / `session/page`. */
export declare function slimEventsPage(value: Json): Json;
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
export type P2PAppSignal = {
    t: 'p2p.offer';
    sdp: string;
    iceServers: IceServer[];
} | {
    t: 'p2p.ice';
    candidate: IceCandidateInit;
} | {
    t: 'p2p.close';
};
export type P2PDeviceSignal = {
    t: 'p2p.answer';
    sdp: string;
} | {
    t: 'p2p.ice';
    candidate: IceCandidateInit;
} | {
    t: 'p2p.unavailable';
    reason: string;
};
/** Public STUN servers that answer from mainland China (checked 2026-11-26), then global ones. */
export declare const DEFAULT_ICE_SERVERS: IceServer[];
export declare const P2P_CHANNEL = "dsh-mobile";
/** Characters per data-channel message; longer frames are split. */
export declare const FRAGMENT_CHARS = 32000;
/** Split one serialized frame into data-channel messages. */
export declare function fragment(text: string): string[];
/** Joins `frag` pieces back into frames; whole frames pass through. */
export declare class Reassembler {
    private readonly pending;
    push(message: string): string | null;
}
/**
 * Stream handled by the plugin itself, not DSH: the phone opens it, sends 16 kHz mono 16-bit PCM
 * as base64 `up` values, and ends the uplink when the speaker is done. The plugin answers with
 * `AsrEvent` items and ends the stream after `final`.
 */
export declare const ASR_ENDPOINT = "mobile/asr";
export declare const ASR_SAMPLE_RATE = 16000;
/** Longest utterance one stream accepts, in seconds. */
export declare const ASR_MAX_SECONDS = 120;
export interface AsrUp {
    /** base64 of little-endian Int16 samples at ASR_SAMPLE_RATE. */
    pcm: string;
}
export type AsrEvent = 
/** First use on this computer: the model is being downloaded (bytes). */
{
    type: 'model';
    received: number;
    total: number;
} | {
    type: 'ready';
}
/** Everything recognized so far; earlier pauses are joined with a comma. */
 | {
    type: 'partial';
    text: string;
}
/** The speaker paused after saying something (about 1.2 s of silence). */
 | {
    type: 'pause';
    text: string;
} | {
    type: 'final';
    text: string;
};
export {};
//# sourceMappingURL=index.d.ts.map