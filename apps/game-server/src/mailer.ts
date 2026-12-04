import nodemailer from 'nodemailer';
import type { VerificationPurpose } from '@stars/contracts';

export type EmailLocale = 'zh-CN' | 'en';
export type MailProviderKind = 'cloudflare' | 'resend' | 'smtp' | 'console';

export interface VerificationEmailPayload {
  to: string;
  code: string;
  expiresInMinutes: number;
  locale: EmailLocale;
  purpose?: VerificationPurpose;
}

export interface EmailSender {
  readonly provider: MailProviderKind;
  sendVerificationCode(payload: VerificationEmailPayload): Promise<void>;
}

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function renderVerificationEmail(payload: VerificationEmailPayload): RenderedEmail {
  const code = payload.code.trim();
  const minutes = payload.expiresInMinutes;
  const spacedCode = code.split('').join(' ');
  const purpose: VerificationPurpose = payload.purpose ?? 'register';

  if (payload.locale === 'en') {
    const copy = purpose === 'reset_password'
      ? {
          subject: `[Beyond the Light Cone] Password Reset Code: ${code}`,
          eyebrow: 'BEYOND THE LIGHT CONE · PASSWORD RESET',
          heading: 'Reset your password',
          intro: `Enter the 6-digit verification code below to set a new password for your account. This code expires in ${minutes} minutes and works once.`,
          introHtml: `Enter the 6-digit verification code below to set a new password for your account. This code is valid for <strong style="color:#EAF2FF;">${minutes} minutes</strong> and works once.`,
          footer: 'If you did not request a password reset, you can safely ignore this email—your current password remains unchanged.',
        }
      : purpose === 'change_email'
        ? {
            subject: `[Beyond the Light Cone] Confirm New Email: ${code}`,
            eyebrow: 'BEYOND THE LIGHT CONE · EMAIL CHANGE',
            heading: 'Confirm your new email address',
            intro: `Enter the 6-digit verification code below to bind this email address to your account. This code expires in ${minutes} minutes and works once.`,
            introHtml: `Enter the 6-digit verification code below to bind this email address to your account. This code is valid for <strong style="color:#EAF2FF;">${minutes} minutes</strong> and works once.`,
            footer: 'If you did not request this email change, ignore this message and review your account security.',
          }
        : {
            subject: `[Beyond the Light Cone] Verification Code: ${code}`,
            eyebrow: 'BEYOND THE LIGHT CONE · EMAIL VERIFICATION',
            heading: 'Verify your email address',
            intro: `Your 6-digit registration verification code is: ${code}\nThis code expires in ${minutes} minutes and can only be used once.`,
            introHtml: `Enter the 6-digit verification code below to complete your civilization registration. This code is valid for <strong style="color:#EAF2FF;">${minutes} minutes</strong> and works once.`,
            footer: 'If you did not request this code, you can safely ignore this email. Never share verification codes with anyone.',
          };
    const text = [
      copy.eyebrow,
      '',
      purpose === 'register' ? copy.intro : `${copy.intro}\n\nVerification code: ${code}`,
      '',
      copy.footer,
    ].join('\n');
    const html = `<!doctype html>
<html lang="en">
<body style="margin:0;padding:24px;background:#05070B;color:#EAF2FF;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <div style="max-width:520px;margin:0 auto;border:1px solid #1B2738;border-radius:10px;background:#0A0F17;padding:28px 30px;">
    <div style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;letter-spacing:0.14em;text-transform:uppercase;color:#6FE3FF;">${copy.eyebrow}</div>
    <h1 style="margin:14px 0 10px;font-size:21px;font-weight:600;color:#EAF2FF;">${copy.heading}</h1>
    <p style="margin:0 0 20px;font-size:14px;line-height:1.7;color:#9AA9BA;">${copy.introHtml}</p>
    <div style="margin:20px 0;padding:18px 20px;border:1px solid #24344A;border-radius:8px;background:#05070B;text-align:center;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:30px;font-weight:600;letter-spacing:0.22em;color:#6FE3FF;">${escapeHtml(spacedCode)}</div>
    <p style="margin:18px 0 0;font-size:12px;line-height:1.6;color:#6B7C90;">${copy.footer}</p>
  </div>
</body>
</html>`;
    return { subject: copy.subject, text, html };
  }

  const copy = purpose === 'reset_password'
    ? {
        subject: `【光锥之外】重置密码验证码：${code}`,
        eyebrow: 'BEYOND THE LIGHT CONE · 密码重置',
        heading: '重置你的账号密码',
        intro: `你的 6 位密码重置验证码为：${code}\n验证码将在 ${minutes} 分钟后失效，仅限单次使用。重置成功后所有已登录设备会自动下线。`,
        introHtml: `请在重置密码页面输入下方 6 位验证码以设置新密码。该验证码 <strong style="color:#EAF2FF;">${minutes} 分钟</strong>内有效，仅限单次使用；重置后所有旧设备会话将自动失效。`,
        footer: '若非你本人申请重置密码，请忽略此邮件，你的原密码不会被修改。',
      }
    : purpose === 'change_email'
      ? {
          subject: `【光锥之外】更换邮箱验证码：${code}`,
          eyebrow: 'BEYOND THE LIGHT CONE · 邮箱换绑',
          heading: '确认你的新绑定邮箱',
          intro: `你的 6 位邮箱换绑验证码为：${code}\n验证码将在 ${minutes} 分钟后失效，仅限单次使用。`,
          introHtml: `请在账号安全面板输入下方 6 位验证码以确认绑定此新邮箱。该验证码 <strong style="color:#EAF2FF;">${minutes} 分钟</strong>内有效，仅限单次使用。`,
          footer: '若非你本人发起邮箱更换，请忽略此邮件并及时检查账号安全。',
        }
      : {
          subject: `【光锥之外】注册验证码：${code}`,
          eyebrow: 'BEYOND THE LIGHT CONE · 邮箱验证',
          heading: '确认你的注册邮箱',
          intro: `你的 6 位注册验证码为：${code}\n验证码将在 ${minutes} 分钟后失效，仅限单次使用。`,
          introHtml: `请在注册页面输入下方 6 位验证码以创建你的银河文明席位。该验证码 <strong style="color:#EAF2FF;">${minutes} 分钟</strong>内有效，仅限单次使用。`,
          footer: '若非你本人发起注册，请忽略这封邮件。请勿将验证码泄露给他人。',
        };

  const text = [
    copy.eyebrow,
    '',
    copy.intro,
    '',
    copy.footer,
  ].join('\n');
  const html = `<!doctype html>
<html lang="zh-CN">
<body style="margin:0;padding:24px;background:#05070B;color:#EAF2FF;font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif;">
  <div style="max-width:520px;margin:0 auto;border:1px solid #1B2738;border-radius:10px;background:#0A0F17;padding:28px 30px;">
    <div style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;letter-spacing:0.14em;text-transform:uppercase;color:#6FE3FF;">${copy.eyebrow}</div>
    <h1 style="margin:14px 0 10px;font-size:21px;font-weight:600;color:#EAF2FF;">${copy.heading}</h1>
    <p style="margin:0 0 20px;font-size:14px;line-height:1.75;color:#9AA9BA;">${copy.introHtml}</p>
    <div style="margin:20px 0;padding:18px 20px;border:1px solid #24344A;border-radius:8px;background:#05070B;text-align:center;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:30px;font-weight:600;letter-spacing:0.22em;color:#6FE3FF;">${escapeHtml(spacedCode)}</div>
    <p style="margin:18px 0 0;font-size:12px;line-height:1.65;color:#6B7C90;">${copy.footer}</p>
  </div>
</body>
</html>`;
  return { subject: copy.subject, text, html };
}

