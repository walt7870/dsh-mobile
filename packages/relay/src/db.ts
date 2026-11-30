/** SQLite storage (node:sqlite, no native add-on): accounts, login sessions, devices, pair codes. */
import {mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
import {DatabaseSync} from 'node:sqlite';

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

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT,
  display_name TEXT NOT NULL,
  avatar_url TEXT,
  feishu_open_id TEXT UNIQUE,
  feishu_union_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS login_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  user_agent TEXT
);
CREATE INDEX IF NOT EXISTS login_sessions_user ON login_sessions(user_id);
CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  last_seen INTEGER,
  host_json TEXT,
  revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS devices_user ON devices(user_id);
CREATE TABLE IF NOT EXISTS pair_codes (
  code TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS email_codes (
  email TEXT PRIMARY KEY COLLATE NOCASE,
  code_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  sent_at INTEGER NOT NULL,
  day_start INTEGER NOT NULL,
  day_count INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS oauth_states (
  state TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  link_user_id TEXT
);
`;

export class Store {
  readonly db: DatabaseSync;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), {recursive: true});
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;');
    this.db.exec(SCHEMA);
    // v2: verified email on accounts.
    const columns = this.db.prepare('PRAGMA table_info(users)').all() as {name: string}[];
    if (!columns.some(c => c.name === 'email')) this.db.exec('ALTER TABLE users ADD COLUMN email TEXT');
    this.db.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_email ON users(email COLLATE NOCASE) WHERE email IS NOT NULL');
  }

  userByEmail(email: string): UserRow | undefined {
    return this.db.prepare('SELECT * FROM users WHERE email = ? COLLATE NOCASE').get(email) as UserRow | undefined;
  }

  emailCode(email: string): {code_hash: string; expires_at: number; attempts: number; sent_at: number; day_start: number; day_count: number} | undefined {
    return this.db.prepare('SELECT * FROM email_codes WHERE email = ?').get(email) as any;
  }

  putEmailCode(email: string, codeHash: string, now: number, expires: number, dayStart: number, dayCount: number): void {
    this.db
      .prepare(
        'INSERT INTO email_codes (email, code_hash, expires_at, attempts, sent_at, day_start, day_count) VALUES (?, ?, ?, 0, ?, ?, ?) ' +
          'ON CONFLICT(email) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0, sent_at = excluded.sent_at, day_start = excluded.day_start, day_count = excluded.day_count'
      )
      .run(email, codeHash, expires, now, dayStart, dayCount);
  }

  bumpEmailAttempt(email: string): void {
    this.db.prepare('UPDATE email_codes SET attempts = attempts + 1 WHERE email = ?').run(email);
  }

  /** A used code is spent; the row stays for the daily send count. */
  spendEmailCode(email: string): void {
    this.db.prepare("UPDATE email_codes SET code_hash = '', expires_at = 0 WHERE email = ?").run(email);
  }

  userById(id: string): UserRow | undefined {
    return this.db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined;
  }

  userByUsername(username: string): UserRow | undefined {
    return this.db.prepare('SELECT * FROM users WHERE username = ?').get(username) as UserRow | undefined;
  }

  userByFeishu(openId: string): UserRow | undefined {
    return this.db.prepare('SELECT * FROM users WHERE feishu_open_id = ?').get(openId) as UserRow | undefined;
  }

  insertUser(row: UserRow): void {
    this.db
      .prepare(
        'INSERT INTO users (id, username, password_hash, display_name, avatar_url, feishu_open_id, feishu_union_id, email, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(row.id, row.username, row.password_hash, row.display_name, row.avatar_url, row.feishu_open_id, row.feishu_union_id, row.email, row.created_at);
  }

  linkFeishu(userId: string, openId: string, unionId: string | null, avatar: string | null): void {
    this.db
      .prepare('UPDATE users SET feishu_open_id = ?, feishu_union_id = ?, avatar_url = COALESCE(avatar_url, ?) WHERE id = ?')
      .run(openId, unionId, avatar, userId);
  }

  unlinkFeishu(userId: string): void {
    this.db.prepare('UPDATE users SET feishu_open_id = NULL, feishu_union_id = NULL WHERE id = ?').run(userId);
  }

  setPassword(userId: string, hash: string): void {
    this.db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, userId);
  }

  setDisplayName(userId: string, name: string): void {
    this.db.prepare('UPDATE users SET display_name = ? WHERE id = ?').run(name, userId);
  }

  insertLogin(tokenHash: string, userId: string, now: number, expires: number, userAgent: string | null): void {
    this.db
      .prepare('INSERT INTO login_sessions (token_hash, user_id, created_at, expires_at, user_agent) VALUES (?, ?, ?, ?, ?)')
      .run(tokenHash, userId, now, expires, userAgent);
  }

  loginUser(tokenHash: string, now: number): UserRow | undefined {
    return this.db
      .prepare('SELECT u.* FROM login_sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?')
      .get(tokenHash, now) as UserRow | undefined;
  }

  deleteLogin(tokenHash: string): void {
    this.db.prepare('DELETE FROM login_sessions WHERE token_hash = ?').run(tokenHash);
  }

  deleteLogins(userId: string): void {
    this.db.prepare('DELETE FROM login_sessions WHERE user_id = ?').run(userId);
  }

  deleteOtherLogins(userId: string, keepHash: string): void {
    this.db.prepare('DELETE FROM login_sessions WHERE user_id = ? AND token_hash != ?').run(userId, keepHash);
  }

  devices(userId: string): DeviceRow[] {
    return this.db
      .prepare('SELECT * FROM devices WHERE user_id = ? AND revoked_at IS NULL ORDER BY created_at')
      .all(userId) as unknown as DeviceRow[];
  }

  device(id: string): DeviceRow | undefined {
    return this.db.prepare('SELECT * FROM devices WHERE id = ? AND revoked_at IS NULL').get(id) as DeviceRow | undefined;
  }

  deviceByToken(tokenHash: string): DeviceRow | undefined {
    return this.db.prepare('SELECT * FROM devices WHERE token_hash = ? AND revoked_at IS NULL').get(tokenHash) as DeviceRow | undefined;
  }

  insertDevice(row: Omit<DeviceRow, 'revoked_at' | 'last_seen'>): void {
    this.db
      .prepare('INSERT INTO devices (id, user_id, name, token_hash, created_at, host_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(row.id, row.user_id, row.name, row.token_hash, row.created_at, row.host_json);
  }

  renameDevice(id: string, name: string): void {
    this.db.prepare('UPDATE devices SET name = ? WHERE id = ?').run(name, id);
  }

  touchDevice(id: string, now: number, hostJson?: string): void {
    if (hostJson === undefined) this.db.prepare('UPDATE devices SET last_seen = ? WHERE id = ?').run(now, id);
    else this.db.prepare('UPDATE devices SET last_seen = ?, host_json = ? WHERE id = ?').run(now, hostJson, id);
  }

  revokeDevice(id: string, now: number): void {
    this.db.prepare('UPDATE devices SET revoked_at = ? WHERE id = ?').run(now, id);
  }

  insertPairCode(code: string, userId: string, expires: number): void {
    this.db.prepare('DELETE FROM pair_codes WHERE user_id = ?').run(userId);
    this.db.prepare('INSERT INTO pair_codes (code, user_id, expires_at) VALUES (?, ?, ?)').run(code, userId, expires);
  }

  /** Consume a pair code: single use. */
  takePairCode(code: string, now: number): string | undefined {
    const row = this.db.prepare('SELECT user_id, expires_at FROM pair_codes WHERE code = ?').get(code) as
      | {user_id: string; expires_at: number}
      | undefined;
    if (!row) return undefined;
    this.db.prepare('DELETE FROM pair_codes WHERE code = ?').run(code);
    return row.expires_at > now ? row.user_id : undefined;
  }

  insertOauthState(state: string, now: number, linkUserId: string | null): void {
    this.db.prepare('INSERT INTO oauth_states (state, created_at, link_user_id) VALUES (?, ?, ?)').run(state, now, linkUserId);
  }

  takeOauthState(state: string, now: number, ttlMs: number): {link_user_id: string | null} | undefined {
    const row = this.db.prepare('SELECT created_at, link_user_id FROM oauth_states WHERE state = ?').get(state) as
      | {created_at: number; link_user_id: string | null}
      | undefined;
    if (!row) return undefined;
    this.db.prepare('DELETE FROM oauth_states WHERE state = ?').run(state);
    return now - row.created_at <= ttlMs ? {link_user_id: row.link_user_id} : undefined;
  }

  sweep(now: number): void {
    this.db.prepare('DELETE FROM login_sessions WHERE expires_at <= ?').run(now);
    this.db.prepare('DELETE FROM pair_codes WHERE expires_at <= ?').run(now);
    this.db.prepare('DELETE FROM oauth_states WHERE created_at <= ?').run(now - 15 * 60_000);
    this.db.prepare('DELETE FROM email_codes WHERE day_start <= ?').run(now - 2 * 24 * 3600_000);
  }
}
