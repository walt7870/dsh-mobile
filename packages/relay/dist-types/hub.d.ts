import WebSocket from 'ws';
import { type DeviceHostInfo, type DeviceInfo, type PublicUser } from '@dsh-mobile/protocol';
import type { DeviceRow, Store } from './db.js';
export declare class Hub {
    private readonly store;
    private readonly log;
    private readonly devices;
    private readonly apps;
    constructor(store: Store, log?: (message: string) => void);
    isOnline(deviceId: string): boolean;
    hostOf(deviceId: string): DeviceHostInfo | null;
    deviceInfo(row: DeviceRow): DeviceInfo;
    attachDevice(ws: WebSocket, row: DeviceRow): void;
    attachApp(ws: WebSocket, user: PublicUser, row: DeviceRow): void;
    /** A device was removed on the phone or unlinked from the desktop. */
    revokeDevice(deviceId: string): void;
    renameDevice(row: DeviceRow): void;
    stats(): {
        devices: number;
        apps: number;
    };
    private allow;
    private sendDevice;
    private sendApp;
}
//# sourceMappingURL=hub.d.ts.map