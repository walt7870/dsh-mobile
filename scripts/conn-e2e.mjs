// Connection indicator end to end, without a real DSH: local relay → the real plugin Tunnel with a
// fake DSH (scripts/p2p-harness.ts) → real Chrome. Checks that the header says 直连 once the
// WebRTC channel opens, that the details sheet shows the route and a round trip, and that with
// direct connections turned off it says 经服务器. Screenshots go to <outDir>.
//   SKIP_APK=1 node scripts/build-static.mjs
//   node scripts/conn-e2e.mjs <outDir>
import {spawn, execFileSync} from 'node:child_process';
import {mkdirSync, mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {chromium} from 'playwright-core';

const [outDir] = process.argv.slice(2);
mkdirSync(outDir, {recursive: true});
const port = 18932;
const origin = `http://127.0.0.1:${port}`;
const base = `${origin}/dsh`;
const work = mkdtempSync(join(tmpdir(), 'dshm-conn-'));
const children = [];
const run = (cmd, args, env, tag) => {
  const p = spawn(cmd, args, {env: {...process.env, ...env}, stdio: ['ignore', 'pipe', 'pipe']});
  children.push(p);
  const lines = [];
  p.stdout.on('data', d => lines.push(...String(d).split('\n').filter(Boolean)));
  p.stderr.on('data', d => process.stderr.write(`[${tag}] ${d}`));
  return lines;
};
const cleanup = () => children.forEach(p => p.kill());
process.on('exit', cleanup);

run('node', ['packages/relay/dist/main.js'], {PORT: String(port), HOST: '127.0.0.1', DATA_DIR: join(work, 'data'), STATIC_DIR: resolve('static'), PUBLIC_ORIGIN: origin, ALLOW_REGISTER: '1', SMTP_HOST: ''}, 'relay');
for (let i = 0; i < 50; i++) {
  if (await fetch(`${origin}/healthz`).then(r => r.ok).catch(() => false)) break;
  await new Promise(r => setTimeout(r, 100));
}
let cookie = '';
const api = async (path, body) => {
  const r = await fetch(`${base}/api${path}`, {method: 'POST', headers: {'content-type': 'application/json', 'x-dshm': '1', origin, cookie}, body: JSON.stringify(body ?? {})});
  const set = r.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  const json = await r.json();
  if (!r.ok) throw new Error(`${path}: ${json.error}`);
  return json;
};
const user = {username: 'conntest', password: 'conn-test-pass-1'};
await api('/auth/register', user);
const {code} = await api('/devices/pair-code');
const claim = await fetch(`${base}/api/devices/claim`, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({code, host: {hostname: 'conn-e2e', platform: 'darwin', bridgeVersion: '0.3.0'}})}).then(r => r.json());

const esbuild = execFileSync('find', ['node_modules/.pnpm', '-path', '*esbuild@*/node_modules/esbuild/bin/esbuild']).toString().split('\n')[0];
execFileSync(esbuild, ['scripts/p2p-harness.ts', '--bundle', '--platform=node', '--format=esm', `--outfile=${work}/harness.mjs`, '--log-level=warning', '--external:bufferutil', '--external:utf-8-validate', "--banner:js=import {createRequire as __cr} from 'node:module'; const require = __cr(import.meta.url);"]);
const out = run('node', [`${work}/harness.mjs`, `${base}/`, claim.token], {DSH_MOBILE_ASR_DIR: resolve('packages/bridge/dist'), DSH_MOBILE_HOME: join(work, 'home')}, 'device');

const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
});
const ctx = await browser.newContext({colorScheme: process.env.DARK ? 'dark' : 'light', viewport: {width: 390, height: 844}, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'zh-CN'});
await ctx.addCookies([{name: cookie.split('=')[0], value: cookie.split('=').slice(1).join('='), url: origin}]);
// P2P_FAIL=1: neither side learns the other's ICE candidates (signaled or inside the SDP), so the
// direct channel cannot open. P2P_FAIL=once: only the first attempt is blocked.
// Sockets are kept in window.__ws so a test can make the computer drop a working direct link.
await ctx.addInitScript(() => {
  const send = WebSocket.prototype.send;
  window.__ws = [];
  WebSocket.prototype.send = function (data) {
    if (!window.__ws.includes(this)) window.__ws.push(this);
    return send.call(this, data);
  };
});
if (process.env.P2P_FAIL) {
  await ctx.addInitScript(once => {
    let offers = 0;
    const blocked = () => !once || offers <= 1;
    const send = WebSocket.prototype.send;
    const strip = sdp => sdp.replace(/a=candidate:[^\r\n]*\r?\n/g, '');
    WebSocket.prototype.send = function (data) {
      if (typeof data === 'string' && data.includes('"p2p.offer"')) offers += 1;
      if (!blocked()) return send.call(this, data);
      if (typeof data === 'string' && data.includes('"p2p.ice"')) return;
      if (typeof data === 'string' && data.includes('"p2p.offer"')) {
        const frame = JSON.parse(data);
        frame.sdp = strip(frame.sdp);
        data = JSON.stringify(frame);
      }
      return send.call(this, data);
    };
    const addIce = RTCPeerConnection.prototype.addIceCandidate;
    RTCPeerConnection.prototype.addIceCandidate = function (c) {
      return blocked() ? Promise.resolve() : addIce.call(this, c);
    };
    const setRemote = RTCPeerConnection.prototype.setRemoteDescription;
    RTCPeerConnection.prototype.setRemoteDescription = function (d) {
      return setRemote.call(this, blocked() && d?.sdp ? {type: d.type, sdp: strip(d.sdp)} : d);
    };
  }, process.env.P2P_FAIL === 'once');
}
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', e => errors.push(String(e)));
await page.goto(`${base}/#/d/${claim.deviceId}`);
await page.click('text=直连测试会话', {timeout: 20000});
await page.waitForSelector('.msg-assistant', {timeout: 20000}).catch(async e => {
  await page.screenshot({path: `${outDir}/conn-0-failed.png`});
  console.log(out.join('\n'), await page.url());
  throw e;
});
const shot = name => page.screenshot({path: `${outDir}/${name}.png`});
const badge = () => page.$eval('.chat .via', el => el.textContent).catch(() => '');