export interface MailerConfigFromEnv {
  EMAIL_PROVIDER?: string;
  EMAIL_FROM?: string;
  EMAIL_FROM_NAME?: string;
  EMAIL_REPLY_TO?: string;
  CLOUDFLARE_ACCOUNT_ID?: string;
  CLOUDFLARE_EMAIL_API_TOKEN?: string;
  RESEND_API_KEY?: string;
  SMTP_HOST?: string;
  SMTP_PORT?: string;
  SMTP_SECURE?: string;
  SMTP_USER?: string;
  SMTP_PASS?: string;
  NODE_ENV?: string;
}

export function createCloudflareEmailSender(options: {
  accountId: string;
  apiToken: string;
  fromAddress: string;
  fromName: string;
  replyTo?: string;
  fetchImpl?: typeof fetch;
}): EmailSender {
  const fetchFn = options.fetchImpl ?? fetch;
  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(options.accountId)}/email/sending/send`;
  return {
    provider: 'cloudflare',
    async sendVerificationCode(payload) {
      const rendered = renderVerificationEmail(payload);
      const body: Record<string, unknown> = {
        to: payload.to,
        from: { address: options.fromAddress, name: options.fromName },
        subject: rendered.subject,
        html: rendered.html,
        text: rendered.text,
      };
      if (options.replyTo) body.reply_to = options.replyTo;
      const response = await fetchFn(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${options.apiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(10_000),
      });
      const json = await response.json().catch(() => null) as { success?: boolean; errors?: Array<{ message?: string }> } | null;
      if (!response.ok || json?.success === false) {
        const detail = json?.errors?.map(e => e.message).filter(Boolean).join('; ') || `HTTP_${response.status}`;
        throw new Error(`Cloudflare Email Sending failed: ${detail}`);
      }
    },
  };
}

export function createResendEmailSender(options: {
  apiKey: string;
  fromAddress: string;
  fromName: string;
  replyTo?: string;
  fetchImpl?: typeof fetch;
}): EmailSender {
  const fetchFn = options.fetchImpl ?? fetch;
  const fromHeader = options.fromName ? `${options.fromName} <${options.fromAddress}>` : options.fromAddress;
  return {
    provider: 'resend',
    async sendVerificationCode(payload) {
      const rendered = renderVerificationEmail(payload);
      const body: Record<string, unknown> = {
        from: fromHeader,
        to: [payload.to],
        subject: rendered.subject,
        html: rendered.html,
        text: rendered.text,
      };
      if (options.replyTo) body.reply_to = options.replyTo;
      const response = await fetchFn('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${options.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) {
        const text = await response.text().catch(() => '');
        throw new Error(`Resend API failed (${response.status}): ${text.slice(0, 200)}`);
      }
    },
  };
}

export function createSmtpEmailSender(options: {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  pass?: string;
  fromAddress: string;
  fromName: string;
  replyTo?: string;
}): EmailSender {
  const transporter = nodemailer.createTransport({
    host: options.host,
    port: options.port,
    secure: options.secure,
    ...(options.user && options.pass ? { auth: { user: options.user, pass: options.pass } } : {}),
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });
  const from = options.fromName ? `"${options.fromName.replaceAll('"', '')}" <${options.fromAddress}>` : options.fromAddress;
  return {
    provider: 'smtp',
    async sendVerificationCode(payload) {
      const rendered = renderVerificationEmail(payload);
      await transporter.sendMail({
        from,
        to: payload.to,
        ...(options.replyTo ? { replyTo: options.replyTo } : {}),
        subject: rendered.subject,
        text: rendered.text,
        html: rendered.html,
      });
    },
  };
}

