import { type AppFrame, type DeviceFrame, type IceCandidateInit, type IceServer, type P2PDeviceSignal } from '@dsh-mobile/protocol';
export interface P2PHooks {
    /** Send a signalling frame to phone connection `c` through the relay. */
    signal(c: string, frame: P2PDeviceSignal): void;
    /** The channel is open: register a client that answers over `send`; returns its frame handler. */
    attach(key: string, user: string, send: (frame: DeviceFrame) => void): (frame: AppFrame) => void;
    /** The channel is gone: drop that client. */
    detach(key: string): void;
    log(message: string): void;
}
export declare class P2PLinks {
    private readonly hooks;
    private readonly links;
    constructor(hooks: P2PHooks);
    offer(c: string, user: string, sdp: string, iceServers: IceServer[] | undefined): Promise<void>;
    ice(c: string, candidate: IceCandidateInit): Promise<void>;
    close(c: string): void;
    closeAll(): void;
    private addIce;
}
//# sourceMappingURL=p2p.d.ts.map