/**
 * `/mobile update`: replace the installed plugin with the version the relay offers. Runs only when
 * the user types the command, and only on a copy the install script placed in ~/.dsh/plugins. The
 * new code comes from the same server as the install script, so the checksum guards against a
 * broken download, not against that server.
 */
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {basename, dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

export function newer(a: string, b: string): boolean {
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
}

export async function updatePlugin(relayUrl: string, current: string, here = dirname(fileURLToPath(import.meta.url))): Promise<string> {
  const manifest = (await get(new URL('download/manifest.json', relayUrl)).then(r => r.json())) as {plugin?: {version?: string; sha256?: string}};
  const version = manifest.plugin?.version;
  const sha256 = manifest.plugin?.sha256;
  if (!version || !/^\d+\.\d+\.\d+$/.test(version) || !sha256) throw new Error('服务器没有提供插件更新信息');
  if (!newer(version, current)) return `已是最新版本（${current}）。`;

  const root = realpathSync(dirname(here));
  const plugins = join(process.env.DSH_HOME ?? join(homedir(), '.dsh'), 'plugins');
  if (!existsSync(plugins) || dirname(root) !== realpathSync(plugins) || !existsSync(join(root, 'dist', 'index.js'))) {
    return `有新版本 ${version}（当前 ${current}）。这个插件不是用安装脚本装的（${root}），请重新运行安装命令或自行更新。`;
  }

  const bytes = Buffer.from(await (await get(new URL('download/dsh-suixing.tgz', relayUrl))).arrayBuffer());
  if (createHash('sha256').update(bytes).digest('hex') !== sha256) throw new Error('下载的插件校验不通过，请重试');
  // Inside ~/.dsh/plugins so the final rename stays on one disk.
  const work = mkdtempSync(join(plugins, '.dsh-suixing-'));
  try {
    const tgz = join(work, 'plugin.tgz');
    writeFileSync(tgz, bytes);
    mkdirSync(join(work, 'x'));
    execFileSync('tar', ['-xzf', tgz, '-C', join(work, 'x')]);
    const next = join(work, 'x', 'package');
    if (!existsSync(join(next, 'dist', 'index.js')) || JSON.parse(readFileSync(join(next, 'package.json'), 'utf8')).name !== 'dsh-suixing') throw new Error('插件包内容不完整');
    const old = join(work, basename(root));
    renameSync(root, old);
    try {
      renameSync(next, root);
    } catch (error) {
      renameSync(old, root);
      throw error;
    }
  } finally {
    rmSync(work, {recursive: true, force: true});
  }
  return `插件已从 ${current} 更新到 ${version}，重启 DSH 后生效。不需要重新配对。`;
}

async function get(url: URL): Promise<Response> {
  const r = await fetch(url, {signal: AbortSignal.timeout(120_000)});
  if (!r.ok) throw new Error(`下载失败（HTTP ${r.status}）`);
  return r;
}
