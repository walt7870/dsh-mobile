/**
 * Feishu (飞书) web sign-in: OAuth 2.0 authorization code with a self-built app.
 *
 *   authorize  https://accounts.feishu.cn/open-apis/authen/v1/authorize
 *   token      POST https://open.feishu.cn/open-apis/authen/v2/oauth/token
 *   user       GET  https://open.feishu.cn/open-apis/authen/v1/user_info
 *
 * Enabled when FEISHU_APP_ID and FEISHU_APP_SECRET are set. The redirect URL registered in the
 * Feishu developer console must equal `${PUBLIC_ORIGIN}${BASE_PATH}/api/auth/feishu/callback`.
 */

export interface FeishuConfig {
  appId: string;
  appSecret: string;
  redirectUri: string;
  /** Overridable for tests. */
  accountsBase?: string;
  openBase?: string;
}

export interface FeishuUser {
  openId: string;
  unionId: string | null;
  name: string;
  avatarUrl: string | null;
  email: string | null;
}

export function authorizeUrl(config: FeishuConfig, state: string): string {
  const url = new URL('/open-apis/authen/v1/authorize', config.accountsBase ?? 'https://accounts.feishu.cn');
  url.searchParams.set('client_id', config.appId);
  url.searchParams.set('redirect_uri', config.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('state', state);
  return url.toString();
}

export async function exchangeCode(config: FeishuConfig, code: string): Promise<FeishuUser> {
  const open = config.openBase ?? 'https://open.feishu.cn';
  const tokenResponse = await fetch(`${open}/open-apis/authen/v2/oauth/token`, {
    method: 'POST',
    headers: {'content-type': 'application/json; charset=utf-8'},
    body: JSON.stringify({
      grant_type: 'authorization_code',
      client_id: config.appId,
      client_secret: config.appSecret,
      code,
      redirect_uri: config.redirectUri,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  const tokenBody = (await tokenResponse.json().catch(() => ({}))) as {code?: number; access_token?: string; error_description?: string; msg?: string};
  if (!tokenResponse.ok || !tokenBody.access_token) {
    throw new Error(`飞书授权失败：${tokenBody.error_description ?? tokenBody.msg ?? `HTTP ${tokenResponse.status}`}`);
  }
  const userResponse = await fetch(`${open}/open-apis/authen/v1/user_info`, {
    headers: {authorization: `Bearer ${tokenBody.access_token}`},
    signal: AbortSignal.timeout(10_000),
  });
  const userBody = (await userResponse.json().catch(() => ({}))) as {
    code?: number;
    msg?: string;
    data?: {open_id?: string; union_id?: string; name?: string; avatar_url?: string; email?: string; enterprise_email?: string};
  };
  const data = userBody.data;
  if (!userResponse.ok || userBody.code !== 0 || !data?.open_id) {
    throw new Error(`读取飞书用户信息失败：${userBody.msg ?? `HTTP ${userResponse.status}`}`);
  }
  return {
    openId: data.open_id,
    unionId: data.union_id ?? null,
    name: data.name || '飞书用户',
    avatarUrl: data.avatar_url ?? null,
    email: data.enterprise_email ?? data.email ?? null,
  };
}
