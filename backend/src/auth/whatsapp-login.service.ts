import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env';
import { humanCode, randomToken } from '../common/crypto';
import { maskPhone } from '../common/phone';
import { RateLimiter } from '../common/rate-limit';
import { MessagingService } from '../messaging/messaging.service';
import { RedisService } from '../redis/redis.service';
import { SessionService } from './session.service';
import { UsersService } from './users.service';

/** How long the customer has to send the token and confirm (PRD §6.2, proposed 5 minutes). */
const ATTEMPT_TTL_S = 5 * 60;
/** How long a confirmed session waits for the browser to collect it. */
const PICKUP_TTL_S = 2 * 60;

type AttemptStatus =
  'pending' | 'awaiting_confirmation' | 'confirmed' | 'denied';

type Attempt = {
  status: AttemptStatus;
  token: string;
  expiresAt: string;
  phone?: string;
  displayName?: string;
};

const attemptKey = (id: string) => `wa-login:attempt:${id}`;
const tokenKey = (token: string) => `wa-login:token:${token}`;
const pickupKey = (id: string) => `wa-login:pickup:${id}`;

/** Matches tokens like "K7Q2-9XMB" anywhere in a message. */
const TOKEN_PATTERN = /\b([A-HJKMNP-TV-Z2-9]{4}-[A-HJKMNP-TV-Z2-9]{4})\b/i;

export const LOGIN_BUTTON_PREFIX = 'login:';

/**
 * "Continue with WhatsApp" (PRD §6.2, decided 8 Nov 2026).
 *
 * 1. The browser starts an attempt and gets a wa.me link with a one-time token.
 * 2. The customer sends the pre-filled message; Meta tells us their number.
 * 3. We ask them, in WhatsApp, to confirm the sign-in (stops login phishing).
 * 4. On "Yes" a session is created; the waiting browser collects it exactly once.
 */
@Injectable()
export class WhatsAppLoginService {
  private readonly logger = new Logger(WhatsAppLoginService.name);

  constructor(
    private readonly redis: RedisService,
    private readonly config: ConfigService<Env, true>,
    private readonly messaging: MessagingService,
    private readonly users: UsersService,
    private readonly sessions: SessionService,
    private readonly limiter: RateLimiter,
  ) {}

  private async load(attemptId: string): Promise<Attempt | null> {
    const raw = await this.redis.client.get(attemptKey(attemptId));
    return raw ? (JSON.parse(raw) as Attempt) : null;
  }

  /** Saves the attempt, keeping its original expiry. */
  private async save(attemptId: string, attempt: Attempt) {
    const ttl = Math.max(
      1,
      Math.ceil((new Date(attempt.expiresAt).getTime() - Date.now()) / 1000),
    );
    await this.redis.client.set(
      attemptKey(attemptId),
      JSON.stringify(attempt),
      'EX',
      ttl,
    );
  }

  async start(ip: string) {
    await this.limiter.hit(
      `wa-login:start:ip:${ip}`,
      20,
      600,
      'Too many sign-in attempts. Try again in a few minutes.',
    );
    const attemptId = randomToken(16);
    const token = humanCode();
    const expiresAt = new Date(Date.now() + ATTEMPT_TTL_S * 1000).toISOString();
    await this.save(attemptId, { status: 'pending', token, expiresAt });
    await this.redis.client.set(
      tokenKey(token),
      attemptId,
      'EX',
      ATTEMPT_TTL_S,
    );

    const text = `Sign me in to WakaTrade: ${token}`;
    const number = this.config.get('WHATSAPP_BUSINESS_NUMBER', { infer: true });
    return {
      attemptId,
      token,
      message: text,
      whatsappUrl: `https://wa.me/${number}?text=${encodeURIComponent(text)}`,
      expiresAt,
    };
  }

  /**
   * Polled by the browser. When confirmed, the first poll receives the session
   * (`session` is non-null) and later polls don't.
   */
  async status(attemptId: string) {
    const attempt = await this.load(attemptId);
    if (!attempt) return { status: 'expired' as const, session: null };

    if (attempt.status === 'confirmed') {
      const raw = await this.redis.client.getdel(pickupKey(attemptId));
      return {
        status: 'confirmed' as const,
        session: raw
          ? (JSON.parse(raw) as {
              token: string;
              expiresAt: string;
              userId: string;
            })
          : null,
      };
    }
    return {
      status: attempt.status,
      expiresAt: attempt.expiresAt,
      phoneMasked: attempt.phone ? maskPhone(attempt.phone) : undefined,
      session: null,
    };
  }

