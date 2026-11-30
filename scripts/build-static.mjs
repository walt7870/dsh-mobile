// Assemble static/web: the app (also the home page, built by vite), install.sh, and download/
// with the desktop plugin package, the Android app and manifest.json (versions and sizes).
import {copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = `${root}static/web`;
const run = (cmd, args, cwd = root) => execFileSync(cmd, args, {cwd, stdio: 'inherit'});

rmSync(`${root}static`, {recursive: true, force: true});
run('pnpm', ['--filter', '@dsh-mobile/app', 'build']);
// Prerender the signed-out home page into index.html so it paints before any script runs.
run('pnpm', ['--filter', '@dsh-mobile/app', 'exec', 'vite', 'build', '--ssr', 'src/prerender.tsx', '--outDir', 'dist-ssr', '--logLevel', 'warn']);
{
  const {renderHome} = await import(`${root}packages/app/dist-ssr/prerender.js?${Date.now()}`);
  const indexPath = `${out}/index.html`;
  const html = readFileSync(indexPath, 'utf8');
  if (!html.includes('<!--app-html-->')) throw new Error('index.html has no <!--app-html--> placeholder');
  writeFileSync(indexPath, html.replace('<!--app-html-->', renderHome()));
  rmSync(`${root}packages/app/dist-ssr`, {recursive: true, force: true});
}
copyFileSync(`${root}site/install.sh`, `${out}/install.sh`);
copyFileSync(`${root}site/install.ps1`, `${out}/install.ps1`);

const dl = `${out}/download`;
mkdirSync(dl, {recursive: true});
run('pnpm', ['--filter', 'dsh-suixing', 'build']);
execFileSync('npm', ['pack', '--silent', '--pack-destination', dl], {cwd: `${root}packages/bridge`, stdio: ['ignore', 'pipe', 'inherit']});
renameSync(`${dl}/${readdirSync(dl).find(f => f.endsWith('.tgz'))}`, `${dl}/dsh-suixing.tgz`);

if (process.env.SKIP_APK !== '1') run('bash', [`${root}android/build.sh`]);
const apk = `${root}android/out/dsh-mobile.apk`;
// Without an APK (self-hosting with SKIP_APK=1) the site offers "add to home screen" instead.
const hasApk = existsSync(apk);
if (!hasApk && process.env.SKIP_APK !== '1') throw new Error('android/out/dsh-mobile.apk missing (run android/build.sh)');
if (hasApk) copyFileSync(apk, `${dl}/dsh-mobile.apk`);

const pluginVersion = JSON.parse(readFileSync(`${root}packages/bridge/package.json`, 'utf8')).version;
const androidManifest = readFileSync(`${root}android/AndroidManifest.xml`, 'utf8');
const apkVersion = /android:versionName="([^"]+)"/.exec(androidManifest)[1];
const apkCode = Number(/android:versionCode="(\d+)"/.exec(androidManifest)[1]);
const apkNotes = JSON.parse(readFileSync(`${root}android/release.json`, 'utf8')).notes;
writeFileSync(
  `${dl}/manifest.json`,
  JSON.stringify(
    {
      ...(hasApk ? {apk: {version: apkVersion, versionCode: apkCode, bytes: statSync(apk).size, notes: apkNotes}} : {}),
      plugin: {version: pluginVersion, bytes: statSync(`${dl}/dsh-suixing.tgz`).size, sha256: createHash('sha256').update(readFileSync(`${dl}/dsh-suixing.tgz`)).digest('hex')},
    },
    null,
    2
  )
);

run('pnpm', ['--filter', '@dsh-mobile/relay', 'build']);
console.log('static/web ready');
