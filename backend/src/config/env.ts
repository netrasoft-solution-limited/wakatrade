/** Validated environment. The app refuses to start if anything required is missing. */
export type Env = {
  /**
   * `staging` is a hosted test site: production-grade cookies and secrets, but
   * sandbox payments, simulated WhatsApp and the dev tools stay available.
   */
  NODE_ENV: 'development' | 'test' | 'staging' | 'production';
  PORT: number;
  /** Interface to listen on: 127.0.0.1 locally, 0.0.0.0 on a host like Render. */
  HOST: string;
  /** Behind a proxy (Vercel → Render): read the client IP from X-Forwarded-For. */
  TRUST_PROXY: boolean;
  DATABASE_URL: string;
  REDIS_URL: string;
  CORS_ORIGINS: string[];
  /** `simulated` stores outbound messages instead of sending them; `cloud` uses Meta's Cloud API. */
  WHATSAPP_MODE: 'simulated' | 'cloud';
  /** Central marketplace number, digits only (used in wa.me links). */
  WHATSAPP_BUSINESS_NUMBER: string;
  /** Meta app secret: verifies the X-Hub-Signature-256 on webhooks. */
  WHATSAPP_APP_SECRET: string;
  /** Token Meta echoes when subscribing the webhook. */
  WHATSAPP_VERIFY_TOKEN: string;
  /** Customer session lifetime. Staff sessions are shorter. */
  CUSTOMER_SESSION_DAYS: number;
  STAFF_SESSION_HOURS: number;
  /** `sandbox` simulates Paystack locally; `paystack` uses the real API. */
  PAYMENT_PROVIDER: 'sandbox' | 'paystack';
  /** Paystack secret key (sk_test_… or sk_live_…). Signs webhooks too. */
  PAYSTACK_SECRET_KEY: string;
  PAYSTACK_BASE_URL: string;
  /** Domain for the email Paystack requires when a customer has only a phone. */
  PAYMENT_EMAIL_DOMAIN: string;
  /** Signs sandbox webhooks (development only). */
  SANDBOX_PAYMENT_SECRET: string;
  /** Public base URL of this API (sandbox payment page). */
  PUBLIC_API_URL: string;
  /** Web storefront base URL (payment return page). */
  WEB_URL: string;
  /** Hours a merchant has to accept a paid sub-order (PRD §8.4, proposed 4). */
  ACCEPT_WINDOW_HOURS: number;
  /** Minutes before the acceptance deadline that the merchant is reminded. */
  ACCEPT_REMINDER_MINUTES: number;
  /** Grace period before a late-payment refund is sent, so support can resolve it first (PRD §10.3). */
  LATE_REFUND_DELAY_MINUTES: number;
  /** Run the timed sweeps (holds, acceptance deadlines, refunds). Off by default in tests, which call them directly. */
  BACKGROUND_JOBS: boolean;
  /**
   * WhatsApp assistant brain (PRD §7.4). `claude` uses the Claude API, `menu` the
   * keyword menu only (PRD §7.3 fallback). `auto` picks claude when a key is set.
   */
  AGENT_MODE: 'claude' | 'menu';
  /** Optional; without it the assistant runs in menu mode. */
  ANTHROPIC_API_KEY: string;
  AGENT_MODEL: string;
  /** Claude effort for chat turns: low keeps replies quick and cheap. */
  AGENT_EFFORT: 'low' | 'medium' | 'high';
  /** `simulated` stores emails instead of sending them; `resend` sends through Resend. */
  EMAIL_MODE: 'simulated' | 'resend';
  RESEND_API_KEY: string;
  /** Sender, e.g. "WakaTrade <hello@yourdomain>". Resend's onboarding@resend.dev only delivers to your own Resend address. */
  EMAIL_FROM: string;
  /** Where new seller support cases are emailed (optional; they always appear in the admin portal). */
  SUPPORT_EMAIL: string;
  /** Publitio file storage. With both set, uploads go to Publitio; otherwise to UPLOAD_DIR (development only). */
  PUBLITIO_API_KEY: string;
  PUBLITIO_API_SECRET: string;
  /** Optional Publitio folder id to keep WakaTrade files together. */
  PUBLITIO_FOLDER_ID: string;
  UPLOAD_DIR: string;
};

