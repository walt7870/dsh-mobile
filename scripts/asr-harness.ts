/**
 * Voice input without DSH or a phone: serves the model from a local "mirror", lets the plugin's
 * Asr download and verify it into a temporary home, then streams a WAV file in 200 ms chunks the
 * way the phone does and prints the events.
 *   esbuild scripts/asr-harness.ts --bundle --platform=node --format=esm --outfile=<out>.mjs, then
 *   MODEL_SRC=<dir with model.int8.onnx, tokens.txt> WAV=<16 kHz mono wav> node <out>.mjs
 */
import {createServer} from 'node:http';
import {createReadStream, mkdtempSync, readFileSync, statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';

const src = process.env.MODEL_SRC!;
const wav = readFileSync(process.env.WAV!);
process.env.DSH_MOBILE_HOME = mkdtempSync(join(tmpdir(), 'dshm-asr-'));
process.env.DSH_MOBILE_ASR_DIR = resolve('packages/bridge/dist');
const {Asr, ASR_MODEL} = await import('../packages/bridge/src/asr.ts');

const server = createServer((req, res) => {
  const name = req.url!.split('/').pop()!;
  const file = join(src, name);
  if (!req.url!.includes(ASR_MODEL.id)) return res.writeHead(404).end();
  res.writeHead(200, {'content-length': statSync(file).size});
  createReadStream(file).pipe(res);
}).listen(0);
await new Promise(r => server.once('listening', r));
const port = (server.address() as {port: number}).port;

const asr = new Asr({relayUrl: () => `http://127.0.0.1:${port}/dsh/`, log: m => console.log(m)});
const t0 = Date.now();
const at = () => `${((Date.now() - t0) / 1000).toFixed(2)}s`;
let lastModel = -1;
const u = asr.open(
  e => {
    if (e.type === 'model') {
      const pct = Math.floor((e.received / e.total) * 100);
      if (pct >= lastModel + 25 || pct === 100) console.log(at(), 'model', `${pct}%`), (lastModel = pct);
    } else console.log(at(), e.type, 'text' in e ? e.text : '');
  },
  err => console.log(at(), 'ERROR', err.code, err.message)
);
// data chunk of a canonical 44-byte header WAV
const pcm = wav.subarray(44);
const chunk = 16000 * 2 * 0.2;
for (let i = 0; i < pcm.length; i += chunk) {
  u.audio(pcm.subarray(i, i + chunk).toString('base64'));
  await new Promise(r => setTimeout(r, 200));
}
console.log(at(), 'FINAL', await u.finish());
u.drop();
// a second utterance reuses the loaded model
const u2 = asr.open(() => undefined, () => undefined);
u2.audio(pcm.toString('base64'));
const t1 = Date.now();
console.log('second (whole clip at once):', await u2.finish(), `${Date.now() - t1}ms`);
await asr.dispose();
server.close();
