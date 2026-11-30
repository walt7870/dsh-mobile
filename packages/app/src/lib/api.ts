/** Relay JSON API (accounts and devices). Same origin, cookie session. */
import type {DeviceInfo, IceServer, PublicUser} from '@dsh-mobile/protocol';

export const BASE = '/dsh';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${BASE}/api${path}`, {
      method,
      credentials: 'same-origin',
      headers: body === undefined && method === 'GET' ? {} : {'content-type': 'application/json', 'x-dshm': '1'},
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, '网络不可用，请检查网络后重试');
  }
  const data = (await response.json().catch(() => ({}))) as {error?: string};
  if (!response.ok) throw new ApiError(response.status, data.error ?? `请求失败（${response.status}）`);
  return data as T;
}

export interface RelayConfig {
  feishu: boolean;
  register: boolean;
  emailVerify?: boolean;
  iceServers?: IceServer[];
  version: string;
}

export const api = {
  config: () => call<RelayConfig>('GET', '/config'),
  me: () => call<{user: PublicUser | null}>('GET', '/me'),
  login: (username: string, password: string) => call<{user: PublicUser}>('POST', '/auth/login', {username, password}),
  register: (body: {username: string; password: string; displayName: string; email?: string; code?: string}) => call<{user: PublicUser}>('POST', '/auth/register', body),
  ice: () => call<{iceServers: IceServer[]}>('GET', '/ice'),
  resetCode: (email: string) => call<{ok: true; cooldownSeconds: number; expiresInSeconds: number}>('POST', '/auth/reset-code', {email}),
  reset: (email: string, code: string, password: string) => call<{user: PublicUser}>('POST', '/auth/reset', {email, code, password}),
  emailCode: (email: string) => call<{ok: true; cooldownSeconds: number; expiresInSeconds: number}>('POST', '/auth/email-code', {email}),
  logout: () => call<{ok: true}>('POST', '/auth/logout', {}),
  feishuUrl: (mode: 'login' | 'link' = 'login') => `${BASE}/api/auth/feishu/start${mode === 'link' ? '?mode=link' : ''}`,
  changePassword: (current: string, next: string) => call<{ok: true}>('POST', '/account/password', {current, next}),
  setDisplayName: (displayName: string) => call<{user: PublicUser}>('POST', '/account/profile', {displayName}),
  unlinkFeishu: () => call<{user: PublicUser}>('POST', '/account/unlink-feishu', {}),
  devices: () => call<{devices: DeviceInfo[]}>('GET', '/devices'),
  pairCode: () => call<{code: string; expiresAt: number}>('POST', '/devices/pair-code', {}),
  renameDevice: (id: string, name: string) => call<{device: DeviceInfo}>('PATCH', `/devices/${encodeURIComponent(id)}`, {name}),
  removeDevice: (id: string) => call<{ok: true}>('DELETE', `/devices/${encodeURIComponent(id)}`),
};
