/**
 * The relay's HTTP surface: accounts (password and Feishu), devices and pairing, the two
 * WebSocket endpoints, and the static site and app.
 *
 *   {base}/            official site            (STATIC_DIR/site)
 *   {base}/app/        the phone app, SPA       (STATIC_DIR/app)
 *   {base}/api/...     JSON API
 *   {base}/api/client  WebSocket, phone   (login cookie, same Origin)
 *   {base}/api/device  WebSocket, desktop (device bearer token)
 *
 * State-changing JSON calls require the `x-dshm: 1` header: a cross-site page cannot send it
 * without a CORS preflight, which this server never grants.
 */
import {createReadStream, existsSync, readFileSync, statSync} from 'node:fs';
import {createServer, type IncomingMessage, type Server, type ServerResponse} from 'node:http';
import {extname, join, normalize, resolve} from 'node:path';
import type {Duplex} from 'node:stream';
import {WebSocketServer} from 'ws';
import {CLOSE, DEFAULT_ICE_SERVERS, MAX_SOCKET_BYTES, PROTOCOL, type DeviceHostInfo, type IceServer, type PublicUser} from '@dsh-mobile/protocol';
import {createHmac, randomInt} from 'node:crypto';
import {hashPassword, id, pairCode, sha256, token, verifyPassword} from './crypto.js';
import {Store, type UserRow} from './db.js';
import {authorizeUrl, exchangeCode, type FeishuConfig} from './feishu.js';
import {Hub} from './hub.js';
import type {Mailer} from './mailer.js';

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
  /** coturn with `use-auth-secret`: signed-in phones get credentials that expire. */
  turn?: {urls: string[]; secret: string};
  log?: (message: string) => void;
}

/** Address baked into the built home page and install.sh; self-hosted servers replace it with their own. */
const OFFICIAL_URL = 'https://www.niuwancheng.cn/dsh';
const COOKIE = 'dshm_session';
const LOGIN_TTL_MS = 30 * 24 * 3600_000;
const PAIR_TTL_MS = 10 * 60_000;
const OAUTH_TTL_MS = 10 * 60_000;
const USERNAME = /^[A-Za-z0-9_.-]{3,32}$/;
const MAX_BODY = 64 * 1024;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/;
const CODE_TTL_MS = 10 * 60_000;
const CODE_COOLDOWN_MS = 60_000;
const CODE_DAILY_MAX = 10;
const CODE_ATTEMPTS = 5;

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.sh': 'text/plain; charset=utf-8',
  '.ps1': 'text/plain; charset=utf-8',
  '.tgz': 'application/gzip',
  '.apk': 'application/vnd.android.package-archive',
};

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

/** Fixed-window attempt limiter keyed by IP or account. */
class Limiter {
  private readonly hits = new Map<string, {count: number; reset: number}>();
  constructor(
    private readonly max: number,
    private readonly windowMs: number
  ) {}
  take(key: string): boolean {
    const now = Date.now();
    const entry = this.hits.get(key);
    if (!entry || entry.reset <= now) {
      this.hits.set(key, {count: 1, reset: now + this.windowMs});
      if (this.hits.size > 10_000) for (const [k, v] of this.hits) if (v.reset <= now) this.hits.delete(k);
      return true;
    }
    entry.count += 1;
    return entry.count <= this.max;
  }
}

export interface Relay {
  server: Server;
  store: Store;
  hub: Hub;
  close(): Promise<void>;
}

