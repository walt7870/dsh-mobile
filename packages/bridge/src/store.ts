/** The bridge's saved pairing: ~/.config/dsh-mobile/bridge.json, mode 0600. */
import {chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {dirname, join} from 'node:path';

export const DEFAULT_RELAY_URL = 'https://www.niuwancheng.cn/dsh/';

export interface BridgeStore {
  relayUrl: string;
  deviceId: string;
  deviceName: string;
  token: string;
  /** Turned off with `/mobile off`; kept so `/mobile on` reconnects without pairing again. */
  enabled: boolean;
  allowNamespaces?: string[];
}

export function storePath(): string {
  const base = process.env.DSH_MOBILE_HOME ?? join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'dsh-mobile');
  return join(base, 'bridge.json');
}

export function loadStore(path = storePath()): BridgeStore | undefined {
  if (!existsSync(path)) return undefined;
  try {
    const value = JSON.parse(readFileSync(path, 'utf8')) as BridgeStore;
    if (typeof value.token !== 'string' || typeof value.relayUrl !== 'string') return undefined;
    return {...value, enabled: value.enabled !== false};
  } catch {
    return undefined;
  }
}

export function saveStore(value: BridgeStore, path = storePath()): void {
  mkdirSync(dirname(path), {recursive: true, mode: 0o700});
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, {mode: 0o600});
  chmodSync(path, 0o600);
}

export function clearStore(path = storePath()): void {
  rmSync(path, {force: true});
}
