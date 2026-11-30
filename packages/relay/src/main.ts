/** Entry point: configuration from the environment (see deploy/relay.env.example). */
import {resolve} from 'node:path';
import {createMailer} from './mailer.js';
import {createRelay} from './server.js';
import {Store} from './db.js';
import {hashPassword, token} from './crypto.js';
import {join} from 'node:path';

const env = process.env;

// node main.js reset-password <username>: for administrators, works while the server runs.
if (process.argv[2] === 'reset-password') {
  const store = new Store(join(resolve(env.DATA_DIR ?? './data'), 'relay.db'));
  const name = process.argv[3] ?? '';
  const user = name.includes('@') ? store.userByEmail(name) : store.userByUsername(name);
  if (!user) {
    console.error(name ? `没有账号「${name}」` : '用法：node main.js reset-password <用户名或邮箱>');
    process.exit(1);
  }
  const password = token(9);
  store.setPassword(user.id, await hashPassword(password));
  store.deleteLogins(user.id);
  store.db.close();
  console.log(`账号 ${user.username} 的新密码：${password}\n已退出它在所有设备上的登录，请登录后在账号页修改密码。`);
  process.exit(0);
}

// Written into install.sh and the home page, so only a plain origin is accepted (no path, no quotes).
const publicOrigin = (env.PUBLIC_ORIGIN || 'http://127.0.0.1:18930').replace(/\/+$/, '');
if (!/^https?:\/\/[A-Za-z0-9.-]+(:\d+)?$|^https?:\/\/\[[0-9a-fA-F:]+\](:\d+)?$/.test(publicOrigin)) {
  console.error(`PUBLIC_ORIGIN must look like https://example.com or http://192.168.1.10:18930, got: ${publicOrigin}`);
  process.exit(1);
}
const feishu = env.FEISHU_APP_ID && env.FEISHU_APP_SECRET ? {appId: env.FEISHU_APP_ID, appSecret: env.FEISHU_APP_SECRET} : null;

const mailer = env.SMTP_HOST
  ? createMailer({
      host: env.SMTP_HOST,
      port: Number(env.SMTP_PORT ?? 465),
      secure: (env.SMTP_SECURE ?? 'true') === 'true',
      user: env.SMTP_USER ?? '',
      pass: env.SMTP_PASS ?? '',
      from: env.SMTP_FROM || env.SMTP_USER || '',
    })
  : null;

const relay = createRelay({
  port: Number(env.PORT ?? 18930),
  host: env.HOST ?? '127.0.0.1',
  basePath: env.BASE_PATH ?? '/dsh',
  publicOrigin,
  dataDir: resolve(env.DATA_DIR ?? './data'),
  staticDir: resolve(env.STATIC_DIR ?? './static'),
  allowRegister: env.ALLOW_REGISTER !== 'false',
  cookieSecure: env.COOKIE_SECURE ? env.COOKIE_SECURE === 'true' : publicOrigin.startsWith('https:'),
  trustProxy: env.TRUST_PROXY === 'true',
  feishu,
  mailer,
  // ICE_SERVERS: comma-separated stun:/turn: URLs; empty keeps the built-in list.
  iceServers: env.ICE_SERVERS ? [{urls: env.ICE_SERVERS.split(',').map(s => s.trim()).filter(Boolean)}] : undefined,
  // TURN_URLS + TURN_SECRET: a coturn server with use-auth-secret.
  turn: env.TURN_URLS && env.TURN_SECRET ? {urls: env.TURN_URLS.split(',').map(s => s.trim()).filter(Boolean), secret: env.TURN_SECRET} : undefined,
});

const port = Number(env.PORT ?? 18930);
const host = env.HOST ?? '127.0.0.1';
relay.server.listen(port, host, () => {
  console.log(`[relay] listening on http://${host}:${port}${env.BASE_PATH ?? '/dsh'}/ (public ${publicOrigin}, feishu ${feishu ? 'on' : 'off'}, email verify ${mailer ? 'on' : 'off'})`);
});

const shutdown = () => {
  void relay.close().then(() => process.exit(0));
  setTimeout(() => process.exit(1), 5000).unref();
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
