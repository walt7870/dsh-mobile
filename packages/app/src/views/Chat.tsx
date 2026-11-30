import {ConnectionBadge} from '../components/Connection';
import {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'preact/hooks';
import type {ComponentChildren, VNode} from 'preact';
import {ArrowDown, ArrowUp, Check, ChevronDown, ChevronRight, ChevronUp, CircleAlert, CircleSlash, LoaderCircle, ShieldQuestion, Square, Volume2} from 'lucide-preact';
import {streamedKeys, Transcript, toolSummary, type Item} from '../lib/transcript';
import {RemoteError, type StreamHandle} from '../lib/link';
import type {Desktop, Interaction, QuestionRequest} from '../lib/desktop';
import {go} from '../lib/router';
import {Markdown} from '../components/Markdown';
import {Alert, CenterState, Spinner, TopBar} from '../components/ui';
import {MicButton, VoicePanel, voicePrefs} from '../components/VoicePanel';
import {isSpeaking, onSpeaking, speak, stopSpeaking} from '../lib/speech';
import {statusText, useDesktop} from './Sessions';

type FollowState = 'opening' | 'live' | 'waiting' | 'error' | 'missing';

const transcripts = new Map<string, Transcript>();
function transcriptFor(key: string): Transcript {
  let t = transcripts.get(key);
  if (!t) {
    t = new Transcript();
    transcripts.set(key, t);
    // Keep the most recent few sessions only.
    if (transcripts.size > 12) transcripts.delete(transcripts.keys().next().value!);
  }
  return t;
}

function uuid(): string {
  return crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export function Chat(props: {deviceId: string; sessionId: string}) {
  const desktop = useDesktop(props.deviceId);
  // Reopening a session shows the last content at once; the follow stream then refreshes it.
  const transcript = useMemo(() => transcriptFor(`${props.deviceId}/${props.sessionId}`), [props.deviceId, props.sessionId]);
  const [version, setVersion] = useState(0);
  const bump = useCallback(() => setVersion(v => v + 1), []);
  const [follow, setFollow] = useState<FollowState>('opening');
  const [followError, setFollowError] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState<string | null>(null);
  const stream = useRef<StreamHandle | null>(null);
  const online = desktop.status === 'online';

  // ---- follow the session; reopen whenever the desktop comes back ----
  useEffect(() => {
    if (!online) {
      stream.current?.close();
      stream.current = null;
      setFollow(f => (f === 'missing' ? f : 'waiting'));
      return;
    }
    let disposed = false;
    let retry: number | undefined;
    const open = () => {
      setFollow('opening');
      stream.current = desktop.link.stream(
        'session/follow',
        {
          request: {
            address: {kind: 'session', sessionId: props.sessionId},
            assistantStream: true,
            turnWindow: {minMessages: 20, minTurns: 2},
          },
        },
        item => {
          const frame = item as any;
          if (frame?.type === 'snapshot') {
            transcript.applySnapshot(frame);
            setFollow('live');
            setFollowError(null);
          } else transcript.applyFrame(frame);
          bump();
        },
        error => {
          if (disposed) return;
          stream.current = null;
          if (error?.code === 'session/not-found') {
            setFollow('missing');
            return;
          }
          if (error?.code === 'link/transport') return; // reopened on the new path by the effect
          if (error && error.code.startsWith('link/')) {
            setFollow('waiting');
            return;
          }
          setFollow('error');
          setFollowError(error?.message ?? '会话连接已结束');
          retry = window.setTimeout(open, 3000);
        }
      );
    };
    open();
    return () => {
      disposed = true;
      clearTimeout(retry);
      stream.current?.close();
      stream.current = null;
    };
  }, [online, props.sessionId, desktop.link.transportVersion]);

  const loadOlder = async () => {
    if (loadingOlder || !Number.isFinite(transcript.firstSeq)) return;
    setLoadingOlder(true);
    setOlderError(null);
    const scroller = scrollRef.current;
    const fromBottom = scroller ? scroller.scrollHeight - scroller.scrollTop : 0;
    try {
      const page = await desktop.link.rpc<any>('session/events', {
        request: {address: {kind: 'session', sessionId: props.sessionId}, beforeSeq: transcript.firstSeq, turnWindow: {minMessages: 30, minTurns: 2}},
      });
      transcript.prepend(page);
      bump();
      requestAnimationFrame(() => {
        if (scroller) scroller.scrollTop = scroller.scrollHeight - fromBottom;
      });
    } catch (e) {
      setOlderError(e instanceof Error ? e.message : '加载失败');
    } finally {
      setLoadingOlder(false);
    }
  };

  // ---- scrolling: follow the bottom unless the reader scrolled up ----
  const scrollRef = useRef<HTMLDivElement>(null);
  const [stick, setStick] = useState(true);
  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    setStick(el.scrollHeight - el.scrollTop - el.clientHeight < 80);
  };
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && stick) el.scrollTop = el.scrollHeight;
  }, [version, stick]);
  const toBottom = () => {
    const el = scrollRef.current;
    if (el) el.scrollTo({top: el.scrollHeight, behavior: 'smooth'});
    setStick(true);
  };

  const row = desktop.sessions.get(props.sessionId);
  const running = row?.running ?? transcript.running;

  // ---- read the reply aloud after a message sent by voice ----
  const readAfter = useRef<{known: Set<string>; sawRun: boolean} | null>(null);
  const [speaking, setSpeakingState] = useState(isSpeaking());
  useEffect(() => onSpeaking(setSpeakingState), []);
  useEffect(() => () => stopSpeaking(), [props.sessionId]);
  useEffect(() => {
    const wait = readAfter.current;
    if (!wait) return;
    if (running) {
      wait.sawRun = true;
      return;
    }
    if (!wait.sawRun) return;
    readAfter.current = null;
    const reply = transcript
      .items()
      .filter((i): i is Extract<Item, {kind: 'assistant'}> => i.kind === 'assistant' && !wait.known.has(i.key))
      .pop();
    const text = reply?.blocks.filter(b => b.type === 'text').map(b => b.text).join('\n\n');
    if (text) speak(text);
  }, [running, version]);
  const interactions = desktop.interactionsFor(props.sessionId);
  const items = transcript.items();
  const title = row?.title ?? '会话';

  return (
    <div class="chat">
      <TopBar
        title={title}
        onBack={() => go({name: 'sessions', deviceId: props.deviceId})}
        sub={
          <>
            <span class={`dot ${running ? 'busy' : online ? 'on' : ''}`} />
            <span class="sub-text">{!online ? statusText(desktop) : running ? '正在运行' : folderOf(desktop, props.sessionId) ?? (desktop.link.device?.name ?? '电脑')}</span>
            <ConnectionBadge link={desktop.link} />
          </>
        }
      />
      {!online && follow !== 'missing' ? (
        <div class="offline-bar" role="status">
          <span class="grow">{statusText(desktop)}{items.length ? '，显示的是断开前的内容' : ''}</span>
          {desktop.status === 'offline' ? (
            <button class="btn small" onClick={() => desktop.link.reconnect()}>
              重连
            </button>
          ) : desktop.status === 'key-changed' || desktop.status === 'not-trusted' ? (
            <a class="btn small" href={`#/d/${encodeURIComponent(props.deviceId)}`}>
              查看
            </a>
          ) : null}
        </div>
      ) : null}
      <div class="transcript" ref={scrollRef} onScroll={onScroll}>
        <div class="transcript-inner">
          {follow === 'missing' ? (
            <CenterState title="会话不存在" action={<a class="btn" href={`#/d/${encodeURIComponent(props.deviceId)}`}>返回会话列表</a>}>
              它可能已在电脑上删除。
            </CenterState>
          ) : follow === 'opening' && items.length === 0 ? (
            <ChatSkeleton />
          ) : (
            <>
              {follow === 'error' && followError ? <Alert tone="error">{followError}，正在重试。</Alert> : null}
              {transcript.hasMore ? (
                <div class="load-more">
                  {olderError ? <span class="muted">{olderError} · </span> : null}
                  <button class="btn small" onClick={() => void loadOlder()} disabled={loadingOlder || !online}>
                    {loadingOlder ? '正在加载…' : olderError ? '重试' : '加载更早的消息'}
                  </button>
                </div>
              ) : null}
              {items.length === 0 && follow === 'live' ? <div class="chat-empty">还没有消息。发一条消息开始吧。</div> : null}
              <ItemList items={items} running={running} />
            </>
          )}
        </div>
      </div>
      <div class="composer-wrap">
        {!stick ? (
          <button class="btn jump" onClick={toBottom}>
            <ArrowDown size={16} />
            回到最新
          </button>
        ) : null}
        {interactions.map(i => (
          <InteractionCard key={i.eventId} desktop={desktop} interaction={i} />
        ))}
        <Composer
          key={props.sessionId}
          desktop={desktop}
          sessionId={props.sessionId}
          running={running}
          disabled={!online || follow === 'missing'}
          speaking={speaking}
          onSent={(requestId, text, viaVoice) => {
            if (viaVoice && voicePrefs().readAloud) {
              readAfter.current = {known: new Set(transcript.items().filter(i => i.kind === 'assistant').map(i => i.key)), sawRun: false};
            }
            transcript.addPending(requestId, text);
            setStick(true);
            bump();
          }}
          onFailed={requestId => {
            transcript.dropPending(requestId);
            bump();
          }}
        />
      </div>
    </div>
  );
}

