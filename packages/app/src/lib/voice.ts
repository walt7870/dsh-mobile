/**
 * Voice input: the microphone is captured here, turned into 16 kHz 16-bit PCM and streamed to the
 * desktop, where the plugin recognizes it (`mobile/asr`, see the protocol). Text comes back while
 * the person is still speaking.
 */
import {ASR_ENDPOINT, ASR_MAX_SECONDS, ASR_SAMPLE_RATE, type AsrEvent} from '@dsh-mobile/protocol';
import {RemoteError, type DeviceLink, type StreamHandle} from './link';
import {olderThan, shellVersion} from '../components/Guide';

/** 200 ms of audio per frame. */
const CHUNK = ASR_SAMPLE_RATE / 5;

// Averages the input down to 16 kHz (a box filter is enough for speech recognition) and posts
// 200 ms Int16 chunks with their peak level.
const WORKLET = `
class DshmPcm extends AudioWorkletProcessor {
  constructor() { super(); this.ratio = sampleRate / ${ASR_SAMPLE_RATE}; this.acc = 0; this.sum = 0; this.n = 0; this.buf = new Int16Array(${CHUNK}); this.len = 0; this.peak = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    for (let i = 0; i < ch.length; i++) {
      this.sum += ch[i]; this.n++; this.acc += 1;
      if (this.acc < this.ratio) continue;
      this.acc -= this.ratio;
      const v = Math.max(-1, Math.min(1, this.sum / this.n));
      this.sum = 0; this.n = 0;
      this.buf[this.len++] = v < 0 ? v * 32768 : v * 32767;
      const a = v < 0 ? -v : v; if (a > this.peak) this.peak = a;
      if (this.len === this.buf.length) {
        this.port.postMessage({pcm: this.buf.buffer, peak: this.peak}, [this.buf.buffer]);
        this.buf = new Int16Array(${CHUNK}); this.len = 0; this.peak = 0;
      }
    }
    return true;
  }
}
registerProcessor('dshm-pcm', DshmPcm);
`;

export type VoiceFailure =
  | 'unsupported' // no microphone API here
  | 'app-update' // Android shell older than 1.0.3 cannot grant the microphone
  | 'denied' // the person or the system refused the microphone
  | 'no-mic'
  | 'desktop-update' // the plugin on the computer predates voice input
  | 'remote'; // recognition failed on the computer, or the link dropped

export class VoiceError extends Error {
  constructor(
    readonly kind: VoiceFailure,
    message: string
  ) {
    super(message);
  }
}

export function voiceSupported(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof (window.AudioContext ?? (window as any).webkitAudioContext) === 'function';
}

/** The Android shell grants the microphone from 1.0.3 on. */
export function shellNeedsUpdateForVoice(): boolean {
  const v = shellVersion();
  return v !== null && olderThan(v, '1.0.3');
}

class Recorder {
  private ctx: AudioContext | undefined;
  private media: MediaStream | undefined;
  private node: AudioNode | undefined;

  /** Call from the tap handler: the audio context must be created inside the gesture. */
  async start(onChunk: (pcm: Int16Array, peak: number) => void): Promise<void> {
    const Ctx = window.AudioContext ?? (window as any).webkitAudioContext;
    const ctx: AudioContext = new Ctx();
    this.ctx = ctx;
    const resumed = ctx.resume().catch(() => undefined);
    let media: MediaStream;
    try {
      media = await navigator.mediaDevices.getUserMedia({audio: {channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true}});
    } catch (error) {
      void ctx.close().catch(() => undefined);
      const name = (error as DOMException)?.name;
      if (name === 'NotFoundError' || name === 'OverconstrainedError') throw new VoiceError('no-mic', '没有找到麦克风');
      throw new VoiceError('denied', '没有麦克风权限');
    }
    this.media = media;
    await resumed;
    const source = ctx.createMediaStreamSource(media);
    if (ctx.audioWorklet) {
      const url = URL.createObjectURL(new Blob([WORKLET], {type: 'text/javascript'}));
      try {
        await ctx.audioWorklet.addModule(url);
      } finally {
        URL.revokeObjectURL(url);
      }
      const node = new AudioWorkletNode(ctx, 'dshm-pcm');
      node.port.onmessage = e => onChunk(new Int16Array(e.data.pcm), e.data.peak);
      source.connect(node);
      this.node = node;
    } else {
      // Older Safari: same downsampling on the main thread.
      const node = ctx.createScriptProcessor(4096, 1, 1);
      const ratio = ctx.sampleRate / ASR_SAMPLE_RATE;
      let acc = 0, sum = 0, n = 0, len = 0, peak = 0;
      let buf = new Int16Array(CHUNK);
      node.onaudioprocess = e => {
        const ch = e.inputBuffer.getChannelData(0);
        for (let i = 0; i < ch.length; i++) {
          sum += ch[i]!; n++; acc += 1;
          if (acc < ratio) continue;
          acc -= ratio;
          const v = Math.max(-1, Math.min(1, sum / n));
          sum = 0; n = 0;
          buf[len++] = v < 0 ? v * 32768 : v * 32767;
          peak = Math.max(peak, Math.abs(v));
          if (len === CHUNK) {
            onChunk(buf, peak);
            buf = new Int16Array(CHUNK); len = 0; peak = 0;
          }
        }
      };
      source.connect(node);
      node.connect(ctx.destination);
      this.node = node;
    }
  }