export function createRelay(config: RelayConfig): Relay {
  const log = config.log ?? (message => console.log(`[relay] ${message}`));
  const store = new Store(config.dataDir === ':memory:' ? ':memory:' : join(config.dataDir, 'relay.db'));
  const hub = new Hub(store, log);
  const base = config.basePath.replace(/\/+$/, '');
  const feishu: FeishuConfig | null = config.feishu
    ? {...config.feishu, redirectUri: `${config.publicOrigin}${base}/api/auth/feishu/callback`}
    : null;
  const loginLimiter = new Limiter(10, 10 * 60_000);
  const registerLimiter = new Limiter(10, 60 * 60_000);
  const claimLimiter = new Limiter(10, 10 * 60_000);
  const codeIpLimiter = new Limiter(20, 60 * 60_000);
  const mailer = config.mailer;
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_SOCKET_BYTES,
    handleProtocols: p => (p.has(PROTOCOL) ? PROTOCOL : false),
    // Session JSON compresses several times over; small control frames stay uncompressed.
    perMessageDeflate: {threshold: 1024, zlibDeflateOptions: {level: 4}, concurrencyLimit: 4},
  });
  const sweep = setInterval(() => store.sweep(Date.now()), 10 * 60_000);
  sweep.unref();

  const clientIp = (req: IncomingMessage): string => {
    if (config.trustProxy) {
      const real = req.headers['x-real-ip'];
      if (typeof real === 'string' && real) return real;
      const forwarded = req.headers['x-forwarded-for'];
      if (typeof forwarded === 'string' && forwarded) return forwarded.split(',')[0]!.trim();
    }
    return req.socket.remoteAddress ?? 'unknown';
  };

  const publicUser = (row: UserRow): PublicUser => ({
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    avatarUrl: row.avatar_url,
    feishu: row.feishu_open_id !== null,
    email: row.email,
  });

  const cookieOf = (req: IncomingMessage): string | undefined => {
    const header = req.headers.cookie;
    if (!header) return undefined;
    for (const part of header.split(';')) {
      const [k, ...v] = part.trim().split('=');
      if (k === COOKIE) return decodeURIComponent(v.join('='));
    }
    return undefined;
  };

  const currentUser = (req: IncomingMessage): UserRow | undefined => {
    const value = cookieOf(req);
    return value ? store.loginUser(sha256(value), Date.now()) : undefined;
  };

  const requireUser = (req: IncomingMessage): UserRow => {
    const user = currentUser(req);
    if (!user) throw new HttpError(401, '请先登录');
    return user;
  };

  const setLoginCookie = (res: ServerResponse, value: string | null): void => {
    const attrs = [`Path=${base || '/'}`, 'HttpOnly', 'SameSite=Lax'];
    if (config.cookieSecure) attrs.push('Secure');
    attrs.push(value === null ? 'Max-Age=0' : `Max-Age=${Math.floor(LOGIN_TTL_MS / 1000)}`);
    res.setHeader('set-cookie', `${COOKIE}=${value === null ? '' : encodeURIComponent(value)}; ${attrs.join('; ')}`);
  };

  const startLogin = (req: IncomingMessage, res: ServerResponse, userId: string): void => {
    const value = token();
    const now = Date.now();
    const ua = req.headers['user-agent'];
    store.insertLogin(sha256(value), userId, now, now + LOGIN_TTL_MS, typeof ua === 'string' ? ua.slice(0, 200) : null);
    setLoginCookie(res, value);
  };

  const sameOrigin = (req: IncomingMessage): boolean => {
    const origin = req.headers.origin;
    if (origin === undefined) return true;
    return origin === config.publicOrigin || isLoopbackOrigin(origin, req);
  };

  const readJson = async (req: IncomingMessage): Promise<Record<string, unknown>> => {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += (chunk as Buffer).length;
      if (size > MAX_BODY) throw new HttpError(413, '请求过大');
      chunks.push(chunk as Buffer);
    }
    if (size === 0) return {};
    try {
      const value = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
      if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('not an object');
      return value as Record<string, unknown>;
    } catch {
      throw new HttpError(400, '请求格式错误');
    }
  };

  const json = (res: ServerResponse, status: number, body: unknown): void => {
    res.writeHead(status, {'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store'});
    res.end(JSON.stringify(body));
  };

  const redirect = (res: ServerResponse, location: string): void => {
    res.writeHead(302, {location, 'cache-control': 'no-store'});
    res.end();
  };

  const str = (value: unknown, field: string, max = 200): string => {
    if (typeof value !== 'string') throw new HttpError(400, `缺少 ${field}`);
    const trimmed = value.trim();
    if (trimmed.length === 0 || trimmed.length > max) throw new HttpError(400, `${field} 不合法`);
    return trimmed;
  };

  const checkPassword = (password: string): void => {
    if (password.length < 8 || password.length > 128) throw new HttpError(400, '密码长度需为 8–128 位');
  };

  type CodePurpose = 'register' | 'reset';
  // A code mailed for one purpose is worthless for the other.
  const codeHash = (email: string, code: string, purpose: CodePurpose) => sha256(purpose === 'register' ? `${email}:${code}` : `${email}:${purpose}:${code}`);

  /** Mail a fresh code, at most one a minute and ten a day per address. */
  const sendCode = async (email: string, purpose: CodePurpose): Promise<{ok: true; cooldownSeconds: number; expiresInSeconds: number}> => {
    const now = Date.now();
    const prev = store.emailCode(email);
    if (prev && now - prev.sent_at < CODE_COOLDOWN_MS) {
      throw new HttpError(429, `发送太频繁，请 ${Math.ceil((CODE_COOLDOWN_MS - (now - prev.sent_at)) / 1000)} 秒后再试`);
    }
    const sameDay = prev && now - prev.day_start < 24 * 3600_000;
    const dayCount = sameDay ? prev.day_count + 1 : 1;
    if (dayCount > CODE_DAILY_MAX) throw new HttpError(429, '今天发送次数已达上限，请明天再试');
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    store.putEmailCode(email, codeHash(email, code, purpose), now, now + CODE_TTL_MS, sameDay ? prev.day_start : now, dayCount);
    try {
      await mailer!.sendCode(email, code, CODE_TTL_MS / 60_000, purpose);
    } catch (error) {
      log(`mail to ${email.replace(/^(.).*@/, '$1***@')} failed: ${error instanceof Error ? error.message : String(error)}`);
      store.spendEmailCode(email);
      throw new HttpError(502, '验证码发送失败，请检查邮箱地址或稍后再试');
    }
    return {ok: true, cooldownSeconds: CODE_COOLDOWN_MS / 1000, expiresInSeconds: CODE_TTL_MS / 1000};
  };

  const checkCode = (email: string, code: string, purpose: CodePurpose): void => {
    const record = store.emailCode(email);
    if (!record || !record.code_hash || record.expires_at <= Date.now()) throw new HttpError(400, '验证码已失效，请重新获取');
    if (record.attempts >= CODE_ATTEMPTS) throw new HttpError(400, '验证码错误次数过多，请重新获取');
    if (!/^\d{6}$/.test(code) || codeHash(email, code, purpose) !== record.code_hash) {
      store.bumpEmailAttempt(email);
      throw new HttpError(400, `验证码不正确，还可以再试 ${CODE_ATTEMPTS - record.attempts - 1} 次`);
    }
  };

  async function api(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
    const method = req.method ?? 'GET';
    const mutating = method !== 'GET' && method !== 'HEAD';
    const deviceCall = path === '/devices/claim' || path === '/device/revoke';
    if (mutating && !deviceCall) {
      if (req.headers['x-dshm'] !== '1') throw new HttpError(403, '请求来源不被信任');
      if (!sameOrigin(req)) throw new HttpError(403, `请求来源不被信任，请用 ${config.publicOrigin}${base}/ 打开`);
    }

    if (method === 'GET' && path === '/config') {
      return json(res, 200, {
        feishu: feishu !== null,
        register: config.allowRegister,
        emailVerify: mailer !== null,
        // pages cached from before /ice existed read it here
        iceServers: config.iceServers ?? DEFAULT_ICE_SERVERS,
        version: '0.4.0',
      });
    }

    if (method === 'GET' && path === '/ice') {
      const user = requireUser(req);
      const stun = config.iceServers ?? DEFAULT_ICE_SERVERS;
      return json(res, 200, {iceServers: config.turn ? [turnServer(config.turn, user.id), ...stun] : stun});
    }

    if (method === 'GET' && path === '/me') {
      const user = currentUser(req);
      return json(res, 200, {user: user ? publicUser(user) : null});
    }

    if (method === 'POST' && path === '/auth/email-code') {
      if (!mailer) throw new HttpError(404, '未启用邮箱验证');
      if (!config.allowRegister) throw new HttpError(403, '暂未开放注册');
      const body = await readJson(req);
      const email = str(body.email, '邮箱', 254).toLowerCase();
      if (!EMAIL.test(email)) throw new HttpError(400, '邮箱格式不正确');
      if (store.userByEmail(email)) throw new HttpError(409, '这个邮箱已经注册，请直接登录');
      if (!codeIpLimiter.take(clientIp(req))) throw new HttpError(429, '发送太频繁，请稍后再试');
      return json(res, 200, await sendCode(email, 'register'));
    }

    if (method === 'POST' && path === '/auth/register') {
      if (!config.allowRegister) throw new HttpError(403, '暂未开放注册');
      const body = await readJson(req);
      let email: string | null = null;
      if (mailer) {
        email = str(body.email, '邮箱', 254).toLowerCase();
        const code = typeof body.code === 'string' ? body.code.trim() : '';
        checkCode(email, code, 'register');
        if (store.userByEmail(email)) throw new HttpError(409, '这个邮箱已经注册，请直接登录');
      }
      const username = str(body.username, '用户名', 32);
      if (!USERNAME.test(username)) throw new HttpError(400, '用户名为 3–32 位字母、数字、下划线、点或连字符');
      const password = typeof body.password === 'string' ? body.password : '';
      checkPassword(password);
      if (store.userByUsername(username)) throw new HttpError(409, '用户名已被使用');
      // Counted only for accounts actually about to be created; wrong codes are limited per code.
      if (!registerLimiter.take(clientIp(req))) throw new HttpError(429, '注册过于频繁，请稍后再试');
      const displayName = typeof body.displayName === 'string' && body.displayName.trim() ? body.displayName.trim().slice(0, 40) : username;
      const row: UserRow = {
        id: id('u'),
        username,
        password_hash: await hashPassword(password),
        display_name: displayName,
        avatar_url: null,
        feishu_open_id: null,
        feishu_union_id: null,
        email,
        created_at: Date.now(),
      };
      store.insertUser(row);
      if (email) store.spendEmailCode(email);
      startLogin(req, res, row.id);
      return json(res, 201, {user: publicUser(row)});
    }

    if (method === 'POST' && path === '/auth/reset-code') {
      if (!mailer) throw new HttpError(404, '这个服务器没有启用邮件，请联系管理员重置密码');
      if (!codeIpLimiter.take(clientIp(req))) throw new HttpError(429, '发送太频繁，请稍后再试');
      const email = str((await readJson(req)).email, '邮箱', 254).toLowerCase();
      if (!EMAIL.test(email)) throw new HttpError(400, '邮箱格式不正确');
      // Registration already tells whether an address is taken, so hiding it here would only confuse.
      if (!store.userByEmail(email)) throw new HttpError(404, '没有账号使用这个邮箱');
      return json(res, 200, await sendCode(email, 'reset'));
    }

    if (method === 'POST' && path === '/auth/reset') {
      if (!mailer) throw new HttpError(404, '这个服务器没有启用邮件，请联系管理员重置密码');
      const body = await readJson(req);
      const email = str(body.email, '邮箱', 254).toLowerCase();
      const password = typeof body.password === 'string' ? body.password : '';
      checkPassword(password);
      checkCode(email, typeof body.code === 'string' ? body.code.trim() : '', 'reset');
      const user = store.userByEmail(email);
      if (!user) throw new HttpError(404, '没有账号使用这个邮箱');
      store.spendEmailCode(email); // before hashing, so a second request cannot reuse the code
      store.setPassword(user.id, await hashPassword(password));
      store.deleteLogins(user.id);
      startLogin(req, res, user.id);
      return json(res, 200, {user: publicUser(user)});
    }

    if (method === 'POST' && path === '/auth/login') {
      const body = await readJson(req);
      const username = str(body.username, '用户名或邮箱', 254);
      if (!loginLimiter.take(`ip:${clientIp(req)}`) || !loginLimiter.take(`user:${username.toLowerCase()}`)) {
        throw new HttpError(429, '尝试次数过多，请 10 分钟后再试');
      }
      const password = typeof body.password === 'string' ? body.password : '';
      const user = username.includes('@') ? store.userByEmail(username) : store.userByUsername(username);
      const ok = await verifyPassword(password, user?.password_hash ?? null);
      if (!user || !ok) throw new HttpError(401, '账号或密码错误');
      startLogin(req, res, user.id);
      return json(res, 200, {user: publicUser(user)});
    }

    if (method === 'POST' && path === '/auth/logout') {
      const value = cookieOf(req);
      if (value) store.deleteLogin(sha256(value));
      setLoginCookie(res, null);
      return json(res, 200, {ok: true});
    }

    if (method === 'GET' && path === '/auth/feishu/start') {
      if (!feishu) throw new HttpError(404, '飞书登录未启用');
      const url = new URL(req.url ?? '/', 'http://x');
      const link = url.searchParams.get('mode') === 'link' ? requireUser(req).id : null;
      const state = token(18);
      store.insertOauthState(state, Date.now(), link);
      return redirect(res, authorizeUrl(feishu, state));
    }

    if (method === 'GET' && path === '/auth/feishu/callback') {
      if (!feishu) throw new HttpError(404, '飞书登录未启用');
      const url = new URL(req.url ?? '/', 'http://x');
      const appUrl = `${base}/`;
      const fail = (message: string) => redirect(res, `${appUrl}#/login?error=${encodeURIComponent(message)}`);
      const state = store.takeOauthState(url.searchParams.get('state') ?? '', Date.now(), OAUTH_TTL_MS);
      const code = url.searchParams.get('code');
      if (!state || !code) return fail('登录已过期，请重试');
      let profile;
      try {
        profile = await exchangeCode(feishu, code);
      } catch (error) {
        return fail(error instanceof Error ? error.message : '飞书登录失败');
      }
      const existing = store.userByFeishu(profile.openId);
      if (state.link_user_id) {
        const current = currentUser(req);
        if (!current || current.id !== state.link_user_id) return fail('请先登录要绑定的账号');
        if (existing && existing.id !== current.id) return fail('这个飞书账号已绑定其他账号');
        store.linkFeishu(current.id, profile.openId, profile.unionId, profile.avatarUrl);
        return redirect(res, `${appUrl}#/account?linked=feishu`);
      }
      let user = existing;
      if (!user) {
        let username = `feishu_${profile.openId.slice(-8).toLowerCase()}`;
        while (store.userByUsername(username)) username = `feishu_${token(4).toLowerCase()}`;
        user = {
          id: id('u'),
          username,
          password_hash: null,
          display_name: profile.name.slice(0, 40),
          avatar_url: profile.avatarUrl,
          feishu_open_id: profile.openId,
          feishu_union_id: profile.unionId,
          email: null,
          created_at: Date.now(),
        };
        store.insertUser(user);
      }
      startLogin(req, res, user.id);
      return redirect(res, appUrl);
    }

    if (method === 'POST' && path === '/account/password') {
      const user = requireUser(req);
      const body = await readJson(req);
      const next = typeof body.next === 'string' ? body.next : '';
      checkPassword(next);
      if (user.password_hash) {
        if (!loginLimiter.take(`user:${user.username.toLowerCase()}`)) throw new HttpError(429, '尝试次数过多，请稍后再试');
        const ok = await verifyPassword(typeof body.current === 'string' ? body.current : '', user.password_hash);
        if (!ok) throw new HttpError(401, '当前密码不正确');
      }
      store.setPassword(user.id, await hashPassword(next));
      const value = cookieOf(req);
      if (value) store.deleteOtherLogins(user.id, sha256(value));
      return json(res, 200, {ok: true});
    }

    if (method === 'POST' && path === '/account/profile') {
      const user = requireUser(req);
      const body = await readJson(req);
      store.setDisplayName(user.id, str(body.displayName, '昵称', 40));
      return json(res, 200, {user: publicUser(store.userById(user.id)!)});
    }

    if (method === 'POST' && path === '/account/unlink-feishu') {
      const user = requireUser(req);
      if (!user.password_hash) throw new HttpError(400, '请先设置密码，再解除飞书绑定');
      store.unlinkFeishu(user.id);
      return json(res, 200, {user: publicUser(store.userById(user.id)!)});
    }

    if (method === 'GET' && path === '/devices') {
      const user = requireUser(req);
      return json(res, 200, {devices: store.devices(user.id).map(row => hub.deviceInfo(row))});
    }

    if (method === 'POST' && path === '/devices/pair-code') {
      const user = requireUser(req);
      const code = pairCode();
      const expiresAt = Date.now() + PAIR_TTL_MS;
      store.insertPairCode(code, user.id, expiresAt);
      return json(res, 200, {code, expiresAt});
    }

    if (method === 'POST' && path === '/devices/claim') {
      if (!claimLimiter.take(clientIp(req))) throw new HttpError(429, '尝试次数过多，请 10 分钟后再试');
      const body = await readJson(req);
      const code = str(body.code, '配对码', 16).replace(/[\s-]/g, '').toUpperCase();
      const userId = store.takePairCode(code, Date.now());
      if (!userId) throw new HttpError(400, '配对码无效或已过期');
      const host = sanitizeHost(body.host);
      const deviceToken = token();
      const deviceId = id('d');
      const existing = store.devices(userId).map(d => d.name);
      let name = host?.hostname ? host.hostname.replace(/\.local$/, '') : '我的电脑';
      for (let i = 2; existing.includes(name); i++) name = `${host?.hostname ?? '我的电脑'} (${i})`;
      store.insertDevice({id: deviceId, user_id: userId, name, token_hash: sha256(deviceToken), created_at: Date.now(), host_json: host ? JSON.stringify(host) : null});
      log(`device paired ${deviceId} for ${userId}`);
      return json(res, 200, {deviceId, deviceName: name, token: deviceToken});
    }

    if (method === 'POST' && path === '/device/revoke') {
      const auth = req.headers.authorization;
      const row = auth?.startsWith('Bearer ') ? store.deviceByToken(sha256(auth.slice(7))) : undefined;
      if (!row) throw new HttpError(401, '凭据无效');
      store.revokeDevice(row.id, Date.now());
      hub.revokeDevice(row.id);
      return json(res, 200, {ok: true});
    }

    const deviceMatch = /^\/devices\/([A-Za-z0-9_-]+)$/.exec(path);
    if (deviceMatch && (method === 'PATCH' || method === 'DELETE')) {
      const user = requireUser(req);
      const row = store.device(deviceMatch[1]!);
      if (!row || row.user_id !== user.id) throw new HttpError(404, '没有这台电脑');
      if (method === 'DELETE') {
        store.revokeDevice(row.id, Date.now());
        hub.revokeDevice(row.id);
        return json(res, 200, {ok: true});
      }
      const body = await readJson(req);
      const name = str(body.name, '名称', 40);
      store.renameDevice(row.id, name);
      const updated = store.device(row.id)!;
      hub.renameDevice(updated);
      return json(res, 200, {device: hub.deviceInfo(updated)});
    }

    throw new HttpError(404, '接口不存在');
  }

  const staticRoot = resolve(config.staticDir);
  const modelsRoot = config.dataDir === ':memory:' ? undefined : join(resolve(config.dataDir), 'models');

  function serveStatic(req: IncomingMessage, res: ServerResponse, path: string): void {
    // One web root: the app (which is also the home page) plus install.sh and download/.
    if (path === '/app' || path.startsWith('/app/')) return redirect(res, `${base}/`);
    if (path === '/download/dsh-mobile-bridge.tgz') return redirect(res, `${base}/download/dsh-suixing.tgz`); // its name before 0.4
    // Speech models the plugin downloads on first use: kept in DATA_DIR/models, outside releases.
    const model = path.startsWith('/download/models/') && modelsRoot;
    const root = model ? modelsRoot : join(staticRoot, 'web');
    let file = normalize(join(root, decodeURIComponent(model ? path.slice('/download/models'.length) : path)));
    if (!file.startsWith(root)) {
      res.writeHead(400).end();
      return;
    }
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!existsSync(file)) {
      if (extname(path) || model) {
        res.writeHead(404, {'content-type': 'text/plain; charset=utf-8'});
        res.end('Not found');
        return;
      }
      file = join(root, 'index.html');
    }
    const ext = extname(file);
    const hashed = file.startsWith(join(root, 'assets')) && /[.-][A-Za-z0-9_-]{8,}\.(js|css|woff2|png|svg|webp)$/.test(file);
    const download = file.startsWith(join(root, 'download'));
    const headers: Record<string, string> = {
      'content-type': MIME[ext] ?? 'application/octet-stream',
      'cache-control': hashed || model ? 'public, max-age=31536000, immutable' : ext === '.html' || download || file.endsWith('sw.js') ? 'no-cache' : 'public, max-age=3600',
      'x-content-type-options': 'nosniff',
    };
    if (ext === '.html') Object.assign(headers, {'referrer-policy': 'same-origin', 'x-frame-options': 'DENY'});
    if (ext === '.apk') headers['content-disposition'] = `attachment; filename="dsh-mobile.apk"; filename*=UTF-8''${encodeURIComponent('DSH随行.apk')}`;
    if (ext === '.tgz') headers['content-disposition'] = 'attachment; filename="dsh-suixing.tgz"';
    if (!model && (file === join(root, 'index.html') || file === join(root, 'install.sh') || file === join(root, 'install.ps1'))) {
      const body = Buffer.from(readFileSync(file, 'utf8').replaceAll(OFFICIAL_URL, `${config.publicOrigin}${base}`));
      res.writeHead(200, {...headers, 'content-length': String(body.length)});
      res.end(req.method === 'HEAD' ? undefined : body);
      return;
    }
    headers['content-length'] = String(statSync(file).size);
    res.writeHead(200, headers);
    if (req.method === 'HEAD') res.end();
    else createReadStream(file).pipe(res);
  }

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://relay');
    if (!url.pathname.startsWith(base + '/') && url.pathname !== base) {
      if (url.pathname === '/healthz') return json(res, 200, {ok: true, ...hub.stats()});
      res.writeHead(404).end();
      return;
    }
    if (url.pathname === base) return redirect(res, `${base}/`);
    const path = url.pathname.slice(base.length);
    if (path.startsWith('/api/')) {
      api(req, res, path.slice(4)).catch(error => {
        if (res.headersSent) return res.end();
        if (error instanceof HttpError) return json(res, error.status, {error: error.message});
        log(`error ${req.method} ${path}: ${error instanceof Error ? error.stack : String(error)}`);
        json(res, 500, {error: '服务器内部错误'});
      });
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405).end();
      return;
    }
    serveStatic(req, res, path);
  });

  server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = new URL(req.url ?? '/', 'http://relay');
    const reject = (status: number) => {
      socket.write(`HTTP/1.1 ${status} ${status === 401 ? 'Unauthorized' : status === 403 ? 'Forbidden' : 'Not Found'}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
      socket.destroy();
    };
    if (url.pathname === `${base}/api/device`) {
      const auth = req.headers.authorization;
      const row = auth?.startsWith('Bearer ') ? store.deviceByToken(sha256(auth.slice(7))) : undefined;
      if (!row) return reject(401);
      wss.handleUpgrade(req, socket, head, ws => hub.attachDevice(ws, row));
      return;
    }
    if (url.pathname === `${base}/api/client`) {
      if (!sameOrigin(req)) return reject(403);
      const user = currentUser(req);
      if (!user) return reject(401);
      const deviceId = url.searchParams.get('device') ?? '';
      const row = store.device(deviceId);
      if (!row || row.user_id !== user.id) return reject(404);
      wss.handleUpgrade(req, socket, head, ws => {
        // Logging out or deleting the account elsewhere ends this connection on its next check.
        const check = setInterval(() => {
          if (!currentUser(req)) ws.close(CLOSE.unauthorized, 'signed out');
        }, 60_000);
        ws.on('close', () => clearInterval(check));
        hub.attachApp(ws, publicUser(user), row);
      });
      return;
    }
    reject(404);
  });

  return {
    server,
    store,
    hub,
    async close() {
      clearInterval(sweep);
      for (const client of wss.clients) client.terminate();
      await new Promise<void>(done => server.close(() => done()));
      store.db.close();
    },
  };
}

const TURN_TTL_S = 12 * 3600;

/** Time-limited TURN credentials (the scheme coturn calls the TURN REST API). */
export function turnServer(turn: {urls: string[]; secret: string}, userId: string, now = Date.now()): IceServer {
  const username = `${Math.floor(now / 1000) + TURN_TTL_S}:${userId}`;
  return {urls: turn.urls, username, credential: createHmac('sha1', turn.secret).update(username).digest('base64')};
}

function isLoopbackOrigin(origin: string, req: IncomingMessage): boolean {
  try {
    const url = new URL(origin);
    const loopback = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]';
    return loopback && url.host === req.headers.host;
  } catch {
    return false;
  }
}

function sanitizeHost(value: unknown): DeviceHostInfo | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  const s = (x: unknown) => (typeof x === 'string' ? x.slice(0, 80) : undefined);
  return {hostname: s(v.hostname) ?? 'unknown', platform: s(v.platform) ?? 'unknown', dshVersion: s(v.dshVersion), bridgeVersion: s(v.bridgeVersion) ?? '?'};
}