export function validateEnv(raw: Record<string, unknown>): Env {
  const problems: string[] = [];
  const str = (key: string, fallback?: string): string => {
    const v = raw[key];
    if (typeof v === 'string' && v.trim()) return v.trim();
    if (fallback !== undefined) return fallback;
    problems.push(`${key} is required`);
    return '';
  };
  const int = (key: string, fallback: string, min: number, max: number) => {
    const n = Number(str(key, fallback));
    if (!Number.isInteger(n) || n < min || n > max)
      problems.push(`${key} must be a whole number from ${min} to ${max}`);
    return n;
  };

  const nodeEnv = str('NODE_ENV', 'development');
  if (!['development', 'test', 'staging', 'production'].includes(nodeEnv))
    problems.push('NODE_ENV must be development, test, staging or production');
  const hosted = nodeEnv === 'staging' || nodeEnv === 'production';

  const jobs = str('BACKGROUND_JOBS', nodeEnv === 'test' ? 'off' : 'on');
  if (!['on', 'off'].includes(jobs))
    problems.push('BACKGROUND_JOBS must be on or off');

  const waMode = str('WHATSAPP_MODE', 'simulated');
  if (!['simulated', 'cloud'].includes(waMode))
    problems.push('WHATSAPP_MODE must be simulated or cloud');
  if (nodeEnv === 'production' && waMode === 'simulated')
    problems.push('WHATSAPP_MODE=simulated is not allowed in production');

  const business = str('WHATSAPP_BUSINESS_NUMBER');
  if (business && !/^\d{10,15}$/.test(business))
    problems.push(
      'WHATSAPP_BUSINESS_NUMBER must be digits only, e.g. 2348000000000',
    );

  const secret = str('WHATSAPP_APP_SECRET');
  if (hosted && secret.length < 32)
    problems.push('WHATSAPP_APP_SECRET looks too short for a hosted server');

  const provider = str('PAYMENT_PROVIDER', 'sandbox');
  if (!['sandbox', 'paystack'].includes(provider))
    problems.push('PAYMENT_PROVIDER must be sandbox or paystack');
  if (nodeEnv === 'production' && provider === 'sandbox')
    problems.push('PAYMENT_PROVIDER=sandbox is not allowed in production');
  const paystackKey = str('PAYSTACK_SECRET_KEY', '');
  if (provider === 'paystack' && !/^sk_(test|live)_\w+$/.test(paystackKey))
    problems.push(
      'PAYSTACK_SECRET_KEY must be a Paystack secret key (sk_test_… or sk_live_…)',
    );
  if (nodeEnv === 'production' && paystackKey.startsWith('sk_test_'))
    problems.push('Use a live Paystack key in production');
  if (provider === 'sandbox' && str('SANDBOX_PAYMENT_SECRET', '').length < 16)
    problems.push(
      'SANDBOX_PAYMENT_SECRET (16+ characters) is required for the sandbox provider',
    );

  const anthropicKey = str('ANTHROPIC_API_KEY', '');
  const agentMode = str('AGENT_MODE', 'auto');
  if (!['auto', 'claude', 'menu'].includes(agentMode))
    problems.push('AGENT_MODE must be auto, claude or menu');
  if (agentMode === 'claude' && !anthropicKey)
    problems.push('AGENT_MODE=claude needs ANTHROPIC_API_KEY');
  const effort = str('AGENT_EFFORT', 'low');
  if (!['low', 'medium', 'high'].includes(effort))
    problems.push('AGENT_EFFORT must be low, medium or high');

  const emailMode = str('EMAIL_MODE', 'simulated');
  if (!['simulated', 'resend'].includes(emailMode))
    problems.push('EMAIL_MODE must be simulated or resend');
  const publitioKey = str('PUBLITIO_API_KEY', '');
  const publitioSecret = str('PUBLITIO_API_SECRET', '');
  if (!!publitioKey !== !!publitioSecret)
    problems.push(
      'Set both PUBLITIO_API_KEY and PUBLITIO_API_SECRET, or neither',
    );
  const resendKey = str('RESEND_API_KEY', '');
  if (emailMode === 'resend' && !/^re_\w+$/.test(resendKey))
    problems.push('EMAIL_MODE=resend needs RESEND_API_KEY (re_…)');
  if (nodeEnv === 'production' && emailMode === 'simulated')
    problems.push('EMAIL_MODE=simulated is not allowed in production');

  const env: Env = {
    NODE_ENV: nodeEnv as Env['NODE_ENV'],
    PORT: int('PORT', '4000', 1, 65535),
    HOST: str('HOST', '127.0.0.1'),
    TRUST_PROXY: str('TRUST_PROXY', 'off') === 'on',
    DATABASE_URL: str('DATABASE_URL'),
    REDIS_URL: str('REDIS_URL'),
    CORS_ORIGINS: str('CORS_ORIGINS', '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    WHATSAPP_MODE: waMode as Env['WHATSAPP_MODE'],
    WHATSAPP_BUSINESS_NUMBER: business,
    WHATSAPP_APP_SECRET: secret,
    WHATSAPP_VERIFY_TOKEN: str('WHATSAPP_VERIFY_TOKEN'),
    CUSTOMER_SESSION_DAYS: int('CUSTOMER_SESSION_DAYS', '30', 1, 365),
    STAFF_SESSION_HOURS: int('STAFF_SESSION_HOURS', '12', 1, 72),
    PAYMENT_PROVIDER: provider as Env['PAYMENT_PROVIDER'],
    PAYSTACK_SECRET_KEY: paystackKey,
    PAYSTACK_BASE_URL: str('PAYSTACK_BASE_URL', 'https://api.paystack.co'),
    PAYMENT_EMAIL_DOMAIN: str('PAYMENT_EMAIL_DOMAIN', 'customers.wakatrade.ng'),
    SANDBOX_PAYMENT_SECRET: str('SANDBOX_PAYMENT_SECRET', ''),
    PUBLIC_API_URL: str('PUBLIC_API_URL', 'http://127.0.0.1:4000'),
    WEB_URL: str('WEB_URL', 'http://localhost:5173'),
    ACCEPT_WINDOW_HOURS: int('ACCEPT_WINDOW_HOURS', '4', 1, 48),
    ACCEPT_REMINDER_MINUTES: int('ACCEPT_REMINDER_MINUTES', '60', 5, 600),
    BACKGROUND_JOBS: jobs === 'on',
    LATE_REFUND_DELAY_MINUTES: int('LATE_REFUND_DELAY_MINUTES', '30', 0, 1440),
    AGENT_MODE:
      agentMode === 'auto'
        ? anthropicKey
          ? 'claude'
          : 'menu'
        : (agentMode as Env['AGENT_MODE']),
    ANTHROPIC_API_KEY: anthropicKey,
    AGENT_MODEL: str('AGENT_MODEL', 'claude-opus-5-5'),
    AGENT_EFFORT: effort as Env['AGENT_EFFORT'],
    EMAIL_MODE: emailMode as Env['EMAIL_MODE'],
    RESEND_API_KEY: resendKey,
    EMAIL_FROM: str('EMAIL_FROM', 'WakaTrade <onboarding@resend.dev>'),
    SUPPORT_EMAIL: str('SUPPORT_EMAIL', ''),
    PUBLITIO_API_KEY: publitioKey,
    PUBLITIO_API_SECRET: publitioSecret,
    PUBLITIO_FOLDER_ID: str('PUBLITIO_FOLDER_ID', ''),
    UPLOAD_DIR: str('UPLOAD_DIR', 'uploads'),
  };

  if (problems.length)
    throw new Error(`Invalid environment:\n - ${problems.join('\n - ')}`);
  return env;
}

/**
 * Developer helpers that read sent emails and WhatsApp messages (sign-in codes
 * included). Only on a developer's machine and in tests, never on a hosted site
 * (staging or production), where they would let anyone sign in as anyone.
 */
export const devHelpersEnabled = () =>
  !['staging', 'production'].includes(process.env.NODE_ENV ?? 'development');