// ---------- transcript items ----------

/** Messages the reader expanded, kept across re-renders and visits within this page load. */
const expanded = new Set<string>();

/**
 * Clamp long content to `max` pixels with a fade and a toggle. Measures the real content, so
 * short messages are untouched; live (streaming) content is never folded.
 */
function Foldable(props: {id: string; max: number; live?: boolean; children: ComponentChildren}) {
  const inner = useRef<HTMLDivElement>(null);
  const outer = useRef<HTMLDivElement>(null);
  const [tall, setTall] = useState(false);
  const [open, setOpen] = useState(expanded.has(props.id) || streamedKeys.has(props.id));
  useLayoutEffect(() => {
    const el = inner.current;
    if (!el || props.live) return;
    const check = () => setTall(el.scrollHeight > props.max + 60);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [props.live, props.max]);
  const folded = tall && !open && !props.live;
  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next) expanded.add(props.id);
    else {
      expanded.delete(props.id);
      requestAnimationFrame(() => outer.current?.scrollIntoView({block: 'nearest'}));
    }
  };
  return (
    <div ref={outer} class={`fold ${folded ? 'folded' : ''}`}>
      <div ref={inner} class="fold-body" style={folded ? {maxHeight: `${props.max}px`} : undefined}>
        {props.children}
      </div>
      {tall && !props.live ? (
        <button class="fold-toggle" onClick={toggle} aria-expanded={!folded}>
          {folded ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
          {folded ? '展开全文' : '收起'}
        </button>
      ) : null}
    </div>
  );
}

