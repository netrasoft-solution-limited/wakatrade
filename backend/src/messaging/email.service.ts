import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';

export type OutboundEmail = {
  to: string;
  subject: string;
  /** Plain text; the HTML version is generated from it. */
  text: string;
  /** e.g. `email_code`, `password_reset`, `merchant_approved`. */
  kind: string;
};

const escapeHtml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ]!,
  );

/** Simple, readable HTML version of a plain-text email (links stay clickable). */
export function emailHtml(text: string): string {
  const body = escapeHtml(text)
    .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>')
    .replace(/\n/g, '<br>');
  return `<!doctype html><html><body style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#1f2937;max-width:560px;margin:0 auto;padding:24px"><p style="font-size:18px;font-weight:bold;margin:0 0 16px">WakaTrade</p><div>${body}</div><p style="margin-top:32px;font-size:12px;color:#6b7280">WakaTrade marketplace</p></body></html>`;
}

/**
 * Email through Resend (https://resend.com). Every email is recorded in the
 * Message table. In `simulated` mode nothing leaves the server, so development,
 * tests and the test site can read the codes instead.
 */
@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async send(email: OutboundEmail) {
    const to = email.to.trim().toLowerCase();
    const body = { subject: email.subject, text: email.text };
    if (this.config.get('EMAIL_MODE', { infer: true }) === 'simulated') {
      this.logger.log(`[simulated email → ${maskEmail(to)}] ${email.subject}`);
      return this.record(to, email.kind, body, 'simulated');
    }

    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.config.get('RESEND_API_KEY', { infer: true })}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: this.config.get('EMAIL_FROM', { infer: true }),
          to: [to],
          subject: email.subject,
          text: email.text,
          html: emailHtml(email.text),
        }),
        signal: AbortSignal.timeout(15_000),
      });
      const data = (await res.json().catch(() => ({}))) as {
        id?: string;
        message?: string;
      };
      if (!res.ok)
        throw new Error(`Resend ${res.status}: ${data.message ?? 'error'}`);
      return this.record(to, email.kind, body, 'sent', undefined, data.id);
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      this.logger.error(`Email to ${maskEmail(to)} failed: ${error}`);
      await this.record(to, email.kind, body, 'failed', error.slice(0, 500));
      throw new ServiceUnavailableException(
        'We couldn’t send the email just now. Please try again in a minute.',
      );
    }
  }

  private record(
    email: string,
    kind: string,
    body: { subject: string; text: string },
    status: string,
    error?: string,
    providerMessageId?: string,
  ) {
    return this.prisma.message.create({
      data: {
        channel: 'EMAIL',
        direction: 'OUTBOUND',
        email,
        kind,
        body,
        status,
        error,
        providerMessageId: providerMessageId
          ? `resend:${providerMessageId}`
          : undefined,
      },
    });
  }

  /** Development and the test site only: emails sent to an address, newest first. */
  history(email: string, take = 20) {
    return this.prisma.message.findMany({
      where: { email: email.trim().toLowerCase(), channel: 'EMAIL' },
      orderBy: [{ createdAt: 'desc' }, { seq: 'desc' }],
      take,
    });
  }
}

export function maskEmail(email: string): string {
  const [user, domain] = email.split('@');
  return `${user.slice(0, 2)}***@${domain ?? ''}`;
}
