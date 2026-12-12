import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'node:crypto';
import { hashPassword } from '../common/crypto';
import type { Env } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import { SessionService } from './session.service';

/** The sample-data admin, whose password is public in the repository. */
export const DEMO_ADMIN_EMAIL = 'tolu@wakatrade.example';

/**
 * Hosted environments name their real administrator with `ADMIN_EMAIL`. On every
 * start this makes sure that account exists with the ADMIN role, and switches off
 * the sample-data admin. The new account gets a random, unknown password: its
 * owner sets their own with "Forgot password?" (a code sent to that email).
 */
@Injectable()
export class AdminBootstrap implements OnApplicationBootstrap {
  private readonly logger = new Logger(AdminBootstrap.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async onApplicationBootstrap() {
    const email = this.config.get('ADMIN_EMAIL', { infer: true });
    if (!email) return;
    try {
      await this.ensure(email, this.config.get('ADMIN_NAME', { infer: true }));
    } catch (e) {
      this.logger.error(`Admin bootstrap failed: ${String(e)}`);
    }
  }

  async ensure(rawEmail: string, name: string, demoEmail = DEMO_ADMIN_EMAIL) {
    const email = rawEmail.trim().toLowerCase();
    let user = await this.prisma.user.findUnique({
      where: { email },
      include: { roles: true },
    });
    if (!user) {
      user = await this.prisma.user.create({
        data: {
          email,
          name,
          emailVerifiedAt: new Date(),
          passwordHash: await hashPassword(
            randomBytes(32).toString('base64url'),
          ),
          roles: { create: [{ role: 'ADMIN' }] },
        },
        include: { roles: true },
      });
      await this.audit(user.id, 'admin.bootstrapped', { email });
      this.logger.log(`Created admin account for ${email}`);
    } else {
      if (!user.roles.some((r) => r.role === 'ADMIN')) {
        await this.prisma.userRole.create({
          data: { userId: user.id, role: 'ADMIN' },
        });
        await this.audit(user.id, 'admin.bootstrapped', { email });
        this.logger.log(`Gave ${email} the admin role`);
      }
      // Password reset needs a verified email and an existing password.
      if (!user.emailVerifiedAt || !user.passwordHash)
        await this.prisma.user.update({
          where: { id: user.id },
          data: {
            emailVerifiedAt: user.emailVerifiedAt ?? new Date(),
            passwordHash:
              user.passwordHash ??
              (await hashPassword(randomBytes(32).toString('base64url'))),
          },
        });
    }

    // Switch off the sample admin: no admin role, unknown password, signed out.
    if (email === demoEmail) return;
    const demo = await this.prisma.user.findUnique({
      where: { email: demoEmail },
      include: { roles: true },
    });
    if (demo?.roles.some((r) => r.role === 'ADMIN')) {
      await this.prisma.$transaction([
        this.prisma.userRole.deleteMany({
          where: { userId: demo.id, role: 'ADMIN' },
        }),
        this.prisma.user.update({
          where: { id: demo.id },
          data: {
            passwordHash: await hashPassword(
              randomBytes(32).toString('base64url'),
            ),
          },
        }),
      ]);
      await this.sessions.revokeAllFor(demo.id);
      await this.audit(user.id, 'admin.demo_disabled', { email: demoEmail });
      this.logger.log(`Disabled the sample admin ${demoEmail}`);
    }
  }

  private audit(actorId: string, action: string, data: Record<string, string>) {
    return this.prisma.auditLog.create({
      data: {
        actorId,
        actorRole: 'SYSTEM',
        action,
        targetType: 'User',
        targetId: actorId,
        data,
      },
    });
  }
}
