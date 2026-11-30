/**
 * Voice input panel: replaces the message box while listening. Text recognized on the computer
 * appears as the person speaks; they then send it, put it in the message box to edit, or cancel.
 * With「停顿后自动发送」a pause of about a second sends it without touching the screen.
 */
import {useEffect, useRef, useState} from 'preact/hooks';
import {ArrowUp, CircleAlert, Download, LoaderCircle, Mic, RotateCcw, X} from 'lucide-preact';
import type {DeviceLink} from '../lib/link';
import {VoiceInput, type VoiceState} from '../lib/voice';
import {canSpeak, stopSpeaking} from '../lib/speech';
import {INSTALL_COMMAND} from '../lib/site';
import {APK_URL, CopyLine} from './Guide';

export type VoiceAction = 'send' | 'fill';

const AUTO_KEY = 'dshm:voice:auto';
const READ_KEY = 'dshm:voice:read';

export function voicePrefs(): {autoSend: boolean; readAloud: boolean} {
  return {autoSend: localStorage.getItem(AUTO_KEY) === '1', readAloud: localStorage.getItem(READ_KEY) === '1' && canSpeak()};
}

export function VoicePanel(props: {link: DeviceLink; running: boolean; onResult: (text: string, action: VoiceAction) => void; onClose: () => void}) {
  const [state, setState] = useState<VoiceState>({phase: 'starting', text: '', level: 0, seconds: 0});
  const [empty, setEmpty] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [autoSend, setAutoSend] = useState(() => voicePrefs().autoSend);
  const [readAloud, setReadAloud] = useState(() => voicePrefs().readAloud);
  const input = useRef<VoiceInput | null>(null);
  const autoRef = useRef(autoSend);
  autoRef.current = autoSend;
  const speakable = canSpeak();

  const complete = async (action: VoiceAction) => {
    const v = input.current;
    if (!v) return;
    try {
      const text = (await v.finish()).trim();
      if (input.current !== v) return;
      if (!text) {
        setEmpty(true);
        return;
      }
      input.current = null;
      props.onResult(text, action);
    } catch {
      // the error is shown from the input's state
    }
  };

  useEffect(() => {
    stopSpeaking(); // don't record our own read-aloud
    setEmpty(false);
    const v = new VoiceInput(props.link, setState, () => {
      if (autoRef.current) void complete('send');
    });
    input.current = v;
    void v.start();
    return () => {
      if (input.current === v) input.current = null;
      v.cancel();
    };
  }, [attempt]);

  const toggle = (key: string, value: boolean, set: (v: boolean) => void) => {
    localStorage.setItem(key, value ? '1' : '0');
    set(value);
  };

  const {phase, text, level, seconds, model, error} = state;
  const busy = phase === 'finishing';
  const listening = phase === 'listening' || phase === 'model' || phase === 'starting';
  const status =
    phase === 'starting'
      ? '正在打开麦克风…'
      : phase === 'model'
        ? `首次使用，电脑正在下载语音模型 · ${Math.round((model ?? 0) * 100)}%`
        : phase === 'finishing'
          ? '正在识别…'
          : phase === 'error'
            ? '语音输入不可用'
            : empty
              ? '没听清'
              : '正在听';

  return (
    <div class={`voice-panel ${phase === 'error' ? 'is-error' : ''}`} role="group" aria-label="语音输入">
      <div class="voice-head">
        {phase === 'error' || empty ? (
          <CircleAlert size={16} class={phase === 'error' ? 'voice-alert' : 'voice-muted'} />
        ) : busy || phase === 'starting' ? (
          <LoaderCircle size={16} class="spin-icon" />
        ) : (
          <span class="voice-dot" aria-hidden="true" />
        )}
        <span class="voice-status" role="status">
          {status}
        </span>
        {listening && phase !== 'starting' ? <span class="voice-time">{clock(seconds)}</span> : null}
        {listening ? <Level value={level} /> : null}
        <button class="icon-btn voice-close" onClick={props.onClose} aria-label="关闭语音输入">
          <X size={18} />
        </button>
      </div>
      {phase === 'model' ? (
        <div class="voice-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((model ?? 0) * 100)}>
          <span style={{width: `${Math.round((model ?? 0) * 100)}%`}} />
        </div>
      ) : null}

      {phase === 'error' && error ? (
        <VoiceErrorBody kind={error.kind} message={error.message} onRetry={() => setAttempt(a => a + 1)} />
      ) : (
        <>
          <p class={`voice-text ${text ? '' : 'placeholder'}`} aria-live="polite">
            {text || (empty ? '没有识别到文字，请靠近一点再说一次。' : phase === 'model' ? '可以先说，模型下载完会接着识别。' : props.running ? '说出补充或新的要求…' : '说出要让 DSH 做的事…')}
          </p>
          <div class="voice-actions">
            {empty ? (
              <button class="btn small" onClick={() => setAttempt(a => a + 1)}>
                <RotateCcw size={14} />
                再说一次
              </button>
            ) : (
              <button class="btn small ghost" onClick={props.onClose} disabled={busy}>
                取消
              </button>
            )}
            <span class="grow" />
            <button class="btn small" onClick={() => void complete('fill')} disabled={busy || empty || phase === 'starting'}>
              转为文字
            </button>
            <button class="btn small primary" onClick={() => void complete('send')} disabled={busy || empty || phase === 'starting'}>
              <ArrowUp size={15} />
              发送
            </button>
          </div>
        </>
      )}
      <div class="voice-options">
        <label>
          <input type="checkbox" checked={autoSend} onChange={e => toggle(AUTO_KEY, e.currentTarget.checked, setAutoSend)} />
          停顿后自动发送
        </label>
        {speakable ? (
          <label>
            <input type="checkbox" checked={readAloud} onChange={e => toggle(READ_KEY, e.currentTarget.checked, setReadAloud)} />
            朗读回复
          </label>
        ) : null}
      </div>
    </div>
  );
}

