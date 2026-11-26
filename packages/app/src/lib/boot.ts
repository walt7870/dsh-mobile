/**
 * Start-up data. index.html starts both requests before any script loads (window.__dshmBoot);
 * this module reuses them, or makes them itself in development.
 * A small hint in localStorage says whether this browser was signed in last time, so the first
 * paint can be the app shell for returning users and the prerendered home page for everyone else.
 */
import type {PublicUser} from '@dsh-mobile/protocol';
import {api, type RelayConfig} from './api';

const HINT = 'dshm:in';

declare global {
  interface Window {
    __dshmBoot?: {me: Promise<Response>; config: Promise<Response>};
  }
}

export function wasSignedIn(): boolean {
  try {
    return localStorage.getItem(HINT) === '1';
  } catch {
    return false;
  }
}

export function rememberSignedIn(signedIn: boolean): void {
  try {
    if (signedIn) localStorage.setItem(HINT, '1');
    else localStorage.removeItem(HINT);
  } catch {
    // private mode: no hint
  }
}

async function json<T>(p: Promise<Response>): Promise<T> {
  const r = await p;
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return (await r.json()) as T;
}

export async function bootData(): Promise<{user: PublicUser | null; config: RelayConfig}> {
  const early = window.__dshmBoot;
  window.__dshmBoot = undefined;
  try {
    if (early) {
      const [me, config] = await Promise.all([json<{user: PublicUser | null}>(early.me), json<RelayConfig>(early.config)]);
      return {user: me.user, config};
    }
  } catch {
    // fall through to a fresh request
  }
  const [me, config] = await Promise.all([api.me(), api.config()]);
  return {user: me.user, config};
}
