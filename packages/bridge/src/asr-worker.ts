/**
 * Speech recognition worker: runs sherpa-onnx (WebAssembly) off DSH's main thread. One recognizer,
 * any number of concurrent utterances. Bundled to dist/asr-worker.cjs; the sherpa-onnx package
 * ships beside it in dist/sherpa-onnx/.
 */
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {parentPort, workerData} from 'node:worker_threads';

export type WorkerIn =
  | {type: 'start'; id: number}
  | {type: 'audio'; id: number; pcm: ArrayBuffer}
  | {type: 'finish'; id: number}
  | {type: 'drop'; id: number};

export type WorkerOut =
  | {type: 'ready'}
  | {type: 'failed'; message: string}
  | {type: 'partial'; id: number; text: string}
  | {type: 'pause'; id: number; text: string}
  | {type: 'final'; id: number; text: string};

interface Utterance {
  stream: any;
  done: string[];
  shown: string;
}

const port = parentPort!;
const {sherpaDir, modelDir, sampleRate} = workerData as {sherpaDir: string; modelDir: string; sampleRate: number};
const post = (message: WorkerOut) => port.postMessage(message);

let recognizer: any;
try {
  const sherpa = createRequire(__filename)(join(sherpaDir, 'index.js'));
  recognizer = sherpa.createOnlineRecognizer({
    featConfig: {sampleRate, featureDim: 80},
    modelConfig: {
      zipformer2Ctc: {model: join(modelDir, 'model.int8.onnx')},
      tokens: join(modelDir, 'tokens.txt'),
      numThreads: 1,
      provider: 'cpu',
      debug: 0,
    },
    decodingMethod: 'greedy_search',
    enableEndpoint: 1,
    // silence before anything was said / after speech / longest single segment (seconds)
    rule1MinTrailingSilence: 2.4,
    rule2MinTrailingSilence: 1.2,
    rule3MinUtteranceLength: 20,
  });
  post({type: 'ready'});
} catch (error) {
  post({type: 'failed', message: error instanceof Error ? error.message : String(error)});
}

const utterances = new Map<number, Utterance>();

function textOf(u: Utterance, current: string): string {
  return [...u.done, current].filter(Boolean).join('，');
}

function drain(id: number, u: Utterance): void {
  while (recognizer.isReady(u.stream)) recognizer.decode(u.stream);
  const current = String(recognizer.getResult(u.stream).text ?? '').trim();
  if (recognizer.isEndpoint(u.stream)) {
    if (current) {
      u.done.push(current);
      post({type: 'pause', id, text: textOf(u, '')});
    }
    recognizer.reset(u.stream);
    u.shown = textOf(u, '');
    return;
  }
  const text = textOf(u, current);
  if (text !== u.shown) {
    u.shown = text;
    post({type: 'partial', id, text});
  }
}

port.on('message', (message: WorkerIn) => {
  if (!recognizer) return;
  switch (message.type) {
    case 'start':
      utterances.set(message.id, {stream: recognizer.createStream(), done: [], shown: ''});
      return;
    case 'audio': {
      const u = utterances.get(message.id);
      if (!u) return;
      const pcm = new Int16Array(message.pcm);
      const samples = new Float32Array(pcm.length);
      for (let i = 0; i < pcm.length; i++) samples[i] = pcm[i]! / 32768;
      u.stream.acceptWaveform(sampleRate, samples);
      drain(message.id, u);
      return;
    }
    case 'finish': {
      const u = utterances.get(message.id);
      if (!u) return;
      // a little trailing silence lets the model emit the last word
      u.stream.acceptWaveform(sampleRate, new Float32Array(sampleRate * 0.3));
      u.stream.inputFinished();
      while (recognizer.isReady(u.stream)) recognizer.decode(u.stream);
      const text = textOf(u, String(recognizer.getResult(u.stream).text ?? '').trim());
      u.stream.free();
      utterances.delete(message.id);
      post({type: 'final', id: message.id, text});
      return;
    }
    case 'drop': {
      const u = utterances.get(message.id);
      u?.stream.free();
      utterances.delete(message.id);
      return;
    }
  }
});
