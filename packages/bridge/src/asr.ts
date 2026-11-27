/**
 * Voice input for the phone: speech recognition on this computer with a small streaming Chinese
 * model (k2-fsa sherpa-onnx, zipformer CTC, int8, 26 MB). The model is downloaded once on first
 * use into ~/.config/dsh-mobile/models and checked against a pinned SHA-256; recognition runs in
 * a worker thread and the worker is shut down after a while without use to give the memory back.
 */
import {createHash} from 'node:crypto';
import {createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Worker} from 'node:worker_threads';
import {ASR_MAX_SECONDS, ASR_SAMPLE_RATE, type AsrEvent} from '@dsh-mobile/protocol';
import type {WorkerIn, WorkerOut} from './asr-worker.js';
import {storePath} from './store.js';

export const ASR_MODEL = {
  id: 'sherpa-onnx-streaming-zipformer-small-ctc-zh-int8-2025-04-01',
  files: [
    {name: 'model.int8.onnx', bytes: 26_342_340, sha256: '68c9c943840f7d9cf3e8a4970ba50f404feb5277f611fa82b7e72267786fa84a'},
    {name: 'tokens.txt', bytes: 13_366, sha256: '6fed8c6c248516f38e7faa19404b57413e8ce259f1cbc1fa4aebc86eac32fdfd'},
  ],
};
const TOTAL_BYTES = ASR_MODEL.files.reduce((n, f) => n + f.bytes, 0);
const IDLE_MS = 10 * 60_000;
const MAX_UTTERANCES = 4;

interface Pending {
  emit: (e: AsrEvent) => void;
  final?: (text: string) => void;
  fail?: (error: AsrError) => void;
}

export class AsrError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message);
  }
}

export interface Utterance {
  /** base64 Int16 PCM at 16 kHz; buffered until the recognizer is ready. */
  audio(pcmBase64: string): void;
  /** No more audio: resolves with the full text. */
  finish(): Promise<string>;
  drop(): void;
}

export class Asr {
  private worker: Worker | undefined;
  private starting: Promise<Worker> | undefined;
  private downloading: Promise<void> | undefined;
  private readonly progress = new Set<(received: number) => void>();
  private readonly waiting = new Map<number, Pending>();
  private nextId = 1;
  private idle: NodeJS.Timeout | undefined;

  constructor(
    private readonly options: {relayUrl: () => string | undefined; log: (message: string) => void}
  ) {}

  get modelDir(): string {
    return join(dirname(storePath()), 'models', ASR_MODEL.id);
  }

  modelReady(): boolean {
    return existsSync(join(this.modelDir, '.verified'));
  }

  get active(): number {
    return this.waiting.size;
  }

