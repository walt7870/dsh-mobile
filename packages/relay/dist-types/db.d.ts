import { DatabaseSync } from 'node:sqlite';
export interface UserRow {
    id: string;
    username: string;
    password_hash: string | null;
    display_name: string;
    avatar_url: string | null;
    feishu_open_id: string | null;
    feishu_union_id: string | null;
    email: string | null;
    created_at: number;
}
export interface DeviceRow {
    id: string;
    user_id: string;
    name: string;
    token_hash: string;
    created_at: number;
    last_seen: number | null;
    host_json: string | null;
    revoked_at: number | null;
}
export declare class Store {
    readonly db: DatabaseSync;
    constructor(path: string);
    userByEmail(email: string): UserRow | undefined;
    emailCode(email: string): {
        code_hash: string;
        expires_at: number;
        attempts: number;
        sent_at: number;
        day_start: number;
        day_count: number;
    } | undefined;
    putEmailCode(email: string, codeHash: string, now: number, expires: number, dayStart: number, dayCount: number): void;
    bumpEmailAttempt(email: string): void;
    /** A used code is spent; the row stays for the daily send count. */
    spendEmailCode(email: string): void;
    userById(id: string): UserRow | undefined;
    userByUsername(username: string): UserRow | undefined;
    userByFeishu(openId: string): UserRow | undefined;
    insertUser(row: UserRow): void;
    linkFeishu(userId: string, openId: string, unionId: string | null, avatar: string | null): void;
    unlinkFeishu(userId: string): void;
    setPassword(userId: string, hash: string): void;
    setDisplayName(userId: string, name: string): void;
    insertLogin(tokenHash: string, userId: string, now: number, expires: number, userAgent: string | null): void;
    loginUser(tokenHash: string, now: number): UserRow | undefined;
    deleteLogin(tokenHash: string): void;
    deleteOtherLogins(userId: string, keepHash: string): void;
    devices(userId: string): DeviceRow[];
    device(id: string): DeviceRow | undefined;
    deviceByToken(tokenHash: string): DeviceRow | undefined;
    insertDevice(row: Omit<DeviceRow, 'revoked_at' | 'last_seen'>): void;
    renameDevice(id: string, name: string): void;
    touchDevice(id: string, now: number, hostJson?: string): void;
    revokeDevice(id: string, now: number): void;
    insertPairCode(code: string, userId: string, expires: number): void;
    /** Consume a pair code: single use. */
    takePairCode(code: string, now: number): string | undefined;
    insertOauthState(state: string, now: number, linkUserId: string | null): void;
    takeOauthState(state: string, now: number, ttlMs: number): {
        link_user_id: string | null;
    } | undefined;
    sweep(now: number): void;
}
//# sourceMappingURL=db.d.ts.map