if (process.env.P2P_FAIL) {
  const seen = [];
  const t = Date.now();
  while (Date.now() - t < 20000) {
    const b = await page.$eval('.chat .via', el => el.textContent).catch(() => '');
    if (b && seen.at(-1) !== b) seen.push(b);
    if (seen.length > 1 && b === '经服务器') break;
    await page.waitForTimeout(200);
  }
  console.log('badge sequence when direct fails:', seen.join(' → '), `(${Date.now() - t} ms)`);
  if (process.env.P2P_FAIL === 'once') {
    const t2 = Date.now();
    await page.waitForFunction(() => document.querySelector('.chat .via')?.textContent === '直连', null, {timeout: 30000});
    console.log('recovered to direct on its own after', Date.now() - t2, 'ms');
    console.log('page errors', JSON.stringify(errors));
    await browser.close();
    cleanup();
    process.exit(0);
  }
  await page.click('.chat .via');
  await page.waitForTimeout(1500);
  console.log('failed note:', await page.$eval('.conn-note', el => el.textContent));
  console.log('action:', await page.$eval('.sheet-actions', el => el.textContent).catch(() => 'none'));
  await page.screenshot({path: `${outDir}/conn-5-sheet-failed.png`});
  await page.click('.sheet-actions .btn');
  await page.waitForTimeout(300);
  console.log('after retry tap:', await page.$eval('.conn-note', el => el.textContent));
  console.log('page errors', JSON.stringify(errors));
  await browser.close();
  cleanup();
  process.exit(0);
}

// 1) direct: the badge turns 直连 within the setup window
let seen = [];
const t0 = Date.now();
while (Date.now() - t0 < 15000) {
  const b = await badge();
  if (b && seen.at(-1) !== b) seen.push(b);
  if (b === '直连') break;
  await page.waitForTimeout(100);
}
console.log('badge sequence:', seen.join(' → '), `(${Date.now() - t0} ms)`);
await shot('conn-1-header-direct');
await page.click('.chat .via');
await page.waitForFunction(() => /往返 \d+ ms/.test(document.querySelector('.conn-facts')?.textContent ?? ''), null, {timeout: 10000});
console.log('direct sheet:', await page.$eval('.conn-facts', el => el.innerText.replace(/\n/g, ' | ')));
await page.waitForTimeout(500);
await shot('conn-2-sheet-direct');
await page.keyboard.press('Escape');

// 1b) the computer drops a working direct link: back on direct within a few seconds, session still live
await page.waitForTimeout(600);
await page.evaluate(() => window.__ws.filter(w => w.readyState === 1).at(-1).send(JSON.stringify({t: 'p2p.close'})));
const tDrop = Date.now();
await page.waitForFunction(() => document.querySelector('.chat .via')?.textContent !== '直连', null, {timeout: 40000});
console.log('noticed the drop after', Date.now() - tDrop, 'ms');
await page.waitForFunction(() => document.querySelector('.chat .via')?.textContent === '直连', null, {timeout: 25000});
console.log('direct again after a drop in', Date.now() - tDrop, 'ms; messages shown:', await page.$$eval('.msg-assistant', els => els.length));

// 2) direct connections turned off → 经服务器
await page.evaluate(() => localStorage.setItem('dshm:p2p', '0'));
await page.reload();
await page.waitForSelector('.msg-assistant', {timeout: 20000});
await page.waitForTimeout(1500);
console.log('badge with p2p off:', await badge());
await page.click('.chat .via');
await page.waitForFunction(() => /往返 \d+ ms/.test(document.querySelector('.conn-facts')?.textContent ?? ''), null, {timeout: 10000});
console.log('relay sheet:', await page.$eval('.conn-facts', el => el.innerText.replace(/\n/g, ' | ')));
console.log('relay note:', await page.$eval('.conn-note', el => el.textContent));
await page.waitForTimeout(500);
await shot('conn-3-sheet-relay');
await page.keyboard.press('Escape');

// 3) sessions page badge
await page.evaluate(() => localStorage.removeItem('dshm:p2p'));
await page.goto(`${base}/#/d/${claim.deviceId}`);
await page.reload();
await page.waitForSelector('.via', {timeout: 20000});
await page.waitForFunction(() => document.querySelector('.via')?.textContent === '直连', null, {timeout: 15000}).catch(() => undefined);
console.log('sessions badge:', await page.$eval('.via', el => el.textContent));
await shot('conn-4-sessions');

console.log('page errors', JSON.stringify(errors));
await browser.close();
cleanup();
process.exit(0);
