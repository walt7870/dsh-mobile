// A scripted desktop for UI review: pairs with a local relay account and answers the DSH calls the
// app makes with a fixed workspace and one long conversation (folding, tools, markdown).
// usage: node scripts/fake-device.mjs <relayBase> <pairCode>
import WebSocket from 'ws';
const [base, code] = process.argv.slice(2);
const claim = await (await fetch(`${base}/api/devices/claim`, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({code, host: {hostname: 'demo-mac', platform: 'darwin', bridgeVersion: '0.1.0'}})})).json();
if (!claim.token) throw new Error(JSON.stringify(claim));
const now = Date.now();
const longAsk = Array.from({length: 14}, (_, i) => `${i + 1}. 第 ${i + 1} 条要求：把 data/ 下的销售表按区域汇总，检查异常值并在周报里说明原因。`).join('\n');
const answer = `## 本周销售周报

汇总完成，已写入 \`reports/w47.md\`。

### 关键数字
| 区域 | 销售额（万） | 环比 |
| --- | ---: | ---: |
| 华东 | 52.3 | +8.1% |
| 华南 | 31.7 | +4.6% |
| 华北 | 28.9 | +5.2% |
| 西部 | 15.5 | +6.9% |

### 异常值
1. **华东 11 月 19 日**：单日销售额 9.8 万，是平时的 3 倍，来自一笔大客户订单，已核实。
2. **西部 11 月 21 日**：退款 1.2 万，属于正常售后。

### 建议
- 华东大客户订单占比偏高，下周关注回款。
- 华南新品转化率 3.4%，高于均值，可以加大投放。
- 华北库存周转天数 41 天，建议清理滞销 SKU。

\`\`\`bash
python3 scripts/summary.py --week 47 --out reports/w47.md
\`\`\`

以上数据来自 \`data/sales-w47.csv\`，共 12,480 行。需要我把周报发到群里吗？`;
const ev = (seq, type, data) => ({type: 'event', event: {type, seq, time: now - 60000 + seq * 1000, data}});
const records = [
  ev(1, 'turn/start', {turn: 1}),
  ev(2, 'user/message', {content: [{type: 'text', text: `帮我整理本周周报，要求如下：\n${longAsk}`}], source: {kind: 'user'}}),
  ev(3, 'assistant/message', {message: {content: [{type: 'reasoning', text: '先读销售表，再按区域汇总。'}, {type: 'tool-call', id: 'c1', name: 'read', arguments: '{"path":"data/sales-w47.csv"}'}]}}),
  ev(4, 'tool/result', {message: {toolCallId: 'c1', content: [{type: 'text', text: 'region,date,amount\n华东,2026-11-17,51200\n…'}]}}),
  ev(5, 'assistant/message', {message: {content: [{type: 'tool-call', id: 'c2', name: 'bash', arguments: '{"command":"python3 scripts/summary.py --week 47"}'}]}}),
  ev(6, 'tool/result', {message: {toolCallId: 'c2', content: [{type: 'text', text: 'ok: 4 regions, 12480 rows'}]}}),
  ev(7, 'assistant/message', {message: {content: [{type: 'tool-call', id: 'c3', name: 'write', arguments: '{"path":"reports/w47.md"}'}]}}),
  ev(8, 'tool/result', {message: {toolCallId: 'c3', content: [{type: 'text', text: 'written'}]}}),
  ev(9, 'assistant/message', {message: {content: [{type: 'text', text: answer}]}}),
  ev(10, 'turn/end', {turn: 1, reason: {kind: 'completed'}}),
  ev(11, 'turn/start', {turn: 2}),
  ev(12, 'user/message', {content: [{type: 'text', text: '先不用发，谢谢'}], source: {kind: 'user'}}),
  ev(13, 'assistant/message', {message: {content: [{type: 'text', text: '好的，周报留在 reports/w47.md，需要时告诉我。'}]}}),
  ev(14, 'turn/end', {turn: 2, reason: {kind: 'completed'}}),
];
const sessions = [
  {sessionId: 's1', updatedAt: now - 60000, running: false, blank: false, agentAvailable: true, projections: {values: {title: '整理本周销售周报'}}},
  {sessionId: 's2', updatedAt: now - 3600_000 * 5, running: true, blank: false, agentAvailable: true, projections: {values: {title: '重构登录模块并补充单元测试，覆盖邮箱验证和飞书登录的异常分支'}}},
  {sessionId: 's3', updatedAt: now - 86400_000 * 2, running: false, blank: false, agentAvailable: true, projections: {values: {title: '分析 11 月用户留存'}}},
  {sessionId: 's4', updatedAt: now - 86400_000 * 9, running: false, blank: false, agentAvailable: true, projections: {values: {title: '部署文档整理'}}},
  ...['竞品价格监控脚本', '季度预算表核对', '客户反馈分类', '销售数据清洗', '周会纪要整理'].map((title, i) => ({sessionId: `s${5 + i}`, updatedAt: now - 86400_000 * (3 + i), running: false, blank: false, agentAvailable: true, projections: {values: {title}}})),
  {sessionId: 's10', updatedAt: now - 86400_000 * 20, running: false, blank: false, agentAvailable: true, projections: {values: {title: '服务器巡检'}}},
];
const ws = new WebSocket(`${base.replace('http', 'ws')}/api/device`, 'dsh-mobile.v1', {headers: {authorization: `Bearer ${claim.token}`}});
const send = f => ws.send(JSON.stringify(f));
ws.on('open', () => console.log('fake device online', claim.deviceId));
ws.on('message', d => {
  const f = JSON.parse(String(d));
  if (f.t === 'rpc') {
    const value = f.endpoint === 'session/list' ? {items: sessions} : f.endpoint === 'session/events' ? {records: [], hasMore: false, cursor: 0} : {accepted: true};
    send({t: 'rpc.result', c: f.c, id: f.id, result: {ok: true, value}});
  } else if (f.t === 'open') {
    if (f.endpoint === 'workspace/follow') send({t: 'item', c: f.c, sid: f.sid, value: {type: 'baseline', value: {items: [{workspaceId: 'w1', path: '/Users/me/sales', title: 'sales-report', sessionIds: ['s1', 's2', 's3', 's5', 's6', 's7', 's8', 's9']}, {workspaceId: 'w2', path: '/Users/me/ops', title: 'ops', sessionIds: ['s4', 's10']}], archivedSessionIds: [], pinnedSessionIds: ['s2']}}});
    else if (f.endpoint === '$events') send({t: 'item', c: f.c, sid: f.sid, value: {type: 'ready', clientId: 'x', host: {home: '/Users/me'}}});
    else if (f.endpoint === 'session/follow') send({t: 'item', c: f.c, sid: f.sid, value: {type: 'snapshot', header: {}, cursor: 14, records, hasMore: false, projections: {}}});
  }
});