function VoiceErrorBody(props: {kind: string; message: string; onRetry: () => void}) {
  switch (props.kind) {
    case 'app-update':
      return (
        <div class="voice-error">
          <p>当前 App 版本不能使用麦克风，更新到 1.0.3 或以上即可。</p>
          <a class="btn small primary" href={APK_URL} download="DSH随行.apk">
            <Download size={14} />
            更新 App
          </a>
        </div>
      );
    case 'denied':
      return (
        <div class="voice-error">
          <p>没有麦克风权限。请在系统设置中允许「DSH 随行」（或当前浏览器）使用麦克风，然后重试。</p>
          <button class="btn small" onClick={props.onRetry}>
            <RotateCcw size={14} />
            重试
          </button>
        </div>
      );
    case 'desktop-update':
      return (
        <div class="voice-error">
          <p>电脑上的 DSH 随行插件版本较旧。在电脑终端运行下面的命令更新，DSH 会自动重启：</p>
          <CopyLine text={INSTALL_COMMAND} label="复制更新命令" />
        </div>
      );
    case 'unsupported':
    case 'no-mic':
      return (
        <div class="voice-error">
          <p>{props.kind === 'no-mic' ? '没有找到可用的麦克风。' : window.isSecureContext ? '这个浏览器不支持录音，请换用系统浏览器或 DSH 随行 App。' : '浏览器只允许 HTTPS 网页使用麦克风。请让管理员给这个服务器配置 HTTPS，文字功能不受影响。'}</p>
        </div>
      );
    default:
      return (
        <div class="voice-error">
          <p>{props.message}</p>
          <button class="btn small" onClick={props.onRetry}>
            <RotateCcw size={14} />
            重试
          </button>
        </div>
      );
  }
}

function Level(props: {value: number}) {
  const bars = [0.55, 0.85, 1, 0.7, 0.45];
  return (
    <span class="voice-level" aria-hidden="true">
      {bars.map((k, i) => (
        <span key={i} style={{transform: `scaleY(${Math.max(0.15, Math.min(1, props.value * k * 1.4))})`}} />
      ))}
    </span>
  );
}

function clock(seconds: number): string {
  const s = Math.floor(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function MicButton(props: {disabled: boolean; onClick: () => void}) {
  return (
    <button class="mic-btn" onClick={props.onClick} disabled={props.disabled} aria-label="语音输入">
      <Mic size={19} />
    </button>
  );
}