  stop(): void {
    this.node?.disconnect();
    for (const t of this.media?.getTracks() ?? []) t.stop();
    void this.ctx?.close().catch(() => undefined);
    this.node = undefined;
    this.media = undefined;
    this.ctx = undefined;
  }
}

export interface VoiceState {
  phase: 'starting' | 'model' | 'listening' | 'finishing' | 'done' | 'error';
  text: string;
  /** 0..1 microphone level of the last 200 ms. */
  level: number;
  seconds: number;
  /** First use on this computer: model download progress, 0..1. */
  model?: number;
  error?: VoiceError;
}

/** One utterance: start, then `finish()` for the text or `cancel()`. */
export class VoiceInput {
  state: VoiceState = {phase: 'starting', text: '', level: 0, seconds: 0};
  private readonly recorder = new Recorder();
  private stream: StreamHandle | undefined;
  private samples = 0;
  private settle: {resolve: (text: string) => void; reject: (e: VoiceError) => void} | undefined;
  private finalText: string | undefined;
  private over = false;

  constructor(
    private readonly link: DeviceLink,
    private readonly onChange: (state: VoiceState) => void,
    /** Called when the speaker paused after saying something. */
    private readonly onPause?: (text: string) => void
  ) {}

  async start(): Promise<void> {
    if (!voiceSupported()) return this.fail(new VoiceError(shellNeedsUpdateForVoice() ? 'app-update' : 'unsupported', '这个浏览器不支持录音'));
    const recording = this.recorder.start((pcm, peak) => this.chunk(pcm, peak));
    this.stream = this.link.stream(ASR_ENDPOINT, {}, item => this.onItem(item as AsrEvent), error => this.onEnd(error));
    try {
      await recording;
    } catch (error) {
      this.stream.close();
      const e = error instanceof VoiceError ? error : new VoiceError('denied', '无法打开麦克风');
      if (e.kind === 'denied' && shellNeedsUpdateForVoice()) return this.fail(new VoiceError('app-update', '当前 App 版本不能使用麦克风'));
      return this.fail(e);
    }
    if (this.over) return this.recorder.stop();
    if (this.state.phase === 'starting') this.set({phase: 'listening'});
  }

  /** Stop listening; resolves with everything recognized. */
  finish(): Promise<string> {
    if (this.state.phase === 'error') return Promise.reject(this.state.error);
    if (this.finalText !== undefined) return Promise.resolve(this.finalText);
    this.recorder.stop();
    if (this.state.phase !== 'finishing') {
      this.set({phase: 'finishing', level: 0});
      this.stream?.end();
    }
    return new Promise((resolve, reject) => (this.settle = {resolve, reject}));
  }

  cancel(): void {
    this.over = true;
    this.recorder.stop();
    this.stream?.close();
    this.stream = undefined;
  }

  private chunk(pcm: Int16Array, peak: number): void {
    if (this.over || this.state.phase === 'finishing') return;
    this.samples += pcm.length;
    let binary = '';
    const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    this.stream?.send({pcm: btoa(binary)});
    const seconds = this.samples / ASR_SAMPLE_RATE;
    this.set({level: Math.min(1, peak * 1.6), seconds});
    if (seconds >= ASR_MAX_SECONDS - 1) void this.finish().catch(() => undefined);
  }

  private onItem(event: AsrEvent): void {
    switch (event.type) {
      case 'model':
        if (event.received < event.total) this.set({phase: this.state.phase === 'finishing' ? 'finishing' : 'model', model: event.received / event.total});
        return;
      case 'ready':
        this.set({phase: this.state.phase === 'finishing' ? 'finishing' : 'listening', model: undefined});
        return;
      case 'partial':
        this.set({text: event.text});
        return;
      case 'pause':
        this.set({text: event.text});
        if (this.state.phase === 'listening') this.onPause?.(event.text);
        return;
      case 'final':
        this.finalText = event.text;
        this.set({text: event.text, phase: 'done'});
        this.settle?.resolve(event.text);
        return;
    }
  }

  private onEnd(error?: RemoteError): void {
    this.stream = undefined;
    if (this.over || !error) return;
    this.recorder.stop();
    const kind: VoiceFailure = error.code === 'bridge/endpoint-forbidden' ? 'desktop-update' : 'remote';
    const message =
      kind === 'desktop-update'
        ? '电脑上的 DSH 随行插件版本较旧，更新后才能用语音'
        : error.code.startsWith('link/') || error.code.startsWith('relay/')
          ? '和电脑的连接断开了，请再说一次'
          : error.message;
    this.fail(new VoiceError(kind, message));
  }

  private fail(error: VoiceError): void {
    this.over = true;
    this.set({phase: 'error', error, level: 0});
    this.settle?.reject(error);
  }

  private set(patch: Partial<VoiceState>): void {
    this.state = {...this.state, ...patch};
    this.onChange(this.state);
  }
}
