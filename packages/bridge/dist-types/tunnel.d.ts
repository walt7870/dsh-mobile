import type { DshContext } from './dsh.js';
export declare const BRIDGE_VERSION = "0.2.0";
export interface TunnelOptions {
    relayUrl: string;
    token: string;
    log: (message: string) => void;
    onState?: (state: TunnelState) => void;
    /** Extra namespaces the owner allowed (store.json `allowNamespaces`). */
    allowNamespaces?: readonly string[];
}
export type TunnelState = {
    kind: 'connecting';
    attempt: number;
} | {
    kind: 'online';
    deviceName: string;
    clients: number;
} | {
    kind: 'offline';
    reason: string;
    retryInMs?: number;
} | {
    kind: 'revoked';
} | {
    kind: 'stopped';
};
export declare class Tunnel {
    private readonly ctx;
    private readonly options;
    private socket;
    private readonly clients;
    private stopped;
    private attempt;
    private retryTimer;
    private heartbeat;
    private state;
    private deviceName;
    private readonly p2p;
    private readonly users;
    constructor(ctx: DshContext, options: TunnelOptions);
    get current(): TunnelState;
    start(): void;
    stop(): Promise<void>;
    private setState;
    private connect;
    private send;
    private gateway;
    private connection;
    private newPeer;
    private receive;
    /** One DSH call or stream control from a client, over the relay or its data channel. */
    private handle;
    private rpc;
    private open;
    private dropClient;
    private dropAllClients;
}
//# sourceMappingURL=tunnel.d.ts.map