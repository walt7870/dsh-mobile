/**
 * This computer's long-lived key, and which phones it accepts: ~/.config/dsh-mobile/identity.json,
 * mode 0600. Kept apart from the pairing so re-pairing does not change the safety code.
 */
import {chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {keyPair, phoneCode, type KeyPair} from '@dsh-mobile/protocol/e2e';
import {storePath} from './store.js';

export interface KnownPhone {
  /** Public key, hex. */
  key: string;
  name: string;
  addedAt: number;
}

interface Saved {
  secret: string;
  /** Accept only `phones` (`/mobile lock`). */
  locked: boolean;
  phones: KnownPhone[];
}

export class Identity {
  readonly keys: KeyPair;
  private saved: Saved;
  /** Phones refused since DSH started, so `/mobile allow <code>` can find them. */
  private readonly refused = new Map<string, string>();
  /** Phones connected now. */
  private readonly connected = new Map<string, string>();

  constructor(private readonly path = join(dirname(storePath()), 'identity.json')) {
    let saved: Saved | undefined;
    if (existsSync(path)) {
      // A damaged file must not silently become a new key or drop the lock: let it throw.
      const v = JSON.parse(readFileSync(path, 'utf8')) as Saved;
      if (!/^[0-9a-f]{64}$/.test(v.secret) || !Array.isArray(v.phones)) throw new Error(`${path} 内容已损坏`);
      saved = v;
    }
    this.keys = saved ? keyPair(Uint8Array.from(Buffer.from(saved.secret, 'hex'))) : keyPair();
    this.saved = saved ?? {secret: Buffer.from(this.keys.secret).toString('hex'), locked: false, phones: []};
    if (!saved) this.save();
  }

  get locked(): boolean {
    return this.saved.locked;
  }
  get phones(): readonly KnownPhone[] {
    return this.saved.phones;
  }
  get waiting(): {code: string; name: string}[] {
    return [...this.refused].map(([key, name]) => ({code: codeOf(key), name}));
  }

  /** Whether a phone that proved it holds `key` may use this computer. */
  admit(key: string, name: string): boolean {
    if (this.saved.locked && !this.saved.phones.some(p => p.key === key)) {
      if (this.refused.size >= 20) this.refused.delete(this.refused.keys().next().value!);
      this.refused.set(key, name);
      return false;
    }
    this.connected.delete(key);
    this.connected.set(key, name);
    if (this.connected.size > 50) this.connected.delete(this.connected.keys().next().value!);
    return true;
  }

  /** Lock, keeping the phones that connected since DSH started. Returns the accepted list. */
  lock(): readonly KnownPhone[] {
    for (const [key, name] of this.connected) this.add(key, name);
    this.saved.locked = true;
    this.save();
    return this.saved.phones;
  }
  unlock(): void {
    this.saved.locked = false;
    this.save();
  }
  allow(code: string): KnownPhone | undefined {
    for (const [key, name] of this.refused) {
      if (bare(codeOf(key)) !== bare(code)) continue;
      this.refused.delete(key);
      this.add(key, name);
      this.save();
      return this.saved.phones.at(-1);
    }
    return undefined;
  }
  /** Forget an accepted phone by its code. */
  remove(code: string): KnownPhone | undefined {
    const found = this.saved.phones.find(p => bare(codeOf(p.key)) === bare(code));
    if (!found) return undefined;
    this.saved.phones = this.saved.phones.filter(p => p !== found);
    this.connected.delete(found.key);
    this.save();
    return found;
  }

  private add(key: string, name: string): void {
    if (!this.saved.phones.some(p => p.key === key)) this.saved.phones.push({key, name, addedAt: Date.now()});
  }
  private save(): void {
    mkdirSync(dirname(this.path), {recursive: true, mode: 0o700});
    writeFileSync(this.path, `${JSON.stringify(this.saved, null, 2)}\n`, {mode: 0o600});
    chmodSync(this.path, 0o600);
  }
}

export function codeOf(key: string): string {
  return phoneCode(Uint8Array.from(Buffer.from(key, 'hex')));
}

function bare(code: string): string {
  return code.replace(/[\s-]/g, '').toUpperCase();
}
