// Downloads the speech model named in packages/bridge/src/asr.ts into .cache/, verifies it, and
// prints the directory (used by `deploy/deploy.sh models` to fill the server's mirror).
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync, mkdirSync, readFileSync} from 'node:fs';
import {join} from 'node:path';

const source = readFileSync('packages/bridge/src/asr.ts', 'utf8');
const id = /id: '([^']+)'/.exec(source)[1];
const files = [...source.matchAll(/\{name: '([^']+)', bytes: [\d_]+, sha256: '([0-9a-f]{64})'\}/g)].map(m => ({name: m[1], sha256: m[2]}));
const cache = join('.cache', 'models');
const dir = join(cache, id);
const sha = f => createHash('sha256').update(readFileSync(f)).digest('hex');
const ok = () => files.every(f => existsSync(join(dir, f.name)) && sha(join(dir, f.name)) === f.sha256);
if (!ok()) {
  mkdirSync(cache, {recursive: true});
  const tar = join(cache, `${id}.tar.bz2`);
  execFileSync('curl', ['-fsSL', '-o', tar, `https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/${id}.tar.bz2`], {stdio: 'inherit'});
  execFileSync('tar', ['xjf', tar, '-C', cache], {stdio: 'inherit'});
  if (!ok()) throw new Error('model checksum mismatch');
}
console.log(dir);