  /** Returns true if the message contained a login token and was handled here. */
  async handleInboundText(
    phone: string,
    text: string,
    displayName?: string,
  ): Promise<boolean> {
    const match = TOKEN_PATTERN.exec(text);
    if (!match) return false;
    try {
      await this.limiter.hit(`wa-login:inbound:${phone}`, 10, 600);
    } catch {
      this.logger.warn(
        `Ignoring sign-in messages from ${maskPhone(phone)}: rate limited`,
      );
      return true;
    }

    const token = match[1].toUpperCase();
    // Single use: the token is consumed by the first message that carries it.
    const attemptId = await this.redis.client.getdel(tokenKey(token));
    const attempt = attemptId ? await this.load(attemptId) : null;
    if (!attemptId || !attempt || attempt.status !== 'pending') {
      await this.messaging.sendWhatsApp(phone, {
        kind: 'text',
        text: 'That sign-in code has expired or was already used. Go back to the WakaTrade website and tap “Continue with WhatsApp” again.',
      });
      return true;
    }

    await this.save(attemptId, {
      ...attempt,
      status: 'awaiting_confirmation',
      phone,
      displayName,
    });
    await this.messaging.sendWhatsApp(phone, {
      kind: 'buttons',
      text: 'Someone asked to sign in to the WakaTrade website with this WhatsApp number. Was it you?\n\nOnly tap Yes if you started this just now.',
      buttons: [
        {
          id: `${LOGIN_BUTTON_PREFIX}yes:${attemptId}`,
          title: 'Yes, sign me in',
        },
        {
          id: `${LOGIN_BUTTON_PREFIX}no:${attemptId}`,
          title: 'No, it wasn’t me',
        },
      ],
    });
    return true;
  }

  /** Handles the Yes/No reply. The tap must come from the same number that sent the token. */
  async handleButton(phone: string, buttonId: string): Promise<boolean> {
    if (!buttonId.startsWith(LOGIN_BUTTON_PREFIX)) return false;
    const [, answer, attemptId] = buttonId.split(':');
    const attempt = attemptId ? await this.load(attemptId) : null;

    if (
      !attempt ||
      attempt.status !== 'awaiting_confirmation' ||
      attempt.phone !== phone
    ) {
      await this.messaging.sendWhatsApp(phone, {
        kind: 'text',
        text: 'This sign-in request has expired. Start again from the WakaTrade website if you still want to sign in.',
      });
      return true;
    }

    if (answer !== 'yes') {
      await this.save(attemptId, { ...attempt, status: 'denied' });
      this.logger.warn(`WhatsApp sign-in denied by ${maskPhone(phone)}`);
      await this.messaging.sendWhatsApp(phone, {
        kind: 'text',
        text: 'Okay, nobody was signed in. If you didn’t ask for this, you can ignore it — your account is safe.',
      });
      return true;
    }

    const user = await this.users.customerForVerifiedPhone(
      phone,
      attempt.displayName,
    );
    const session = await this.sessions.create(user.id, 'whatsapp_link');
    await this.redis.client.set(
      pickupKey(attemptId),
      JSON.stringify({
        token: session.token,
        expiresAt: session.expiresAt.toISOString(),
        userId: user.id,
      }),
      'EX',
      PICKUP_TTL_S,
    );
    // Keep the attempt long enough for the browser to collect the session.
    await this.save(attemptId, {
      ...attempt,
      status: 'confirmed',
      expiresAt: new Date(
        Math.max(
          new Date(attempt.expiresAt).getTime(),
          Date.now() + PICKUP_TTL_S * 1000,
        ),
      ).toISOString(),
    });
    await this.messaging.sendWhatsApp(phone, {
      kind: 'text',
      text: 'You’re signed in on the WakaTrade website. ✅',
    });
    return true;
  }
}
