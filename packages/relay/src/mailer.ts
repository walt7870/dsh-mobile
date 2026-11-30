/** Outgoing mail (verification codes) over SMTP. Enabled when SMTP_HOST is set. */
import nodemailer from 'nodemailer';

export interface MailConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
}

export interface Mailer {
  sendCode(to: string, code: string, minutes: number, purpose?: 'register' | 'reset'): Promise<void>;
}

export function createMailer(config: MailConfig): Mailer {
  const transport = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: {user: config.user, pass: config.pass},
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
  return {
    async sendCode(to, code, minutes, purpose = 'register') {
      const what = purpose === 'reset' ? '重置密码' : '注册';
      await transport.sendMail({
        from: config.from,
        to,
        subject: `DSH 随行验证码：${code}`,
        text: `你的 DSH 随行${what}验证码是 ${code}，${minutes} 分钟内有效。\n\n如果不是你本人操作，请忽略这封邮件。`,
        html: `<div style="font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;color:#1b1c1a;max-width:480px;padding:24px">
<p style="font-size:15px;margin:0 0 16px">你的 DSH 随行${what}验证码：</p>
<p style="font-size:32px;font-weight:700;letter-spacing:6px;margin:0 0 16px;font-family:Menlo,Consolas,monospace">${code}</p>
<p style="font-size:14px;color:#55574f;margin:0 0 8px">${minutes} 分钟内有效，只能使用一次。</p>
<p style="font-size:13px;color:#85877e;margin:24px 0 0">如果不是你本人操作，请忽略这封邮件。</p>
</div>`,
      });
    },
  };
}
