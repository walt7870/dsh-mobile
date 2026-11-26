import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';
const here = p => fileURLToPath(new URL(p, import.meta.url));
await build({
  entryPoints: [here('./src/main.ts')],
  outfile: here('./dist/main.js'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  external: ['bufferutil', 'utf-8-validate', 'node:sqlite'],
  banner: {js: "import {createRequire as __r} from 'node:module'; const require = __r(import.meta.url);"},
  logLevel: 'warning',
});
console.log('built relay dist/main.js');
