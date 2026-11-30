import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import type {AddressInfo} from 'node:net';
import {mkdirSync, mkdtempSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import WebSocket from 'ws';
import {createRelay, turnServer, type Relay} from '../packages/relay/src/server';

let relay: Relay;
const mails: {to: string; code: string}[] = [];
let base: string;
let origin: string;

beforeAll(async () => {
  relay = createRelay({
    port: 0, host: '127.0.0.1', basePath: '/dsh', publicOrigin: 'http://127.0.0.1', dataDir: ':memory:', staticDir: '/nonexistent',
    allowRegister: true, cookieSecure: false, trustProxy: false, feishu: null, log: () => undefined,
    mailer: {sendCode: async (to, code) => void mails.push({to, code})},
  });
  await new Promise<void>(r => relay.server.listen(0, '127.0.0.1', r));
  const port = (relay.server.address() as AddressInfo).port;
  origin = `http://127.0.0.1:${port}`;
  base = `${origin}/dsh`;
});
afterAll(() => relay.close());

const H = (cookie?: string) => ({'content-type': 'application/json', 'x-dshm': '1', origin, ...(cookie ? {cookie} : {})});

async function emailCode(email: string): Promise<string> {
  const r = await fetch(`${base}/api/auth/email-code`, {method: 'POST', headers: H(), body: JSON.stringify({email})});
  expect(r.status).toBe(200);
  return mails.findLast(m => m.to === email.toLowerCase())!.code;
}

async function register(username: string): Promise<string> {
  const email = `${username}@example.com`;
  const code = await emailCode(email);
  const r = await fetch(`${base}/api/auth/register`, {method: 'POST', headers: H(), body: JSON.stringify({username, password: 'password123', email, code})});
  expect(r.status).toBe(201);
  return r.headers.get('set-cookie')!.split(';')[0]!;
}

function open(url: string, headers: Record<string, string>): Promise<{ws: WebSocket; frames: any[]; next: (pred?: (f: any) => boolean) => Promise<any>}> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, 'dsh-mobile.v1', {headers});
    const frames: any[] = [];
    const waiters: {pred: (f: any) => boolean; resolve: (f: any) => void}[] = [];
    ws.on('message', d => {
      const f = JSON.parse(String(d));
      const w = waiters.findIndex(x => x.pred(f));
      if (w >= 0) waiters.splice(w, 1)[0]!.resolve(f);
      else frames.push(f);
    });
    const next = (pred: (f: any) => boolean = () => true) =>
      new Promise<any>(res => {
        const i = frames.findIndex(pred);
        if (i >= 0) res(frames.splice(i, 1)[0]);
        else waiters.push({pred, resolve: res});
      });
    ws.on('open', () => resolve({ws, frames, next}));
    ws.on('unexpected-response', (_q, res) => reject(new Error(`HTTP ${res.statusCode}`)));
    ws.on('error', reject);
  });
}

