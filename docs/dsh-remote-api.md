# DSH 0.2.x 内部接口笔记（插件侧）

从 DeepSeek Harness 0.2.2-rc.1 的 `app.asar`（`dsh/node_modules/@deepseek-ai/*`）读出并经真实桌面版验证。DSH 升级后先用 `scripts/probe.mjs` 复核。

## 插件拿到的服务

| ctx key | 用途 |
| --- | --- |
| `connection` | `createPeer({principal: {kind: 'owner'}, interactions: 'answer'})` 建一个进程内 Peer；`dispose()` 释放 |
| `typertGateway` | `dispatchRpc(endpoint, payload, signal, peer)` → `{ok, value}` / `{ok:false, error:{code,message,details}}`；`openWireStream(endpoint, payload, uplink, peer, signal, control, {maxBytes, frameOverheadBytes})` → AsyncIterable |
| `commands` | 注册斜杠命令 |

`payload` 固定是 `{args: {<参数名>: 值}}`，参数名就是方法签名里的形参名，必须完全一致（错了会报 `missing "<名字>"`）。

## 用到的端点

| 端点 | args | 说明 |
| --- | --- | --- |
| `session/list` | `{_request: {}}` | `items[]`：`sessionId, updatedAt, running, blank, cwd, agentAvailable, origin?, projections.values.{title, modelSelection, sessionListMetadata, …}` |
| `session/create` | `{request: {workspaceId}}` | → `{sessionId}` |
| `session/follow`（流） | `{request: {address: {kind:'session', sessionId}, assistantStream: true, turnWindow: {minMessages, minTurns}}}` | 首帧 `snapshot {header, cursor, records[], hasMore, projections, assistantStream}`，之后 `{type:'event', event}` 与 `{type:'assistant-stream', frame}` |
| `session/events` | `{request: {address, beforeSeq, turnWindow}}` | 更早的一页 `{records, hasMore, cursor}` |
| `session/prompt` | `{request: {requestId, sessionId, mode: 'queue'\|'steer', content: [{type:'text', text}], clientTimeZone}}` | `requestId` 回显为 `user/message.source.rpcId` |
| `session/cancel` | `{request: {sessionId}}` | 停止当前轮 |
| `workspace/follow`（流） | `{}` | `baseline {items[{workspaceId, path, title, sessionIds}], archivedSessionIds, pinnedSessionIds}` |
| `$events`（流） | `{}` | 首帧 `ready {clientId}`；`emit {event, args}`（`api-session/status\|activity\|added\|removed\|error`）；`waterfall {event, eventId, agentId, request}`；`cancel {eventId}` |
| `$events/result` | `{clientId, eventId, outcome: {kind:'result', value} \| {kind:'next'} \| {kind:'rejected', error}}` | 回答转发事件；先到的一端生效，其他端收到 `cancel` |

转发事件：

- `approval/request`：`request {toolName, callId?, reason?, displayReason?}`，回答 `'allowed-once'` 或 `'rejected'`。
- `user-questions/request`：`request {questions[{id, question, header?, detail?, options[{label, description?}], multiSelect?}], wait?: {callId}}`，回答 `{answers: [{id, selected: string[], custom?}]}`。

## 会话事件里给人看的部分

- `user/message`：只显示 `source.kind` 为 `user`（及 `user-rpc`、`retry`）的；`runtime-context`、`time-context`、`skill-catalog`、`user-approval` 是给模型的上下文。
- `assistant/message.data.message.content[]`：`text`、`reasoning`、`tool-call {id, name, arguments}`。
- `tool/result.data.message`：`toolCallId`、`content[]`、`isError`。
- `command/run {commandId, name, args}` / `command/done {commandId, kind, text}`。
- `turn/start` / `turn/end {reason.kind: completed|aborted|interrupted|error|max-tokens|blocked}`。
- 流式：`assistant-stream` 帧 `start {attemptId, startedAfterSeq}` → `chunk {chunk: block-start{index, blockType} | text-delta{index, text} | … | block-end{block}}` → `end {outcome: committed{seq} | abandoned}`；对应的持久 `assistant/message` 随后作为普通事件到达。
