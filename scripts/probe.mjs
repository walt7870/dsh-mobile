// Probe a paired desktop DSH through the relay, like the phone does.
// usage: node scripts/probe.mjs <cookieJar> rpc <endpoint> '<argsJSON>' | stream <endpoint> '<argsJSON>' [maxItems]
import {readFileSync} from 'node:fs';
import WebSocket from 'ws';
const [jar, kind, endpoint, argsJson = '{}', max = '5'] = process.argv.slice(2);
const base = process.env.RELAY ?? 'http://127.0.0.1:18930/dsh';
const cookie = readFileSync(jar, 'utf8').split('\n').filter(l => l.includes('dshm_session')).map(l => l.split('\t')).map(p => `${p[5]}=${p[6]}`)[0];
const devices = await (await fetch(`${base}/api/devices`, {headers: {cookie}})).json();
const device = devices.devices.find(d => d.online) ?? devices.devices[0];
const ws = new WebSocket(`${base.replace('http', 'ws')}/api/client?device=${device.id}`, 'dsh-mobile.v1', {headers: {cookie, origin: new URL(base).origin}});
const payload = {args: JSON.parse(argsJson)};
let n = 0;
ws.on('message', d => {
  const f = JSON.parse(String(d));
  if (f.t === 'hello') {
    if (kind === 'rpc') ws.send(JSON.stringify({t: 'rpc', id: 1, endpoint, payload}));
    else ws.send(JSON.stringify({t: 'open', sid: 1, endpoint, payload}));
    return;
  }
  const out = JSON.stringify(f, null, 1);
  console.log(process.env.FULL || out.length <= 6000 ? out : out.slice(0, 6000) + `\n…(${out.length} chars)`);
  if (f.t === 'rpc.result' || f.t === 'end' || f.t === 'error' || (f.t === 'item' && ++n >= Number(max))) process.exit(0);
});
setTimeout(() => { console.log('timeout'); process.exit(1); }, Number(process.env.WAIT ?? 15000));
