import { Injectable, UnauthorizedException } from '@nestjs/common';
import { safeEqual, sha256, sixDigitCode } from '../common/crypto';
import { RateLimiter } from '../common/rate-limit';
import { EmailService } from '../messaging/email.service';
import { RedisService } from '../redis/redis.service';

const CODE_TTL_S = 15 * 60;
const MAX_TRIES = 5;

export type EmailCodePurpose =
  'verify_email' | 'reset_password' | 'seller_signup' | 'sign_in';

type Pending = { email: string; codeHash: string; tries: number };

const key = (purpose: EmailCodePurpose, userId: string) =>
  `email-code:${purpose}:${userId}`;

const COPY: Record<EmailCodePurpose, { subject: string; line: string }> = {
  verify_email: {
    subject: 'Your WakaTrade verification code',
    line: 'Use this code to confirm your email address on WakaTrade',
  },
  sign_in: {
    subject: 'Your WakaTrade sign-in code',
    line: 'Use this code to sign in to WakaTrade',
  },
  seller_signup: {
    subject: 'Your WakaTrade seller sign-up code',
    line: 'Use this code to finish creating your WakaTrade store',
  },
  reset_password: {
    subject: 'Reset your WakaTrade password',
    line: 'Use this code to set a new password for your WakaTrade account',
  },
};

/**
 * `userId` binds a code to one account; for seller sign-up, before any account
 * exists, it is a subject derived from the address.
 *
 * Six-digit email codes: proof that someone receives mail at an address, and
 * password resets. Same rules as SMS codes: hashed, single use, five tries,
 * rate limited, and bound to one user and one address.
 */
@Injectable()
export class EmailCodeService {
  constructor(
    private readonly redis: RedisService,
    private readonly email: EmailService,
    private readonly limiter: RateLimiter,
  ) {}

  async send(
    purpose: EmailCodePurpose,
    userId: string,
    address: string,
    ip: string,
  ) {
    const email = address.trim().toLowerCase();
    const tooMany = 'Too many codes requested. Try again in 15 minutes.';
    await this.limiter.hit(`email-code:addr:${email}`, 5, 900, tooMany);
    await this.limiter.hit(`email-code:user:${userId}`, 5, 900, tooMany);
    await this.limiter.hit(`email-code:ip:${ip}`, 20, 900, tooMany);

    const code = sixDigitCode();
    const pending: Pending = {
      email,
      codeHash: sha256(`${purpose}:${userId}:${email}:${code}`),
      tries: 0,
    };
    await this.redis.client.set(
      key(purpose, userId),
      JSON.stringify(pending),
      'EX',
      CODE_TTL_S,
    );
    const copy = COPY[purpose];
    await this.email.send({
      to: email,
      subject: copy.subject,
      kind: purpose,
      text: `${copy.line}:\n\n${code}\n\nIt expires in 15 minutes. Never share it with anyone — WakaTrade staff will never ask for it.\n\nIf you didn’t ask for this, you can ignore this email.`,
    });
    return { expiresInSeconds: CODE_TTL_S };
  }

  /** Consumes the code. All failures look the same to the caller. */
  async verify(
    purpose: EmailCodePurpose,
    userId: string,
    address: string,
    code: string,
  ) {
    const email = address.trim().toLowerCase();
    const fail = () =>
      new UnauthorizedException('That code is wrong or has expired.');
    const k = key(purpose, userId);
    const raw = await this.redis.client.get(k);
    if (!raw) throw fail();
    const pending = JSON.parse(raw) as Pending;

    const expected = sha256(`${purpose}:${userId}:${email}:${code}`);
    if (pending.email !== email || !safeEqual(pending.codeHash, expected)) {
      const tries = pending.tries + 1;
      if (tries >= MAX_TRIES) await this.redis.client.del(k);
      else
        await this.redis.client.set(
          k,
          JSON.stringify({ ...pending, tries }),
          'KEEPTTL',
        );
      throw fail();
    }
    if ((await this.redis.client.del(k)) === 0) throw fail(); // single use
  }
}
