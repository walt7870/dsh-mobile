import {describe, expect, it} from 'vitest';
import {Transcript} from '../packages/app/src/lib/transcript';

const ev = (seq: number, type: string, data: any) => ({type: 'event', event: {type, seq, time: seq * 1000, data}});

describe('transcript', () => {
  it('shows user text, hides injected context, pairs tool calls with results', () => {
    const t = new Transcript();
    t.applySnapshot({
      cursor: 6, hasMore: false,
      records: [
        ev(1, 'turn/start', {turn: 1}),
        ev(2, 'user/message', {content: [{type: 'text', text: '你好'}], source: {kind: 'user', rpcId: 'r1'}}),
        ev(3, 'user/message', {content: [{type: 'text', text: 'Current runtime context'}], source: {kind: 'runtime-context'}}),
        ev(4, 'assistant/message', {message: {content: [{type: 'reasoning', text: '想一想'}, {type: 'tool-call', id: 'c1', name: 'bash', arguments: '{"command":"ls"}'}]}}),
        ev(5, 'tool/result', {message: {toolCallId: 'c1', content: [{type: 'text', text: 'a.txt'}]}}),
        ev(6, 'assistant/message', {message: {content: [{type: 'text', text: '有一个文件'}]}}),
      ] as any,
    });
    const items = t.items();
    expect(items.map(i => i.kind)).toEqual(['user', 'assistant', 'tool', 'assistant']);
    expect(items[2]).toMatchObject({name: 'bash', status: 'done', result: 'a.txt'});
    expect(t.running).toBe(true);
  });

  it('streams live text, then replaces it with the durable message', () => {
    const t = new Transcript();
    t.applySnapshot({cursor: 1, hasMore: false, records: [ev(1, 'turn/start', {turn: 1})] as any});
    t.applyFrame({type: 'assistant-stream', frame: {type: 'start', attemptId: 'a', revision: 1, startedAfterSeq: 1}});
    t.applyFrame({type: 'assistant-stream', frame: {type: 'chunk', attemptId: 'a', chunk: {type: 'block-start', index: 0, blockType: 'text'}}});
    t.applyFrame({type: 'assistant-stream', frame: {type: 'chunk', attemptId: 'a', chunk: {type: 'text-delta', index: 0, text: '收'}}});
    t.applyFrame({type: 'assistant-stream', frame: {type: 'chunk', attemptId: 'a', chunk: {type: 'text-delta', index: 0, text: '到'}}});
    expect(t.items()).toMatchObject([{kind: 'assistant', live: true, blocks: [{type: 'text', text: '收到'}]}]);
    t.applyFrame({type: 'assistant-stream', frame: {type: 'end', attemptId: 'a', outcome: {kind: 'committed', eventType: 'assistant/message', seq: 2}}});
    expect(t.items()[0]).toMatchObject({live: true});
    t.applyFrame(ev(2, 'assistant/message', {message: {content: [{type: 'text', text: '收到'}]}}));
    t.applyFrame(ev(3, 'turn/end', {turn: 1, reason: {kind: 'completed'}}));
    expect(t.items()).toMatchObject([{kind: 'assistant', live: false}]);
    expect(t.running).toBe(false);
  });

  it('keeps a sent prompt as pending until its durable message arrives', () => {
    const t = new Transcript();
    t.applySnapshot({cursor: 0, hasMore: false, records: []});
    t.addPending('r9', '在吗');
    expect(t.items()).toMatchObject([{kind: 'user', pending: true, text: '在吗'}]);
    t.applyFrame(ev(1, 'user/message', {content: [{type: 'text', text: '在吗'}], source: {kind: 'user', rpcId: 'r9'}}));
    expect(t.items()).toMatchObject([{kind: 'user', text: '在吗'}]);
    expect(t.items()).toHaveLength(1);
  });

  it('marks unfinished tools interrupted and reports aborts', () => {
    const t = new Transcript();
    t.applySnapshot({
      cursor: 3, hasMore: true,
      records: [
        ev(1, 'assistant/message', {message: {content: [{type: 'tool-call', id: 'x', name: 'bash', arguments: '{}'}]}}),
        ev(2, 'turn/end', {turn: 1, reason: {kind: 'aborted'}}),
      ] as any,
    });
    expect(t.items()).toMatchObject([{kind: 'tool', status: 'interrupted'}, {kind: 'notice', text: '已停止'}]);
    expect(t.hasMore).toBe(true);
  });
});

import {slimEventsPage, slimFollowItem} from '../packages/protocol/src/index';

describe('slimming', () => {
  it('drops events the phone never shows and the duplicated stream, keeps what it renders', () => {
    const page = {
      hasMore: false,
      cursor: 5,
      records: [
        ev(1, 'request/header', {header: {tools: ['x'.repeat(5000)]}}),
        ev(2, 'user/message', {content: [{type: 'text', text: 'hi'}], source: {kind: 'user'}}),
        ev(3, 'assistant/message', {message: {content: [{type: 'text', text: 'ok'}], source: {kind: 'model', model: 'm', replayState: {big: 'y'.repeat(3000)}}}, stream: [{type: 'text-chunks', texts: ['ok']}], usage: {}}),
        ev(4, 'tool/result', {message: {toolCallId: 'c', content: [{type: 'text', text: 'z'.repeat(20000)}]}}),
        ev(5, 'job/settled', {}),
      ],
    };
    const slim = slimEventsPage(page);
    expect(slim.records.map((r: any) => r.event.type)).toEqual(['user/message', 'assistant/message', 'tool/result']);
    expect(slim.records[1].event.data.stream).toBeUndefined();
    expect(slim.records[1].event.data.message.source).toEqual({kind: 'model', model: 'm'});
    expect(slim.records[2].event.data.message.content[0].text.length).toBeLessThan(8100);
    expect(slimFollowItem({type: 'event', event: {type: 'step/start', seq: 9, time: 0, data: {}}})).toBeNull();
    expect(slimFollowItem({type: 'snapshot', projections: {big: 1}, records: [], cursor: 0, hasMore: false})).not.toHaveProperty('projections');
  });
});

import {Reassembler, fragment, FRAGMENT_CHARS} from '../packages/protocol/src/index';

describe('data channel fragments', () => {
  it('splits long frames and joins them back, passing short ones through', () => {
    const long = JSON.stringify({t: 'item', sid: 1, value: 'x'.repeat(FRAGMENT_CHARS * 2 + 5)});
    const parts = fragment(long);
    expect(parts.length).toBe(3);
    const r = new Reassembler();
    expect(r.push(parts[2]!)).toBeNull();
    expect(r.push(parts[0]!)).toBeNull();
    expect(r.push(parts[1]!)).toBe(long);
    expect(r.push('{"t":"pong"}')).toBe('{"t":"pong"}');
  });
});
