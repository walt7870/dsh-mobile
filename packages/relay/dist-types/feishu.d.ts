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
export declare function authorizeUrl(config: FeishuConfig, state: string): string;
export declare function exchangeCode(config: FeishuConfig, code: string): Promise<FeishuUser>;
//# sourceMappingURL=feishu.d.ts.map