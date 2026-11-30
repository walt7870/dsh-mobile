import {useEffect, useState} from 'preact/hooks';
import type {PublicUser} from '@dsh-mobile/protocol';
import {api, type RelayConfig} from '../lib/api';
import {Alert} from '../components/ui';

export function FeishuIcon(props: {size?: number}) {
  const s = props.size ?? 20;
  return (
    <svg width={s} height={s} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M4.5 6.5c3.6 1.4 6.7 3.6 9.3 6.6l-4.6 4.4C7.3 14.6 5.7 11 4.5 6.5Z" fill="currentColor" opacity="0.85" />
      <path d="M9.2 17.5c3.4-1.3 6.8-3.6 10.3-7.1-.6 4.9-3.3 8.1-7.5 8.8-1 .2-1.9-.4-2.8-1.7Z" fill="currentColor" opacity="0.6" />
      <path d="M8 4.5h7.2c1 1.2 1.8 2.6 2.4 4.4-1.4 1-2.7 2.1-3.8 3.4C12.4 9.4 10.4 6.8 8 4.5Z" fill="currentColor" />
    </svg>
  );
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Sign in or create an account. With email verification on, registration needs a mailed code. */
export function AuthCard(props: {config: RelayConfig | null; error?: string | null; initialMode?: 'login' | 'register'; onSignedIn: (user: PublicUser) => void}) {
  const allowRegister = props.config?.register !== false;
  const emailVerify = props.config?.emailVerify === true;
  const [mode, setMode] = useState<'login' | 'register'>(allowRegister ? (props.initialMode ?? 'login') : 'login');
  const [account, setAccount] = useState('');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(props.error ?? null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    if (cooldownUntil <= Date.now()) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [cooldownUntil]);
  const cooldown = Math.max(0, Math.ceil((cooldownUntil - now) / 1000));

  const sendCode = async () => {
    if (sending || cooldown > 0) return;
    const value = email.trim();
    if (!EMAIL.test(value)) {
      setFieldErrors(f => ({...f, email: '请输入正确的邮箱地址'}));
      return;
    }
    setFieldErrors(f => ({...f, email: ''}));
    setSending(true);
    setError(null);
    try {
      const r = await api.emailCode(value);
      setSentTo(value);
      setCooldownUntil(Date.now() + r.cooldownSeconds * 1000);
      setNow(Date.now());
    } catch (e) {
      setFieldErrors(f => ({...f, email: e instanceof Error ? e.message : '发送失败'}));
    } finally {
      setSending(false);
    }
  };

  const submit = async (e: Event) => {
    e.preventDefault();
    if (busy) return;
    const errors: Record<string, string> = {};
    const name = account.trim();
    if (mode === 'login') {
      if (!name) errors.account = '请输入用户名或邮箱';
    } else {
      if (!name) errors.account = '请输入用户名';
      else if (!/^[A-Za-z0-9_.-]{3,32}$/.test(name)) errors.account = '3–32 位字母、数字、下划线、点或连字符';
      if (emailVerify) {
        if (!EMAIL.test(email.trim())) errors.email = '请输入正确的邮箱地址';
        if (!/^\d{6}$/.test(code.trim())) errors.code = sentTo ? '请输入邮件里的 6 位验证码' : '请先获取验证码';
      }
    }
    if (!password) errors.password = '请输入密码';
    else if (mode === 'register' && password.length < 8) errors.password = '至少 8 位';
    if (mode === 'register' && confirm !== password) errors.confirm = '两次输入的密码不一致';
    setFieldErrors(errors);
    if (Object.values(errors).some(Boolean)) return;
    setBusy(true);
    setError(null);
    try {
      const result =
        mode === 'login'
          ? await api.login(name, password)
          : await api.register({username: name, password, displayName: name, ...(emailVerify ? {email: email.trim(), code: code.trim()} : {})});
      props.onSignedIn(result.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败');
      setBusy(false);
    }
  };

  const switchMode = (next: 'login' | 'register') => {
    setMode(next);
    setError(null);
    setFieldErrors({});
  };

  const fieldError = (key: string) =>
    fieldErrors[key] ? (
      <span class="err" id={`${key}-err`}>
        {fieldErrors[key]}
      </span>
    ) : null;

  return (
    <div class="auth-card" id="signin">
      {allowRegister ? (
        <div class="tabs" role="tablist" aria-label="登录或注册">
          <button role="tab" aria-selected={mode === 'login'} onClick={() => switchMode('login')}>
            登录
          </button>
          <button role="tab" aria-selected={mode === 'register'} onClick={() => switchMode('register')}>
            注册
          </button>
        </div>
      ) : (
        <h2 class="auth-title">登录</h2>
      )}

      {error ? <Alert tone="error">{error}</Alert> : null}

      <form onSubmit={submit} noValidate>
        {mode === 'register' && emailVerify ? (
          <>
            <div class="field">
              <label for="email">邮箱</label>
              <div class="input-row">
                <input
                  id="email"
                  class="input"
                  type="email"
                  inputMode="email"
                  autocomplete="email"
                  autocapitalize="off"
                  spellcheck={false}
                  value={email}
                  onInput={e => {
                    setEmail(e.currentTarget.value);
                    if (sentTo && e.currentTarget.value.trim() !== sentTo) setSentTo(null);
                  }}
                  aria-invalid={Boolean(fieldErrors.email)}
                  aria-describedby={fieldErrors.email ? 'email-err' : undefined}
                />
                <button type="button" class="btn" onClick={() => void sendCode()} disabled={sending || cooldown > 0}>
                  {sending ? '发送中…' : cooldown > 0 ? `${cooldown} 秒后重发` : sentTo ? '重新发送' : '发送验证码'}
                </button>
              </div>
              {fieldError('email') ?? (sentTo ? <span class="hint">验证码已发送到 {sentTo}，10 分钟内有效。没收到请看垃圾邮件。</span> : null)}
            </div>
            <div class="field">
              <label for="code">验证码</label>
              <input
                id="code"
                class="input"
                inputMode="numeric"
                autocomplete="one-time-code"
                maxLength={6}
                value={code}
                onInput={e => setCode(e.currentTarget.value.replace(/\D/g, ''))}
                aria-invalid={Boolean(fieldErrors.code)}
                aria-describedby={fieldErrors.code ? 'code-err' : undefined}
              />
              {fieldError('code')}
            </div>
          </>
        ) : null}
        <div class="field">
          <label for="account">{mode === 'login' ? '用户名或邮箱' : '用户名'}</label>
          <input
            id="account"
            class="input"
            autocomplete="username"
            autocapitalize="off"
            spellcheck={false}
            value={account}
            onInput={e => setAccount(e.currentTarget.value)}
            aria-invalid={Boolean(fieldErrors.account)}
            aria-describedby={fieldErrors.account ? 'account-err' : undefined}
          />
          {fieldError('account')}
        </div>
        <div class="field">
          <label for="password">密码</label>
          <input
            id="password"
            class="input"
            type="password"
            autocomplete={mode === 'login' ? 'current-password' : 'new-password'}
            value={password}
            onInput={e => setPassword(e.currentTarget.value)}
            aria-invalid={Boolean(fieldErrors.password)}
          />
          {fieldError('password') ?? (mode === 'register' ? <span class="hint">至少 8 位</span> : null)}
        </div>
        {mode === 'register' ? (
          <div class="field">
            <label for="confirm">确认密码</label>
            <input
              id="confirm"
              class="input"
              type="password"
              autocomplete="new-password"
              value={confirm}
              onInput={e => setConfirm(e.currentTarget.value)}
              aria-invalid={Boolean(fieldErrors.confirm)}
            />
            {fieldError('confirm')}
          </div>
        ) : null}
        <button class="btn primary block" type="submit" disabled={busy}>
          {busy ? (mode === 'login' ? '正在登录…' : '正在创建…') : mode === 'login' ? '登录' : '创建账号'}
        </button>
      </form>

      {props.config?.feishu ? (
        <>
          <div class="divider">或</div>
          <a class="btn block feishu-btn" href={api.feishuUrl('login')}>
            <FeishuIcon />
            使用飞书登录
          </a>
        </>
      ) : null}
    </div>
  );
}
