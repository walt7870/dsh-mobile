// The plugin's side of end-to-end encryption, against a hand-driven phone over a stub relay.
import {afterEach, describe, expect, it} from 'vitest';
import {mkdtempSync, statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import type {AddressInfo} from 'node:net';
import {WebSocketServer, type WebSocket} from 'ws';
import {Tunnel} from '../packages/bridge/src/tunnel';
import {Identity, codeOf} from '../packages/bridge/src/identity';
import {Handshake, SecureChannel, fromBase64, keyPair, prologue, toBase64, type KeyPair} from '../packages/protocol/src/e2e';

const cleanup: (() => void)[] = [];
afterEach(() => cleanup.splice(0).forEach(f => f()));

async function setup() {
  const path = join(mkdtempSync(join(tmpdir(), 'dshm-id-')), 'identity.json');
  const identity = new Identity(path);
  const frames: any[] = [];
  const waiters: (() => void)[] = [];
  const wss = new WebSocketServer({port: 0, host: '127.0.0.1', handleProtocols: () => 'dsh-mobile.v1'});
  const socket = new Promise<WebSocket>(r => wss.once('connection', ws => {
    ws.on('message', d => {
      frames.push(JSON.parse(String(d)));
      waiters.splice(0).forEach(w => w());
    });
    r(ws);
  }));
  await new Promise<void>(r => wss.once('listening', () => r()));
  const ctx = {
    get: (name: string) =>
      name === 'connection'
        ? {createPeer: () => ({dispose() {}})}
        : {
            dispatchRpc: async (endpoint: string) => ({ok: true, value: endpoint}),
            async openWireStream(_e: string, _p: unknown, _u: unknown, _peer: unknown, signal: AbortSignal) {
              return (async function* () {
                for (let i = 0; !signal.aborted; i++) {
                  yield {i};
                  await new Promise(r => setTimeout(r, 10));
                }
              })();
            },
          },
  };
  const tunnel = new Tunnel(ctx as never, {relayUrl: `http://127.0.0.1:${(wss.address() as AddressInfo).port}/`, token: 't', identity, log: () => undefined});
  tunnel.start();
  const ws = await socket;
  cleanup.push(() => void tunnel.stop(), () => wss.close());
  const send = (f: unknown) => ws.send(JSON.stringify(f));
  const next = async (pred: (f: any) => boolean): Promise<any> => {
    for (;;) {
      const i = frames.findIndex(pred);
      if (i >= 0) return frames.splice(0, i + 1).at(-1);
      await new Promise<void>((r, j) => {
        const t = setTimeout(() => j(new Error('timeout')), 2000);
        waiters.push(() => (clearTimeout(t), r()));
      });
    }
  };
  send({t: 'welcome', deviceId: 'd_1', deviceName: 'pc'});
  const connect = async (c: string, keys: KeyPair) => {
    const hs = new Handshake(true, keys, prologue('d_1'));
    send({t: 'e2e.hs', c, n: 1, d: toBase64(hs.write1())});
    hs.read2(fromBase64((await next(f => f.t === 'e2e.hs' && f.c === c)).d));
    expect(hs.remoteStatic).toEqual(identity.keys.public);
    send({t: 'e2e.hs', c, n: 3, d: toBase64(hs.write3(Buffer.from('{"name":"test"}')))});
    const ch = new SecureChannel(hs, 'phone');
    const open = async () => ch.open((await next(f => f.t === 'e2e' && f.c === c)).d) as any;
    return {ch, open, verdict: (await open()).t as string, call: (f: unknown) => send({t: 'e2e', c, d: ch.seal(f)})};
  };
  const opened = (c: string) => send({t: 'client.open', c, user: {username: 'bob'}});
  return {identity, path, tunnel, send, next, frames, connect, opened};
}
const quiet = (ms = 150) => new Promise(r => setTimeout(r, ms));

describe('plugin end-to-end encryption', () => {
  it('answers sealed calls sealed, and ignores plain ones on an encrypted connection', async () => {
    const t = await setup();
    t.opened('c1');
    const phone = await t.connect('c1', keyPair());
    expect(phone.verdict).toBe('e2e.ready');
    phone.call({t: 'rpc', id: 1, endpoint: 'session/list', payload: {}});
    expect(await phone.open()).toEqual({t: 'rpc.result', id: 1, result: {ok: true, value: 'session/list'}});
    t.send({t: 'rpc', c: 'c1', id: 2, endpoint: 'session/list', payload: {}});
    await quiet();
    expect(t.frames.some(f => f.t === 'rpc.result')).toBe(false);
    expect(statSync(t.path).mode & 0o777).toBe(0o600);
  });

  it('never falls back to plain text when the relay tampers with a frame', async () => {
    const t = await setup();
    t.opened('c1');
    const phone = await t.connect('c1', keyPair());
    phone.call({t: 'open', sid: 5, endpoint: 'session/follow', payload: {}});
    await phone.open();
    t.send({t: 'e2e', c: 'c1', d: toBase64(new Uint8Array(40))});
    await t.next(f => f.t === 'e2e.reset');
    t.send({t: 'rpc', c: 'c1', id: 9, endpoint: 'session/list', payload: {}});
    await quiet();
    expect(t.frames.filter(f => f.t !== 'e2e.reset')).toEqual([]);
    // and a new handshake works
    expect((await t.connect('c1', keyPair())).verdict).toBe('e2e.ready');
  });

  it('serves unencrypted pages only while unlocked', async () => {
    const t = await setup();
    t.opened('c1');
    t.send({t: 'rpc', c: 'c1', id: 1, endpoint: 'session/list', payload: {}});
    expect((await t.next(f => f.t === 'rpc.result')).result.ok).toBe(true);
    t.identity.lock();
    t.send({t: 'rpc', c: 'c1', id: 2, endpoint: 'session/list', payload: {}});
    expect((await t.next(f => f.t === 'rpc.result' && f.id === 2)).result.error.code).toBe('bridge/locked');
  });

  it('lock refuses unknown phones until allowed, and remove takes effect at once', async () => {
    const t = await setup();
    const known = keyPair(), other = keyPair();
    t.opened('c1');
    await t.connect('c1', known);
    expect(t.identity.lock()).toHaveLength(1);
    t.opened('c2');
    const refused = await t.connect('c2', other);
    expect(refused.verdict).toBe('e2e.denied');
    refused.call({t: 'rpc', id: 1, endpoint: 'session/list', payload: {}});
    t.send({t: 'p2p.offer', c: 'c2', sdp: 'x', iceServers: []});
    await quiet();
    expect(t.frames.filter(f => f.c === 'c2')).toEqual([]);
    expect(t.identity.allow('WRONG-CODES')).toBeUndefined();
    const code = codeOf(Buffer.from(other.public).toString('hex'));
    expect(t.identity.allow(code.toLowerCase())?.name).toBe('test');
    expect((await t.connect('c2', other)).verdict).toBe('e2e.ready');
    expect(new Identity(t.path).phones).toHaveLength(2); // saved
    t.identity.remove(code);
    await t.tunnel.recheckPhones();
    expect((await t.next(f => f.t === 'e2e.reset' && f.c === 'c2')).t).toBe('e2e.reset');
    expect((await t.connect('c2', other)).verdict).toBe('e2e.denied');
    expect((await t.connect('c1', known)).verdict).toBe('e2e.ready');
  });
});
