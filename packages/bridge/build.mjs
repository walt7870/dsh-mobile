// One self-contained ESM file for DSH: the host resolves bare imports against its own install,
// so everything this plugin uses is bundled (ws's optional native add-ons stay out). Speech
// recognition runs in a worker (dist/asr-worker.cjs) that loads the sherpa-onnx WebAssembly
// package copied to dist/sherpa-onnx/.
import {build} from 'esbuild';
import {cpSync, mkdirSync, rmSync} from 'node:fs';
import {createRequire} from 'node:module';
import {dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
const here = p => fileURLToPath(new URL(p, import.meta.url));
await build({
  entryPoints: [here('./src/index.ts')],
  outfile: here('./dist/index.js'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  external: ['bufferutil', 'utf-8-validate'],
  banner: {js: "import {createRequire as __dmCreateRequire} from 'node:module'; const require = __dmCreateRequire(import.meta.url);"},
  sourcemap: process.env.SOURCEMAP === '1',
  logLevel: 'warning',
});
await build({
  entryPoints: [here('./src/asr-worker.ts')],
  outfile: here('./dist/asr-worker.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  logLevel: 'warning',
});
const sherpa = dirname(createRequire(import.meta.url).resolve('sherpa-onnx/package.json'));
rmSync(here('./dist/sherpa-onnx'), {recursive: true, force: true});
mkdirSync(here('./dist/sherpa-onnx'), {recursive: true});
cpSync(sherpa, here('./dist/sherpa-onnx'), {recursive: true, filter: src => !/README|\.d\.ts$/.test(src)});
console.log('built dist/index.js, dist/asr-worker.cjs, dist/sherpa-onnx/');