export function createConsoleEmailSender(log: (line: string) => void = line => console.info(line)): EmailSender {
  return {
    provider: 'console',
    async sendVerificationCode(payload) {
      const purpose = payload.purpose ?? 'register';
      log(`[MAIL/DEV] Verification code (${purpose}) for ${payload.to}: ${payload.code} (valid ${payload.expiresInMinutes} min, locale=${payload.locale})`);
    },
  };
}

export function createMailerFromEnv(env: MailerConfigFromEnv): EmailSender | undefined {
  const production = env.NODE_ENV === 'production';
  const explicit = env.EMAIL_PROVIDER?.trim().toLowerCase();
  const fromAddress = env.EMAIL_FROM?.trim();
  const fromName = env.EMAIL_FROM_NAME?.trim() || 'Beyond the Light Cone';
  const replyTo = env.EMAIL_REPLY_TO?.trim() || undefined;

  const hasCloudflare = Boolean(env.CLOUDFLARE_ACCOUNT_ID?.trim() && env.CLOUDFLARE_EMAIL_API_TOKEN?.trim());
  const hasResend = Boolean(env.RESEND_API_KEY?.trim());
  const hasSmtp = Boolean(env.SMTP_HOST?.trim());

  const chosen = explicit || (hasCloudflare ? 'cloudflare' : hasResend ? 'resend' : hasSmtp ? 'smtp' : (!production ? 'console' : ''));
  if (!chosen) return undefined;

  if (chosen === 'console') {
    if (production) {
      throw new Error('EMAIL_PROVIDER=console is not permitted in production. Configure cloudflare, resend, or smtp.');
    }
    return createConsoleEmailSender();
  }

  if (!fromAddress) {
    throw new Error(`EMAIL_FROM is required when EMAIL_PROVIDER=${chosen}.`);
  }

  if (chosen === 'cloudflare') {
    const accountId = env.CLOUDFLARE_ACCOUNT_ID?.trim();
    const apiToken = env.CLOUDFLARE_EMAIL_API_TOKEN?.trim();
    if (!accountId || !apiToken) {
      throw new Error('CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_EMAIL_API_TOKEN are required for EMAIL_PROVIDER=cloudflare.');
    }
    return createCloudflareEmailSender({ accountId, apiToken, fromAddress, fromName, replyTo });
  }

  if (chosen === 'resend') {
    const apiKey = env.RESEND_API_KEY?.trim();
    if (!apiKey) {
      throw new Error('RESEND_API_KEY is required for EMAIL_PROVIDER=resend.');
    }
    return createResendEmailSender({ apiKey, fromAddress, fromName, replyTo });
  }

  if (chosen === 'smtp') {
    const host = env.SMTP_HOST?.trim();
    if (!host) {
      throw new Error('SMTP_HOST is required for EMAIL_PROVIDER=smtp.');
    }
    const port = Number(env.SMTP_PORT?.trim() || '587');
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('SMTP_PORT must be a valid TCP port (1–65535).');
    }
    const secureRaw = env.SMTP_SECURE?.trim().toLowerCase();
    const secure = secureRaw ? secureRaw === 'true' || secureRaw === '1' : port === 465;
    return createSmtpEmailSender({
      host,
      port,
      secure,
      user: env.SMTP_USER?.trim() || undefined,
      pass: env.SMTP_PASS || undefined,
      fromAddress,
      fromName,
      replyTo,
    });
  }

  throw new Error(`Unsupported EMAIL_PROVIDER: ${chosen}. Expected cloudflare, resend, smtp, or console.`);
}