  open(emit: (event: AsrEvent) => void, onError: (error: AsrError) => void): Utterance {
    if (this.waiting.size >= MAX_UTTERANCES) throw new AsrError('asr/busy', '同时进行的语音输入太多，请稍后再试');
    clearTimeout(this.idle);
    const id = this.nextId++;
    const entry: Pending = {emit};
    this.waiting.set(id, entry);
    let worker: Worker | undefined;
    let buffered: ArrayBuffer[] = [];
    let samples = 0;
    let dropped = false;
    const ready = this.ensureWorker(emit).then(
      w => {
        if (dropped) return w;
        worker = w;
        w.postMessage({type: 'start', id} satisfies WorkerIn);
        for (const pcm of buffered) w.postMessage({type: 'audio', id, pcm} satisfies WorkerIn, [pcm]);
        buffered = [];
        emit({type: 'ready'});
        return w;
      },
      error => {
        const e = error instanceof AsrError ? error : new AsrError('asr/unavailable', `语音识别无法启动：${error instanceof Error ? error.message : String(error)}`);
        if (!dropped) onError(e);
        throw e;
      }
    );
    ready.catch(() => undefined);
    const release = () => {
      dropped = true;
      this.waiting.delete(id);
      if (this.waiting.size === 0) this.scheduleIdle();
    };
    return {
      audio: pcmBase64 => {
        if (dropped) return;
        const bytes = Buffer.from(pcmBase64, 'base64');
        const count = bytes.length >> 1;
        if (count === 0 || samples + count > ASR_MAX_SECONDS * ASR_SAMPLE_RATE) return;
        samples += count;
        const pcm = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + count * 2) as ArrayBuffer;
        if (worker) worker.postMessage({type: 'audio', id, pcm} satisfies WorkerIn, [pcm]);
        else buffered.push(pcm);
      },
      finish: async () => {
        const w = await ready;
        const text = await new Promise<string>((resolve, reject) => {
          entry.final = resolve;
          entry.fail = reject;
          w.postMessage({type: 'finish', id} satisfies WorkerIn);
        });
        release();
        return text;
      },
      drop: () => {
        if (dropped) return;
        worker?.postMessage({type: 'drop', id} satisfies WorkerIn);
        release();
      },
    };
  }

  async dispose(): Promise<void> {
    clearTimeout(this.idle);
    const w = this.worker;
    this.worker = undefined;
    this.starting = undefined;
    await w?.terminate();
  }

  private scheduleIdle(): void {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => {
      if (this.waiting.size === 0) void this.dispose();
    }, IDLE_MS);
    this.idle.unref?.();
  }

  private ensureWorker(emit: (e: AsrEvent) => void): Promise<Worker> {
    if (this.worker) return Promise.resolve(this.worker);
    if (!this.modelReady()) {
      const listener = (received: number) => emit({type: 'model', received, total: TOTAL_BYTES});
      this.progress.add(listener);
      listener(0);
      const done = () => this.progress.delete(listener);
      return this.ensureModel().then(
        () => (done(), this.ensureWorker(emit)),
        error => (done(), Promise.reject(error))
      );
    }
    this.starting ??= this.spawn().finally(() => (this.starting = undefined));
    return this.starting;
  }

  private spawn(): Promise<Worker> {
    const here = process.env.DSH_MOBILE_ASR_DIR ?? dirname(fileURLToPath(import.meta.url));
    const script = join(here, 'asr-worker.cjs');
    const sherpaDir = join(here, 'sherpa-onnx');
    if (!existsSync(script) || !existsSync(join(sherpaDir, 'index.js'))) return Promise.reject(new AsrError('asr/missing', '插件缺少语音识别组件，请重新安装插件'));
    return new Promise((resolve, reject) => {
      const worker = new Worker(script, {workerData: {sherpaDir, modelDir: this.modelDir, sampleRate: ASR_SAMPLE_RATE}});
      worker.unref();
      let started = false;
      worker.on('message', (message: WorkerOut) => {
        switch (message.type) {
          case 'ready':
            started = true;
            this.worker = worker;
            this.options.log('[dsh-mobile] speech recognition ready');
            resolve(worker);
            return;
          case 'failed':
            reject(new AsrError('asr/unavailable', `语音识别无法启动：${message.message}`));
            void worker.terminate();
            return;
          case 'partial':
            this.waiting.get(message.id)?.emit({type: 'partial', text: message.text});
            return;
          case 'pause':
            this.waiting.get(message.id)?.emit({type: 'pause', text: message.text});
            return;
          case 'final':
            this.waiting.get(message.id)?.final?.(message.text);
            return;
        }
      });
      worker.on('error', error => {
        this.options.log(`[dsh-mobile] speech worker: ${error.message}`);
        if (!started) reject(new AsrError('asr/unavailable', `语音识别无法启动：${error.message}`));
      });
      worker.on('exit', () => {
        if (this.worker === worker) this.worker = undefined;
        for (const entry of this.waiting.values()) entry.fail?.(new AsrError('asr/crashed', '语音识别意外停止，请再试一次'));
      });
    });
  }

  private ensureModel(): Promise<void> {
    this.downloading ??= this.download().finally(() => (this.downloading = undefined));
    return this.downloading;
  }

  private async download(): Promise<void> {
    const dir = this.modelDir;
    mkdirSync(dir, {recursive: true});
    const relay = this.options.relayUrl();
    const mirrors = [
      ...(relay ? [new URL(`download/models/${ASR_MODEL.id}/`, relay).toString()] : []),
      `https://huggingface.co/csukuangfj/${ASR_MODEL.id}/resolve/main/`,
    ];
    let base = 0;
    for (const file of ASR_MODEL.files) {
      const target = join(dir, file.name);
      if (existsSync(target) && statSync(target).size === file.bytes && (await sha256(target)) === file.sha256) {
        base += file.bytes;
        continue;
      }
      let lastError: unknown;
      let ok = false;
      for (const mirror of mirrors) {
        try {
          await fetchTo(new URL(file.name, mirror), `${target}.part`, file, received => this.report(base + received));
          renameSync(`${target}.part`, target);
          ok = true;
          break;
        } catch (error) {
          lastError = error;
          rmSync(`${target}.part`, {force: true});
          this.options.log(`[dsh-mobile] model download from ${mirror} failed: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      if (!ok) throw new AsrError('asr/download-failed', `语音模型下载失败（${lastError instanceof Error ? lastError.message : '网络错误'}），请稍后重试`);
      base += file.bytes;
    }
    writeFileSync(join(dir, '.verified'), `${new Date().toISOString()}\n`);
    this.report(TOTAL_BYTES);
    this.options.log(`[dsh-mobile] speech model ready in ${dir}`);
  }

  private lastReport = 0;
  private report(received: number): void {
    const now = Date.now();
    if (received < TOTAL_BYTES && now - this.lastReport < 300) return;
    this.lastReport = now;
    for (const l of this.progress) l(received);
  }
}

async function fetchTo(url: URL, path: string, file: {bytes: number; sha256: string}, onBytes: (n: number) => void): Promise<void> {
  const response = await fetch(url, {signal: AbortSignal.timeout(10 * 60_000), redirect: 'follow'});
  if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
  const hash = createHash('sha256');
  const out = createWriteStream(path);
  let received = 0;
  try {
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      received += chunk.length;
      if (received > file.bytes) throw new Error('文件大小不符');
      hash.update(chunk);
      if (!out.write(chunk)) await new Promise<void>(r => out.once('drain', () => r()));
      onBytes(received);
    }
  } finally {
    await new Promise<void>((resolve, reject) => out.end((error?: Error | null) => (error ? reject(error) : resolve())));
  }
  if (received !== file.bytes || hash.digest('hex') !== file.sha256) throw new Error('校验失败');
}

async function sha256(path: string): Promise<string> {
  const {createReadStream} = await import('node:fs');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}
