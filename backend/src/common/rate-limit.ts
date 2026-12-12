import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { RedisService } from '../redis/redis.service';

/** Fixed-window limiter in Redis (PRD §16.1: rate limits on public and messaging endpoints). */
@Injectable()
export class RateLimiter {
  constructor(private readonly redis: RedisService) {}

  /** Throws 429 once `key` has been hit more than `limit` times within `windowSeconds`. */
  async hit(
    key: string,
    limit: number,
    windowSeconds: number,
    message = 'Too many attempts. Try again later.',
  ) {
    const redisKey = `rl:${key}`;
    const results = await this.redis.client
      .multi()
      .incr(redisKey)
      .expire(redisKey, windowSeconds, 'NX')
      .exec();
    const count = Number(results?.[0]?.[1] ?? 0);
    if (count > limit)
      throw new HttpException(message, HttpStatus.TOO_MANY_REQUESTS);
  }
}
