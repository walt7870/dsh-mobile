import { type Server } from 'node:http';
import { type IceServer } from '@dsh-mobile/protocol';
import { Store } from './db.js';
import { type FeishuConfig } from './feishu.js';
import { Hub } from './hub.js';
import type { Mailer } from './mailer.js';
export interface RelayConfig {
    port: number;
    host: string;
    basePath: string;
    publicOrigin: string;
    dataDir: string;
    staticDir: string;
    allowRegister: boolean;
    cookieSecure: boolean;
    trustProxy: boolean;
    feishu: Omit<FeishuConfig, 'redirectUri'> | null;
    /** When set, registration requires an emailed verification code. */
    mailer: Mailer | null;
    /** STUN/TURN servers for the point-to-point link; the phone passes them on to the desktop. */
    iceServers?: IceServer[];
    log?: (message: string) => void;
}
export interface Relay {
    server: Server;
    store: Store;
    hub: Hub;
    close(): Promise<void>;
}
export declare function createRelay(config: RelayConfig): Relay;
//# sourceMappingURL=server.d.ts.map