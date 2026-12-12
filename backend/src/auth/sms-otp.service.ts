import { Injectable, UnauthorizedException } from '@nestjs/common';
import { safeEqual, sha256, sixDigitCode } from '../common/crypto';
import { RateLimiter } from '../common/rate-limit';
import { MessagingService } from '../messaging/messaging.service';
import { RedisService } from '../redis/redis.service';
import { UsersService } from './users.service';

const CODE_TTL_S = 5 * 60;
const MAX_TRIES = 5;

type Pending = { codeHash: string; tries: number };

const key = (phone: string) => `sms-otp:${phone}`;

/** SMS one-time code: fallback for customers without WhatsApp (PRD §6.2). */
@Injectable()
export class SmsOtpService {
  constructor(
    private readonly redis: RedisService,
    private readonly messaging: MessagingService,
    private readonly users: UsersService,
    private readonly limiter: RateLimiter,
  ) {}

  async start(phone: string, ip: string) {
    await this.limiter.hit(
      `sms:phone:${phone}`,
      3,
      900,
      'Too many codes requested for this number. Try again in 15 minutes.',
    );
    await this.limiter.hit(
      `sms:ip:${ip}`,
      10,
      900,
      'Too many codes requested. Try again in 15 minutes.',
    );
    const code = sixDigitCode();
    const pending: Pending = { codeHash: sha256(`${phone}:${code}`), tries: 0 };
    await this.redis.client.set(
      key(phone),
      JSON.stringify(pending),
      'EX',
      CODE_TTL_S,
    );
    await this.messaging.sendSms(
      phone,
      `Your WakaTrade code is ${code}. It expires in 5 minutes. Never share it.`,
      'otp',
    );
    return { expiresInSeconds: CODE_TTL_S };
  }

  /** Returns the customer on success. All failures look the same to the caller. */
  async verify(phone: string, code: string) {
    const fail = () =>
      new UnauthorizedException('That code is wrong or has expired.');
    const raw = await this.redis.client.get(key(phone));
    if (!raw) throw fail();
    const pending = JSON.parse(raw) as Pending;

    if (!safeEqual(pending.codeHash, sha256(`${phone}:${code}`))) {
      const tries = pending.tries + 1;
      if (tries >= MAX_TRIES) await this.redis.client.del(key(phone));
      else
        await this.redis.client.set(
          key(phone),
          JSON.stringify({ ...pending, tries }),
          'KEEPTTL',
        );
      throw fail();
    }

    // Single use.
    if ((await this.redis.client.del(key(phone))) === 0) throw fail();
    return this.users.customerForVerifiedPhone(phone);
  }
}
