// Follow a session, send one prompt, print every live frame until turn/end.
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import WebSocket from 'ws';
const [jar, sessionId, text] = process.argv.slice(2);
const base = process.env.RELAY ?? 'http://127.0.0.1:18930/dsh';
const cookie = readFileSync(jar, 'utf8').split('\n').filter(l => l.includes('dshm_session')).map(l => l.split('\t')).map(p => `${p[5]}=${p[6]}`)[0];
const devices = await (await fetch(`${base}/api/devices`, {headers: {cookie}})).json();
const device = devices.devices.find(d => d.online);
const ws = new WebSocket(`${base.replace('http', 'ws')}/api/client?device=${device.id}`, 'dsh-mobile.v1', {headers: {cookie, origin: new URL(base).origin}});
const send = f => ws.send(JSON.stringify(f));
ws.on('message', d => {
  const f = JSON.parse(String(d));
  if (f.t === 'hello') {
    send({t: 'open', sid: 1, endpoint: 'session/follow', payload: {args: {request: {address: {kind: 'session', sessionId}, assistantStream: true, turnWindow: {minMessages: 1, minTurns: 1}}}}});
    send({t: 'open', sid: 2, endpoint: '$events', payload: {args: {}}});
    return;
  }
  if (f.t === 'item' && f.sid === 1 && f.value.type === 'snapshot') {
    console.log('snapshot cursor', f.value.cursor);
    send({t: 'rpc', id: 9, endpoint: 'session/prompt', payload: {args: {request: {requestId: randomUUID(), sessionId, mode: 'queue', content: [{type: 'text', text}], clientTimeZone: 'Asia/Shanghai'}}}});
    return;
  }
  const s = JSON.stringify(f);
  console.log(s.length > 400 ? s.slice(0, 400) + '…' : s);
  if (f.t === 'item' && f.value?.type === 'event' && f.value.event.type === 'turn/end') process.exit(0);
});
setTimeout(() => process.exit(1), 90000);
