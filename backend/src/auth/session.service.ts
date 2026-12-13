import { ForbiddenException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Role } from '@prisma/client';
import type { Request, Response } from 'express';
import type { Env } from '../config/env';
import { randomToken, sha256 } from '../common/crypto';
import { PrismaService } from '../prisma/prisma.service';

export const SESSION_COOKIE = 'wt_session';

export type AuthUser = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  roles: Role[];
  sessionId: string;
  /** How this session was started; staff areas need `password` (shorter-lived). */
  method: LoginMethod;
};

export type LoginMethod =
  'whatsapp_link' | 'sms_otp' | 'email_code' | 'password';

const STAFF_ROLES: Role[] = ['MERCHANT', 'ADMIN', 'SUPPORT'];

/** Reads the session token from the cookie (web) or a Bearer header (other clients). */
export function tokenFromRequest(req: Request): string | null {
  const auth = req.headers.authorization;
  if (auth?.startsWith('Bearer ')) return auth.slice(7).trim() || null;
  const cookie = req.headers.cookie;
  if (!cookie) return null;
  for (const part of cookie.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === SESSION_COOKIE) return decodeURIComponent(v.join('='));
  }
  return null;
}

/**
 * Opaque server-side sessions. The browser holds a random token in an httpOnly
 * cookie; the database stores only its SHA-256, so a database leak can't be replayed.
 */
@Injectable()
export class SessionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  private ttlMs(roles: Role[]) {
    return roles.some((r) => STAFF_ROLES.includes(r))
      ? this.config.get('STAFF_SESSION_HOURS', { infer: true }) * 3_600_000
      : this.config.get('CUSTOMER_SESSION_DAYS', { infer: true }) * 86_400_000;
  }

  async create(userId: string, method: LoginMethod, req?: Request) {
    // Every sign-in method ends here, so a blocked account can't get in by any of them.
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { blockedAt: true },
    });
    if (user?.blockedAt) throw blockedError();
    const roles = (
      await this.prisma.userRole.findMany({ where: { userId } })
    ).map((r) => r.role);
    const token = randomToken(32);
    const expiresAt = new Date(Date.now() + this.ttlMs(roles));
    await this.prisma.session.create({
      data: {
        userId,
        tokenHash: sha256(token),
        method,
        expiresAt,
        userAgent: req?.headers['user-agent']?.slice(0, 300),
        ip: req?.ip,
      },
    });
    return { token, expiresAt };
  }

  async resolve(token: string): Promise<AuthUser | null> {
    const session = await this.prisma.session.findUnique({
      where: { tokenHash: sha256(token) },
      include: { user: { include: { roles: true } } },
    });
    if (
      !session ||
      session.revokedAt ||
      session.expiresAt <= new Date() ||
      session.user.blockedAt
    )
      return null;
    const { user } = session;
    return {
      id: user.id,
      name: user.name,
      phone: user.phone,
      email: user.email,
      roles: user.roles.map((r) => r.role),
      sessionId: session.id,
      method: session.method as LoginMethod,
    };
  }

  /** Signs the user out everywhere, e.g. after a password reset. */
  async revokeAllFor(userId: string) {
    await this.prisma.session.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async revoke(sessionId: string) {
    await this.prisma.session.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  setCookie(res: Response, token: string, expiresAt: Date) {
    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: ['staging', 'production'].includes(
        this.config.get('NODE_ENV', { infer: true }),
      ),
      path: '/',
      expires: expiresAt,
    });
  }

  clearCookie(res: Response) {
    res.clearCookie(SESSION_COOKIE, { path: '/' });
  }
}

/** Shown when a blocked account tries to sign in. */
export const blockedError = () =>
  new ForbiddenException({
    code: 'ACCOUNT_BLOCKED',
    message:
      'This account has been restricted. Contact admin@netrasoft.co if you think this is a mistake.',
  });