type WorkItem = Extract<Item, {kind: 'tool'}> | Extract<Item, {kind: 'assistant'}>;

/** Steps the agent took between user-visible answers: tool calls and thinking-only messages. */
function isWork(item: Item): boolean {
  return item.kind === 'tool' || (item.kind === 'assistant' && item.blocks.every(b => b.type === 'reasoning'));
}

function folderOf(desktop: Desktop, sessionId: string): string | undefined {
  return desktop.workspaces.find(w => w.sessionIds.includes(sessionId))?.title;
}

const GAP_FOR_TIME_MS = 5 * 60_000;

function timeLabel(time: number): string {
  const d = new Date(time);
  const now = new Date();
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (d.toDateString() === now.toDateString()) return hm;
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return `昨天 ${hm}`;
  return `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
}

function ItemList(props: {items: Item[]; running: boolean}) {
  const out: VNode[] = [];
  let run: WorkItem[] = [];
  let lastTime = 0;
  const lastIndex = props.items.length - 1;
  const flush = (atEnd: boolean) => {
    if (run.length === 0) return;
    out.push(<WorkRun key={`w-${run[0]!.key}`} items={run} active={atEnd && props.running} />);
    run = [];
  };
  props.items.forEach((item, index) => {
    if (isWork(item)) {
      run.push(item as WorkItem);
      if (index === lastIndex) flush(true);
      return;
    }
    flush(false);
    if (item.kind === 'user' && !item.pending && item.time - lastTime > GAP_FOR_TIME_MS) {
      out.push(
        <div key={`t-${item.key}`} class="time-sep">
          <span>{timeLabel(item.time)}</span>
        </div>
      );
    }
    if (!('pending' in item && item.pending)) lastTime = item.time;
    switch (item.kind) {
      case 'user':
        out.push(
          <div key={item.key} class={`msg-user ${item.pending ? 'pending' : ''}`}>
            <Foldable id={item.key} max={176}>
              {item.text}
            </Foldable>
            {item.attachments ? <span class="attach">附件 {item.attachments} 个</span> : null}
            {item.pending ? <span class="msg-sending">发送中…</span> : null}
          </div>
        );
        break;
      case 'assistant':
        out.push(<AssistantMessage key={item.key} item={item} />);
        break;
      case 'command':
        out.push(
          <div key={item.key} class="cmd-line">
            <b>/{item.name}</b> {item.args}
            {item.status === 'running' ? <span class="muted"> · 运行中</span> : null}
            {item.text ? (
              <Foldable id={item.key} max={96}>
                <div class="out">{item.text}</div>
              </Foldable>
            ) : null}
          </div>
        );
        break;
      case 'notice':
        out.push(
          <div key={item.key} class={`notice ${item.tone === 'error' ? 'error' : item.tone === 'warn' ? 'warn' : ''}`}>
            {item.text}
          </div>
        );
        break;
    }
  });
  return <>{out}</>;
}

/**
 * The steps the agent took between answers. A finished run folds into one line; the run that
 * is still going shows its latest step so the reader can follow along.
 */
function WorkRun(props: {items: WorkItem[]; active: boolean}) {
  const [expanded, setExpanded] = useState(false);
  const items = props.items;
  const tools = items.filter(i => i.kind === 'tool');
  const failed = tools.filter(i => i.kind === 'tool' && i.status === 'error').length;
  const last = items[items.length - 1]!;
  const visible = expanded ? items : props.active ? [last] : [];
  const summary = props.active
    ? `正在执行 · 第 ${items.length} 步`
    : `执行了 ${items.length} 个步骤${tools.length ? ` · 调用工具 ${tools.length} 次` : ''}`;
  return (
    <div class={`work-run ${props.active ? 'active' : ''}`}>
      <button class="run-toggle" aria-expanded={expanded} onClick={() => setExpanded(e => !e)}>
        <span class="run-icon" aria-hidden="true">
          {props.active ? <LoaderCircle size={15} class="spin-icon" /> : failed ? <CircleAlert size={15} /> : <Check size={15} />}
        </span>
        <span class="run-summary">
          {summary}
          {failed ? <span class="run-failed"> · {failed} 次失败</span> : null}
        </span>
        <ChevronDown size={16} class={`run-chevron ${expanded ? 'open' : ''}`} />
      </button>
      {visible.length ? (
        <div class="tool-group">
          {visible.map(i => (i.kind === 'tool' ? <ToolRow key={i.key} tool={i} /> : <AssistantMessage key={i.key} item={i} />))}
        </div>
      ) : null}
    </div>
  );
}

function ChatSkeleton() {
  return (
    <div class="chat-skeleton" aria-busy="true" aria-label="正在打开会话">
      <span class="sk sk-bubble" />
      <span class="sk sk-line" />
      <span class="sk sk-line" />
      <span class="sk sk-line short" />
      <span class="sk sk-bubble right" />
      <span class="sk sk-line" />
      <span class="sk sk-line short" />
    </div>
  );
}

function AssistantMessage(props: {item: Extract<Item, {kind: 'assistant'}>}) {
  const {blocks, live} = props.item;
  const lastText = blocks.map(b => b.type).lastIndexOf('text');
  const hasText = lastText >= 0;
  const body = (
    <>
      {blocks.map((b, i) =>
        b.type === 'reasoning' ? (
          <details class="reasoning" key={i} open={live && i === blocks.length - 1}>
            <summary>
              <ChevronRight size={14} />
              {live && i === blocks.length - 1 ? '正在思考…' : '思考过程'}
            </summary>
            <Markdown text={b.text} />
          </details>
        ) : (
          <div key={i}>
            <Markdown text={b.text} />
            {live && i === lastText ? <span class="caret" aria-hidden="true" /> : null}
          </div>
        )
      )}
    </>
  );
  return (
    <div class="msg-assistant" aria-live={live ? 'polite' : undefined}>
      {hasText ? (
        <Foldable id={props.item.key} max={520} live={live}>
          {body}
        </Foldable>
      ) : (
        body
      )}
    </div>
  );
}

function ToolRow(props: {tool: Extract<Item, {kind: 'tool'}>}) {
  const t = props.tool;
  const summary = toolSummary(t.name, t.args);
  const state =
    t.status === 'running' ? (
      <span class="tool-state" aria-label="运行中">
        <LoaderCircle size={16} class="spin-icon" />
      </span>
    ) : t.status === 'error' ? (
      <span class="tool-state err" aria-label="失败">
        <CircleAlert size={16} />
      </span>
    ) : t.status === 'interrupted' ? (
      <span class="tool-state" aria-label="已中断">
        <CircleSlash size={16} />
      </span>
    ) : (
      <span class="tool-state ok" aria-label="完成">
        <Check size={16} />
      </span>
    );
  return (
    <details class="tool">
      <summary>
        {state}
        <span class="tool-name">{t.name}</span>
        <span class="tool-sum">{summary}</span>
      </summary>
      <div class="tool-body">
        {t.args && t.args !== '{}' ? (
          <>
            <h4>参数</h4>
            <pre>{prettyJson(t.args)}</pre>
          </>
        ) : null}
        {t.result !== undefined ? (
          <>
            <h4>{t.status === 'error' ? '错误' : '结果'}</h4>
            <pre>{t.result.length > 8000 ? `${t.result.slice(0, 8000)}\n…（共 ${t.result.length} 字，已截断）` : t.result || '（无输出）'}</pre>
          </>
        ) : t.status === 'running' ? (
          <p class="muted">正在运行…</p>
        ) : null}
      </div>
    </details>
  );
}

function prettyJson(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

// ---------- composer ----------

function Composer(props: {
  desktop: Desktop;
  sessionId: string;
  running: boolean;
  disabled: boolean;
  speaking: boolean;
  onSent: (requestId: string, text: string, viaVoice: boolean) => void;
  onFailed: (requestId: string) => void;
}) {
  const draftKey = `dshm:draft:${props.sessionId}`;
  const [text, setText] = useState(() => localStorage.getItem(draftKey) ?? '');
  const [mode, setMode] = useState<'queue' | 'steer'>('queue');
  const [sending, setSending] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [voice, setVoice] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (text) localStorage.setItem(draftKey, text);
    else localStorage.removeItem(draftKey);
  }, [text]);

  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, window.innerHeight * 0.4)}px`;
  }, [text]);

  useEffect(() => {
    if (props.disabled) setVoice(false);
  }, [props.disabled]);

  const send = async (spoken?: string) => {
    const value = (spoken ?? text).trim();
    if (!value) return;
    if (sending || props.disabled) {
      // still sending the previous one (or just went offline): keep what was said in the box
      if (spoken !== undefined) setText(current => (current.trim() ? `${current.trimEnd()} ${value}` : value));
      return;
    }
    const requestId = uuid();
    setSending(true);
    setError(null);
    if (spoken === undefined) setText('');
    props.onSent(requestId, value, spoken !== undefined);
    try {
      await props.desktop.link.rpc('session/prompt', {
        request: {
          requestId,
          sessionId: props.sessionId,
          mode: props.running ? mode : 'queue',
          content: [{type: 'text', text: value}],
          clientTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        },
      });
    } catch (e) {
      props.onFailed(requestId);
      setText(current => (current ? (spoken !== undefined ? `${current} ${value}` : current) : value));
      setError(`${e instanceof RemoteError || e instanceof Error ? e.message : '发送失败'}。消息已放回输入框。`);
    } finally {
      setSending(false);
    }
  };

  const stop = async () => {
    if (stopping) return;
    setStopping(true);
    setError(null);
    try {
      await props.desktop.link.rpc('session/cancel', {request: {sessionId: props.sessionId}});
    } catch (e) {
      setError(e instanceof Error ? e.message : '停止失败');
    } finally {
      setStopping(false);
    }
  };

  const canSend = text.trim().length > 0 && !sending && !props.disabled;

  return (
    <>
      {error ? (
        <div class="send-error" role="alert">
          {error}
        </div>
      ) : null}
      {voice ? (
        <VoicePanel
          link={props.desktop.link}
          running={props.running}
          onClose={() => setVoice(false)}
          onResult={(spoken, action) => {
            setVoice(false);
            if (action === 'send') void send(spoken);
            else {
              setText(current => (current.trim() ? `${current.trimEnd()} ${spoken}` : spoken));
              requestAnimationFrame(() => area.current?.focus());
            }
          }}
        />
      ) : (
      <div class="composer">
        <label class="visually-hidden" for="composer">
          消息
        </label>
        <textarea
          id="composer"
          ref={area}
          rows={1}
          value={text}
          placeholder={props.disabled ? '电脑连接后可发送' : props.running ? (mode === 'steer' ? '插话：本轮会参考这条消息' : '排队：本轮结束后发送') : '给 DSH 发消息'}
          onInput={e => setText(e.currentTarget.value)}
          onKeyDown={e => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              void send();
            }
          }}
        />
        <MicButton disabled={props.disabled} onClick={() => setVoice(true)} />
        {props.running && !canSend ? (
          <button class="send-btn stop-btn" onClick={() => void stop()} disabled={stopping || props.disabled} aria-label="停止本轮">
            {stopping ? <LoaderCircle size={18} class="spin-icon" /> : <Square size={16} fill="currentColor" />}
          </button>
        ) : (
          <button class="send-btn" onClick={() => void send()} disabled={!canSend} aria-label="发送">
            <ArrowUp size={20} />
          </button>
        )}
      </div>
      )}
      {props.speaking ? (
        <div class="composer-meta speaking-bar" role="status">
          <span>
            <Volume2 size={14} /> 正在朗读回复
          </span>
          <button class="link-btn" onClick={() => stopSpeaking()}>
            停止朗读
          </button>
        </div>
      ) : null}
      {props.running && !voice ? (
        <div class="composer-meta">
          <span>正在运行 · 新消息</span>
          <div class="mode-toggle" role="group" aria-label="运行中发送方式">
            <button aria-pressed={mode === 'queue'} onClick={() => setMode('queue')}>
              排队
            </button>
            <button aria-pressed={mode === 'steer'} onClick={() => setMode('steer')}>
              插话
            </button>
          </div>
          {canSend ? (
            <button class="link-btn" onClick={() => void stop()} disabled={stopping}>
              {stopping ? '正在停止…' : '停止本轮'}
            </button>
          ) : (
            <span />
          )}
        </div>
      ) : null}
    </>
  );
}