describe('relay', () => {
  it('rejects state changes without the CSRF header or from another origin', async () => {
    const r1 = await fetch(`${base}/api/auth/register`, {method: 'POST', headers: {'content-type': 'application/json'}, body: '{}'});
    expect(r1.status).toBe(403);
    const r2 = await fetch(`${base}/api/auth/register`, {method: 'POST', headers: {...H(), origin: 'https://evil.example'}, body: '{}'});
    expect(r2.status).toBe(403);
  });

  it('registers, logs in, rejects wrong passwords and duplicate names', async () => {
    const cookie = await register('alice');
    const me = await (await fetch(`${base}/api/me`, {headers: {cookie}})).json();
    expect(me.user.username).toBe('alice');
    expect(me.user.email).toBe('alice@example.com');
    const code = await emailCode('alice2@example.com');
    const dup = await fetch(`${base}/api/auth/register`, {method: 'POST', headers: H(), body: JSON.stringify({username: 'ALICE', password: 'password123', email: 'alice2@example.com', code})});
    expect(dup.status).toBe(409);
    const byEmail = await fetch(`${base}/api/auth/login`, {method: 'POST', headers: H(), body: JSON.stringify({username: 'Alice@Example.com', password: 'password123'})});
    expect(byEmail.status).toBe(200);
    const bad = await fetch(`${base}/api/auth/login`, {method: 'POST', headers: H(), body: JSON.stringify({username: 'alice', password: 'nope-nope'})});
    expect(bad.status).toBe(401);
    const ok = await fetch(`${base}/api/auth/login`, {method: 'POST', headers: H(), body: JSON.stringify({username: 'alice', password: 'password123'})});
    expect(ok.status).toBe(200);
  });

  it('requires a valid, unspent email code to register', async () => {
    const post = (body: object) => fetch(`${base}/api/auth/register`, {method: 'POST', headers: H(), body: JSON.stringify({password: 'password123', ...body})});
    expect((await post({username: 'carol', email: 'carol@example.com', code: '000000'})).status).toBe(400);
    const code = await emailCode('carol@example.com');
    // cooldown
    const again = await fetch(`${base}/api/auth/email-code`, {method: 'POST', headers: H(), body: JSON.stringify({email: 'carol@example.com'})});
    expect(again.status).toBe(429);
    const wrong = code === '123456' ? '654321' : '123456';
    const bad = await post({username: 'carol', email: 'carol@example.com', code: wrong});
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toContain('还可以再试');
    expect((await post({username: 'carol', email: 'carol@example.com', code})).status).toBe(201);
    // spent: the same code cannot create a second account
    expect((await post({username: 'carol2', email: 'carol@example.com', code})).status).not.toBe(201);
    // registered email cannot ask for a new code
    const taken = await fetch(`${base}/api/auth/email-code`, {method: 'POST', headers: H(), body: JSON.stringify({email: 'CAROL@example.com'})});
    expect(taken.status).toBe(409);
  });

  it('locks a code after five wrong attempts', async () => {
    const code = await emailCode('dave@example.com');
    const wrong = code === '111111' ? '222222' : '111111';
    for (let i = 0; i < 5; i++) {
      await fetch(`${base}/api/auth/register`, {method: 'POST', headers: H(), body: JSON.stringify({username: 'dave', password: 'password123', email: 'dave@example.com', code: wrong})});
    }
    const r = await fetch(`${base}/api/auth/register`, {method: 'POST', headers: H(), body: JSON.stringify({username: 'dave', password: 'password123', email: 'dave@example.com', code})});
    expect(r.status).toBe(400);
    expect((await r.json()).error).toContain('次数过多');
  });

  it('pairs a device, routes frames both ways, isolates accounts and revokes', async () => {
    const cookie = await register('bob');
    const {code} = await (await fetch(`${base}/api/devices/pair-code`, {method: 'POST', headers: H(cookie)})).json();
    const claim = await (await fetch(`${base}/api/devices/claim`, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({code, host: {hostname: 'bob-mac.local', platform: 'darwin', bridgeVersion: '0.1.0'}})})).json();
    expect(claim.deviceName).toBe('bob-mac');
    // single use
    const again = await fetch(`${base}/api/devices/claim`, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({code})});
    expect(again.status).toBe(400);

    const ws = base.replace('http', 'ws');
    await expect(open(`${ws}/api/device`, {authorization: 'Bearer wrong'})).rejects.toThrow('401');
    const device = await open(`${ws}/api/device`, {authorization: `Bearer ${claim.token}`});
    expect((await device.next()).t).toBe('welcome');

    const app = await open(`${ws}/api/client?device=${claim.deviceId}`, {cookie, origin});
    const hello = await app.next(f => f.t === 'hello');
    expect(hello.device.online).toBe(true);
    const opened = await device.next(f => f.t === 'client.open');
    expect(opened.user.username).toBe('bob');

    app.ws.send(JSON.stringify({t: 'rpc', id: 7, endpoint: 'session/list', payload: {args: {_request: {}}}}));
    const forwarded = await device.next(f => f.t === 'rpc');
    expect(forwarded).toMatchObject({id: 7, endpoint: 'session/list', c: opened.c});
    device.ws.send(JSON.stringify({t: 'rpc.result', c: opened.c, id: 7, result: {ok: true, value: {items: []}}}));
    const result = await app.next(f => f.t === 'rpc.result');
    expect(result).toEqual({t: 'rpc.result', id: 7, result: {ok: true, value: {items: []}}});

    // another account cannot attach to bob's device
    const eve = await register('eve');
    await expect(open(`${ws}/api/client?device=${claim.deviceId}`, {cookie: eve, origin})).rejects.toThrow('404');
    // cross-site socket refused
    await expect(open(`${ws}/api/client?device=${claim.deviceId}`, {cookie, origin: 'https://evil.example'})).rejects.toThrow('403');

    // device goes offline → app is told, calls fail fast
    device.ws.close();
    const off = await app.next(f => f.t === 'device');
    expect(off.device.online).toBe(false);
    app.ws.send(JSON.stringify({t: 'rpc', id: 8, endpoint: 'session/list', payload: {args: {}}}));
    expect((await app.next(f => f.t === 'rpc.result')).result.error.code).toBe('relay/device-offline');

    // removing the device closes the app link and kills the token
    const closed = new Promise<number>(r => app.ws.on('close', code => r(code)));
    const del = await fetch(`${base}/api/devices/${claim.deviceId}`, {method: 'DELETE', headers: H(cookie)});
    expect(del.status).toBe(200);
    expect(await closed).toBe(4403);
    await expect(open(`${ws}/api/device`, {authorization: `Bearer ${claim.token}`})).rejects.toThrow('401');
  });
});

