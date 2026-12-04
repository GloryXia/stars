import { describe, expect, it } from 'vitest';
import {
  createCloudflareEmailSender,
  createMailerFromEnv,
  createResendEmailSender,
  renderVerificationEmail,
} from './mailer.js';

describe('Email mailer providers and verification templates', () => {
  it('renders both plain-text and HTML verification emails in zh-CN and en', () => {
    const zh = renderVerificationEmail({ to: 'a@example.com', code: '482910', expiresInMinutes: 10, locale: 'zh-CN' });
    expect(zh.subject).toContain('482910');
    expect(zh.text).toContain('482910');
    expect(zh.html).toContain('4 8 2 9 1 0');

    const en = renderVerificationEmail({ to: 'a@example.com', code: '903155', expiresInMinutes: 10, locale: 'en' });
    expect(en.subject).toContain('903155');
    expect(en.text).toContain('10 minutes');
    expect(en.html).toContain('9 0 3 1 5 5');

    const resetZh = renderVerificationEmail({ to: 'a@example.com', code: '112233', expiresInMinutes: 10, locale: 'zh-CN', purpose: 'reset_password' });
    expect(resetZh.subject).toContain('重置密码验证码');
    expect(resetZh.text).toContain('112233');

    const changeEn = renderVerificationEmail({ to: 'b@example.com', code: '445566', expiresInMinutes: 10, locale: 'en', purpose: 'change_email' });
    expect(changeEn.subject).toContain('Confirm New Email');
    expect(changeEn.html).toContain('4 4 5 5 6 6');
  });

  it('sends valid Cloudflare Email Sending REST API payload and handles errors', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const okFetch = (async (url: string | URL, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify({ success: true, result: { id: 'msg_1' } }), { status: 200 });
    }) as typeof fetch;

    const sender = createCloudflareEmailSender({
      accountId: 'acc_123',
      apiToken: 'cf_secret_token',
      fromAddress: 'noreply@beyondthelightcone.app',
      fromName: 'Beyond the Light Cone',
      replyTo: 'support@beyondthelightcone.app',
      fetchImpl: okFetch,
    });
    await sender.sendVerificationCode({ to: 'pilot@example.com', code: '123456', expiresInMinutes: 10, locale: 'en' });

    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://api.cloudflare.com/client/v4/accounts/acc_123/email/sending/send');
    expect((calls[0]!.init?.headers as Record<string, string>).Authorization).toBe('Bearer cf_secret_token');
    const body = JSON.parse(String(calls[0]!.init?.body));
    expect(body).toMatchObject({
      to: 'pilot@example.com',
      from: { address: 'noreply@beyondthelightcone.app', name: 'Beyond the Light Cone' },
      reply_to: 'support@beyondthelightcone.app',
    });
    expect(body.html).toContain('1 2 3 4 5 6');
    expect(body.text).toContain('123456');

    const failSender = createCloudflareEmailSender({
      accountId: 'acc_123',
      apiToken: 'cf_secret_token',
      fromAddress: 'noreply@beyondthelightcone.app',
      fromName: 'Beyond the Light Cone',
      fetchImpl: (async () => new Response(JSON.stringify({ success: false, errors: [{ message: 'Domain not verified' }] }), { status: 400 })) as typeof fetch,
    });
    await expect(
      failSender.sendVerificationCode({ to: 'pilot@example.com', code: '123456', expiresInMinutes: 10, locale: 'en' }),
    ).rejects.toThrow('Domain not verified');
  });

  it('sends valid Resend REST API payload', async () => {
    let capturedBody: Record<string, unknown> | undefined;
    const sender = createResendEmailSender({
      apiKey: 're_test_key',
      fromAddress: 'noreply@beyondthelightcone.app',
      fromName: 'Beyond the Light Cone',
      fetchImpl: (async (_url: string | URL, init?: RequestInit) => {
        capturedBody = JSON.parse(String(init?.body));
        return new Response(JSON.stringify({ id: 're_1' }), { status: 200 });
      }) as typeof fetch,
    });
    await sender.sendVerificationCode({ to: 'pilot@example.com', code: '654321', expiresInMinutes: 10, locale: 'zh-CN' });
    expect(capturedBody).toMatchObject({
      from: 'Beyond the Light Cone <noreply@beyondthelightcone.app>',
      to: ['pilot@example.com'],
    });
    expect(String(capturedBody?.text)).toContain('654321');
  });

  it('enforces environment safety rules for console vs production mailers', () => {
    expect(createMailerFromEnv({ NODE_ENV: 'development' })?.provider).toBe('console');
    expect(createMailerFromEnv({ NODE_ENV: 'production' })).toBeUndefined();
    expect(() => createMailerFromEnv({ NODE_ENV: 'production', EMAIL_PROVIDER: 'console' })).toThrow();
    expect(() => createMailerFromEnv({ NODE_ENV: 'production', RESEND_API_KEY: 're_123' })).toThrow('EMAIL_FROM');
    expect(
      createMailerFromEnv({
        NODE_ENV: 'production',
        EMAIL_FROM: 'noreply@beyondthelightcone.app',
        CLOUDFLARE_ACCOUNT_ID: 'acc_1',
        CLOUDFLARE_EMAIL_API_TOKEN: 'tok_1',
      })?.provider,
    ).toBe('cloudflare');
  });
});