// ---------- approvals and questions ----------

function InteractionCard(props: {desktop: Desktop; interaction: Interaction}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const answer = async (value: unknown) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await props.desktop.answer(props.interaction, value);
    } catch (e) {
      setError(e instanceof Error ? e.message : '提交失败');
      setBusy(false);
    }
  };
  const i = props.interaction;
  if (i.kind === 'approval') {
    return (
      <div class="ask" role="alertdialog" aria-label="需要确认">
        <h4>
          <ShieldQuestion size={18} />
          需要你确认
        </h4>
        <p>{i.reason ?? `DSH 想运行 ${i.toolName}`}</p>
        {error ? <p style={{color: 'var(--danger)'}}>{error}</p> : null}
        <div class="actions">
          <button class="btn" disabled={busy} onClick={() => void answer('rejected')}>
            拒绝
          </button>
          <button class="btn primary" disabled={busy} onClick={() => void answer('allowed-once')}>
            允许一次
          </button>
        </div>
      </div>
    );
  }
  return <QuestionCard question={i} busy={busy} error={error} onAnswer={answer} />;
}

function QuestionCard(props: {question: QuestionRequest; busy: boolean; error: string | null; onAnswer: (value: unknown) => void}) {
  const qs = props.question.questions;
  const [selected, setSelected] = useState<Record<string, string[]>>({});
  const [custom, setCustom] = useState<Record<string, string>>({});
  const toggle = (id: string, label: string, multi: boolean) => {
    setSelected(s => {
      const cur = s[id] ?? [];
      return {...s, [id]: multi ? (cur.includes(label) ? cur.filter(x => x !== label) : [...cur, label]) : [label]};
    });
  };
  const complete = qs.every(q => (selected[q.id]?.length ?? 0) > 0 || (custom[q.id] ?? '').trim());
  const submit = () =>
    props.onAnswer({
      answers: qs.map(q => ({id: q.id, selected: selected[q.id] ?? [], ...((custom[q.id] ?? '').trim() ? {custom: custom[q.id]!.trim()} : {})})),
    });
  return (
    <div class="ask" role="dialog" aria-label="DSH 的提问">
      {qs.map(q => (
        <div key={q.id} style={{marginBottom: '10px'}}>
          <h4>
            <ShieldQuestion size={18} />
            {q.header ?? 'DSH 想问你'}
          </h4>
          <p>{q.question}</p>
          {q.detail ? <p class="muted">{q.detail}</p> : null}
          {(q.options ?? []).map(o => (
            <button key={o.label} class="opt" aria-pressed={(selected[q.id] ?? []).includes(o.label)} onClick={() => toggle(q.id, o.label, q.multiSelect === true)}>
              <span>
                {o.label}
                {o.description ? <small>{o.description}</small> : null}
              </span>
            </button>
          ))}
          <input
            class="input"
            placeholder="其他回答（可选）"
            aria-label="其他回答"
            value={custom[q.id] ?? ''}
            onInput={e => {
              const v = e.currentTarget.value;
              setCustom(c => ({...c, [q.id]: v}));
            }}
          />
        </div>
      ))}
      {props.error ? <p style={{color: 'var(--danger)'}}>{props.error}</p> : null}
      <div class="actions">
        <button class="btn" disabled={props.busy} onClick={() => props.onAnswer({answers: qs.map(q => ({id: q.id, selected: []}))})}>
          跳过
        </button>
        <button class="btn primary" disabled={props.busy || !complete} onClick={submit}>
          {props.busy ? '正在提交…' : '提交回答'}
        </button>
      </div>
    </div>
  );
}
