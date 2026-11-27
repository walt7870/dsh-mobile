// Voice input end to end, without a real DSH: local relay (serving the model mirror) → the real
// plugin Tunnel with a fake DSH (scripts/p2p-harness.ts) → real Chrome whose microphone plays a
// WAV file. Checks that the model downloads from the mirror, text streams back while "speaking",
// 「发送」 and 「停顿后自动发送」 both reach DSH as session/prompt.
//   SKIP_APK=1 node scripts/build-static.mjs && node scripts/fetch-asr-model.mjs
//   node scripts/voice-e2e.mjs <speech.wav> <outDir>
import {spawn, execFileSync} from 'node:child_process';
import {cpSync, mkdirSync, mkdtempSync, readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {chromium} from 'playwright-core';

const [wav, outDir] = process.argv.slice(2);
mkdirSync(outDir, {recursive: true});
const port = 18931;
const origin = `http://127.0.0.1:${port}`;
const base = `${origin}/dsh`;
const work = mkdtempSync(join(tmpdir(), 'dshm-voice-'));
const model = readdirSync('.cache/models').find(n => !n.endsWith('.bz2'));
cpSync(join('.cache/models', model), join(work, 'data/models', model), {recursive: true});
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
const user = {username: 'voicetest', password: 'voice-test-pass-1'};
await api('/auth/register', user);
const {code} = await api('/devices/pair-code');
const claim = await fetch(`${base}/api/devices/claim`, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({code, host: {hostname: 'voice-e2e', platform: 'darwin', bridgeVersion: '0.3.0'}})}).then(r => r.json());

const esbuild = execFileSync('find', ['node_modules/.pnpm', '-path', '*esbuild@*/node_modules/esbuild/bin/esbuild']).toString().split('\n')[0];
execFileSync(esbuild, ['scripts/p2p-harness.ts', '--bundle', '--platform=node', '--format=esm', `--outfile=${work}/harness.mjs`, '--log-level=warning', '--external:bufferutil', '--external:utf-8-validate', "--banner:js=import {createRequire as __cr} from 'node:module'; const require = __cr(import.meta.url);"]);
const out = run('node', [`${work}/harness.mjs`, `${base}/`, claim.token], {DSH_MOBILE_ASR_DIR: resolve('packages/bridge/dist'), DSH_MOBILE_HOME: join(work, 'home')}, 'device');

const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${resolve(wav)}`],
});
const ctx = await browser.newContext({viewport: {width: 390, height: 844}, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'zh-CN', permissions: ['microphone']});
await ctx.addCookies([{name: cookie.split('=')[0], value: cookie.split('=').slice(1).join('='), url: origin}]);
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', e => errors.push(String(e)));
await page.goto(`${base}/#/d/${claim.deviceId}`);
await page.click('text=直连测试会话', {timeout: 20000});
await page.waitForSelector('.msg-assistant', {timeout: 20000}).catch(async e => {
  await page.screenshot({path: `${outDir}/voice-0-failed.png`});
  console.log(out.join('\n'), await page.url());
  throw e;
});
const prompts = () => out.filter(l => l.includes('session/prompt'));

// 1) speak, watch text arrive, press 发送
let t0 = Date.now();
await page.click('button[aria-label="语音输入"]');
const phases = new Set();
let firstText = 0;
while (Date.now() - t0 < 30000) {
  const s = await page.$eval('.voice-status', el => el.textContent).catch(() => '');
  phases.add(s.replace(/\d+%/, 'N%'));
  const text = await page.$eval('.voice-text:not(.placeholder)', el => el.textContent).catch(() => '');
  if (text && !firstText) {
    firstText = Date.now() - t0;
    await page.screenshot({path: `${outDir}/voice-1-listening.png`});
  }
  if (text.length >= 12) break;
  await page.waitForTimeout(150);
}
console.log('phases seen:', [...phases].join(' → '));
console.log('first text after', firstText, 'ms');
await page.click('.voice-actions .btn.primary');
await page.waitForSelector('.voice-panel', {state: 'detached', timeout: 10000});
await page.waitForTimeout(800);
console.log('sent:', prompts().at(-1));
await page.screenshot({path: `${outDir}/voice-2-sent.png`});

// 2) 转为文字 puts it in the box
await page.click('button[aria-label="语音输入"]');
await page.waitForSelector('.voice-text:not(.placeholder)', {timeout: 20000});
await page.waitForTimeout(1500);
await page.click('text=转为文字');
await page.waitForSelector('.voice-panel', {state: 'detached', timeout: 10000});
console.log('filled box:', await page.inputValue('#composer'));
await page.fill('#composer', '');

// 3) auto-send after a pause
const before = prompts().length;
await page.click('button[aria-label="语音输入"]');
await page.check('text=停顿后自动发送');
t0 = Date.now();
await page.waitForSelector('.voice-panel', {state: 'detached', timeout: 40000});
await page.waitForTimeout(800);
console.log('auto-sent after', Date.now() - t0, 'ms:', prompts().slice(before).at(-1));

console.log('page errors', JSON.stringify(errors));
console.log(out.filter(l => l.includes('speech') || l.includes('model')).join('\n'));
await browser.close();
cleanup();
process.exit(0);
