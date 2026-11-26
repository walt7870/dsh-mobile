export declare const DEFAULT_RELAY_URL = "https://www.niuwancheng.cn/dsh/";
export interface BridgeStore {
    relayUrl: string;
    deviceId: string;
    deviceName: string;
    token: string;
    /** Turned off with `/mobile off`; kept so `/mobile on` reconnects without pairing again. */
    enabled: boolean;
    allowNamespaces?: string[];
}
export declare function storePath(): string;
export declare function loadStore(path?: string): BridgeStore | undefined;
export declare function saveStore(value: BridgeStore, path?: string): void;
export declare function clearStore(path?: string): void;
//# sourceMappingURL=store.d.ts.map