// Runs the real bridge Tunnel (with werift P2P) against a local relay, with a fake DSH host that
// serves one workspace and session. Lets a real browser test the direct data channel end to end.
// Also answers voice input (mobile/asr) with the real recognizer when DSH_MOBILE_ASR_DIR points at
// packages/bridge/dist (see scripts/voice-e2e.mjs).
// usage: node <bundled harness> <relayBase> <deviceToken>
import {Tunnel} from '../packages/bridge/src/tunnel';
import {Identity} from '../packages/bridge/src/identity';

const [relayUrl, token] = process.argv.slice(2);
const now = Date.now();
const records = [
  {type: 'event', event: {type: 'turn/start', seq: 1, time: now - 60000, data: {turn: 1}}},
  {type: 'event', event: {type: 'user/message', seq: 2, time: now - 60000, data: {content: [{type: 'text', text: '直连测试：你好'}], source: {kind: 'user'}}}},
  {type: 'event', event: {type: 'assistant/message', seq: 3, time: now - 59000, data: {message: {content: [{type: 'text', text: '你好！这条回复经点对点通道送达。\n\n' + '长内容用于测试分片。'.repeat(4000)}]}, stream: [{type: 'text-chunks', texts: ['x'.repeat(50000)]}]}}},
  {type: 'event', event: {type: 'turn/end', seq: 4, time: now - 58000, data: {turn: 1, reason: {kind: 'completed'}}}},
];
let peers = 0;
const calls: string[] = [];
const ctx = {
  on: () => () => undefined,
  get(name: string): unknown {
    if (name === 'connection') return {createPeer: () => ({id: `peer${++peers}`, principal: {kind: 'owner'}, signal: new AbortController().signal, dispose() {}})};
    if (name === 'typertGateway')
      return {
        async dispatchRpc(endpoint: string, payload: any, _signal: AbortSignal, peer: {id: string}) {
          calls.push(`rpc ${endpoint} via ${peer.id}${endpoint === 'session/prompt' ? ` ${JSON.stringify((payload?.args ?? payload)?.request?.content)}` : ''}`);
          if (endpoint === 'session/list') return {ok: true, value: {items: [{sessionId: 's1', updatedAt: now, running: false, blank: false, agentAvailable: true, projections: {values: {title: '直连测试会话'}}}]}};
          return {ok: true, value: {records: [], hasMore: false, cursor: 0}};
        },
        async openWireStream(endpoint: string, _p: unknown, _u: unknown, peer: {id: string}, signal: AbortSignal) {
          calls.push(`open ${endpoint} via ${peer.id}`);
          async function* gen() {
            if (endpoint === 'workspace/follow') yield {type: 'baseline', value: {items: [{workspaceId: 'w1', path: '/tmp/demo', title: 'demo', sessionIds: ['s1']}], archivedSessionIds: [], pinnedSessionIds: []}};
            else if (endpoint === '$events') yield {type: 'ready', clientId: 'x', host: {home: '/'}};
            else if (endpoint === 'session/follow') yield {type: 'snapshot', header: {}, cursor: 4, records, hasMore: false, projections: {big: 'y'.repeat(10000)}};
            await new Promise(r => signal.addEventListener('abort', r, {once: true}));
          }
          return gen();
        },
      };
    return undefined;
  },
};
const tunnel = new Tunnel(ctx as never, {relayUrl: relayUrl!, token: token!, identity: new Identity(), log: m => console.log(m)});
tunnel.start();
setInterval(() => {
  if (calls.length) console.log('CALLS', JSON.stringify(calls.splice(0)));
}, 500);
// For tests: drop every direct link, as if the computer's network went away.
process.on('SIGUSR2', () => (tunnel as any).p2p.closeAll());