describe('password reset', () => {
  const post = (path: string, body: unknown, cookie?: string) => fetch(`${base}/api${path}`, {method: 'POST', headers: H(cookie), body: JSON.stringify(body)});

  it('needs a code mailed for resetting, ends other logins, and works once', async () => {
    const cookie = await register('frank');
    expect((await post('/auth/reset-code', {email: 'nobody@example.com'})).status).toBe(404);
    // the registration code was sent within the last minute
    relay.store.db.exec("UPDATE email_codes SET sent_at = 0 WHERE email = 'frank@example.com'");
    expect((await post('/auth/reset-code', {email: 'frank@example.com'})).status).toBe(200);
    const {code} = mails.findLast(m => m.to === 'frank@example.com')!;
    expect((await post('/auth/reset', {email: 'frank@example.com', code, password: 'short'})).status).toBe(400);
    const wrong = code === '123456' ? '654321' : '123456';
    expect((await post('/auth/reset', {email: 'frank@example.com', code: wrong, password: 'new-password-1'})).status).toBe(400);
    const ok = await post('/auth/reset', {email: 'frank@example.com', code, password: 'new-password-1'});
    expect(ok.status).toBe(200);
    const fresh = ok.headers.get('set-cookie')!.split(';')[0]!;
    const me = async (c: string) => (await (await fetch(`${base}/api/me`, {headers: {cookie: c}})).json()).user;
    expect(await me(cookie)).toBeNull();
    expect((await me(fresh)).username).toBe('frank');
    expect((await post('/auth/reset', {email: 'frank@example.com', code, password: 'new-password-2'})).status).toBe(400);
    expect((await post('/auth/login', {username: 'frank', password: 'new-password-1'})).status).toBe(200);
    expect((await post('/auth/login', {username: 'frank', password: 'password123'})).status).toBe(401);
  });

  it('a registration code cannot reset a password', async () => {
    await register('grace');
    const code = await emailCode('heidi@example.com');
    relay.store.db.exec("UPDATE users SET email = 'heidi@example.com' WHERE username = 'grace'");
    expect((await post('/auth/reset', {email: 'heidi@example.com', code, password: 'new-password-1'})).status).toBe(400);
  });
});

describe('ICE servers', () => {
  it('are for signed-in phones; TURN credentials expire', async () => {
    expect((await fetch(`${base}/api/ice`)).status).toBe(401);
    const turn = turnServer({urls: ['turn:t.example:3478'], secret: 's'}, 'u_1', 1_000_000_000);
    expect(turn.username).toBe(`${1_000_000 + 12 * 3600}:u_1`);
    expect(turn.credential).toMatch(/^[A-Za-z0-9+/]{27}=$/);
  });
});

describe('self-hosted copy', () => {
  it("puts its own address into the home page and install.sh", async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dshm-static-'));
    mkdirSync(join(dir, 'web'));
    writeFileSync(join(dir, 'web/index.html'), '<code>curl -fsSL https://www.niuwancheng.cn/dsh/install.sh | bash</code>');
    writeFileSync(join(dir, 'web/install.sh'), 'BASE_URL="${DSH_MOBILE_BASE:-https://www.niuwancheng.cn/dsh}"\n');
    const own = createRelay({
      port: 0, host: '127.0.0.1', basePath: '/dsh', publicOrigin: 'http://192.168.1.10:18930', dataDir: ':memory:', staticDir: dir,
      allowRegister: true, cookieSecure: false, trustProxy: false, feishu: null, mailer: null, log: () => undefined,
    });
    await new Promise<void>(r => own.server.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(own.server.address() as AddressInfo).port}/dsh`;
    for (const path of ['/', '/install.sh']) {
      const r = await fetch(url + path);
      const text = await r.text();
      expect(Number(r.headers.get('content-length'))).toBe(Buffer.byteLength(text));
      expect(text).toContain('http://192.168.1.10:18930/dsh');
      expect(text).not.toContain('niuwancheng');
    }
    // opened at another address than PUBLIC_ORIGIN: the error says which one to use
    const r = await fetch(`${url}/api/auth/login`, {method: 'POST', headers: {'content-type': 'application/json', 'x-dshm': '1', origin: 'http://other.example'}, body: '{}'});
    expect(r.status).toBe(403);
    expect(((await r.json()) as {error: string}).error).toContain('http://192.168.1.10:18930/dsh/');
    await own.close();
  });
});
