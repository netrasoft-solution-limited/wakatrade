import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  GoneException,
  HttpCode,
  Injectable,
  Module,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsEmail, IsIn, IsOptional, IsString, Length } from 'class-validator';
import type { Request } from 'express';
import { AuthGuard, CurrentUser, Roles } from '../auth/guards';
import { SessionService, type AuthUser } from '../auth/session.service';
import {
  DUMMY_PASSWORD_HASH,
  hashPassword,
  randomToken,
  sha256,
  verifyPassword,
} from '../common/crypto';
import { RateLimiter } from '../common/rate-limit';
import type { Env } from '../config/env';
import { EmailService } from '../messaging/email.service';
import { PrismaService } from '../prisma/prisma.service';

export const INVITE_DAYS = 7;
type StaffRole = 'ADMIN' | 'SUPPORT';
const STAFF_ROLES: StaffRole[] = ['ADMIN', 'SUPPORT'];
const ROLE_LABEL: Record<StaffRole, string> = {
  ADMIN: 'administrator',
  SUPPORT: 'support agent',
};
/** Serialises changes that could leave WakaTrade without an administrator. */
const ADMIN_LOCK = 7_340_001;

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

class InviteBody {
  @Transform(trim)
  @IsString()
  @Length(2, 80)
  name!: string;

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail({}, { message: 'Enter a valid email address.' })
  email!: string;

  @IsIn(STAFF_ROLES)
  role!: StaffRole;
}

class RoleBody {
  @IsIn(STAFF_ROLES)
  role!: StaffRole;
}

class AcceptBody {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(2, 80)
  name?: string;

  @IsString()
  @Length(1, 200)
  password!: string;
}

const staffRoleOf = (roles: { role: string }[]): StaffRole | null =>
  roles.some((r) => r.role === 'ADMIN')
    ? 'ADMIN'
    : roles.some((r) => r.role === 'SUPPORT')
      ? 'SUPPORT'
      : null;

/**
 * WakaTrade's own staff (Admin → Team): administrators and support agents.
 * Only administrators manage it; there is always at least one administrator.
 */
@Injectable()
export class AdminTeamService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
    private readonly email: EmailService,
    private readonly limiter: RateLimiter,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async list(me: AuthUser) {
    const [users, invites] = await Promise.all([
      this.prisma.user.findMany({
        where: { roles: { some: { role: { in: STAFF_ROLES } } } },
        include: { roles: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.platformInvite.findMany({
        where: { acceptedAt: null, revokedAt: null },
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    const now = new Date();
    return {
      members: users.map((u) => ({
        userId: u.id,
        name: u.name,
        email: u.email,
        role: staffRoleOf(u.roles)!,
        you: u.id === me.id,
      })),
      invites: invites.map((i) => ({
        id: i.id,
        name: i.name,
        email: i.email,
        role: i.role,
        expiresAt: i.expiresAt,
        expired: i.expiresAt <= now,
      })),
    };
  }

  async invite(me: AuthUser, input: InviteBody) {
    await this.limiter.hit(
      `platform-invite:${me.id}`,
      20,
      86_400,
      'Too many invitations today. Try again tomorrow.',
    );
    const existing = await this.prisma.user.findUnique({
      where: { email: input.email },
      include: { roles: true },
    });
    if (existing && staffRoleOf(existing.roles))
      throw new ConflictException({
        code: 'ALREADY_STAFF',
        message: `${existing.name} is already on the WakaTrade team. Change their role instead.`,
      });

    const token = randomToken(32);
    await this.prisma.$transaction(async (tx) => {
      // A new invitation to the same address replaces any earlier one.
      await tx.platformInvite.updateMany({
        where: { email: input.email, acceptedAt: null, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      const inv = await tx.platformInvite.create({
        data: {
          email: input.email,
          name: input.name,
          role: input.role,
          tokenHash: sha256(token),
          invitedById: me.id,
          expiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000),
        },
      });
      await tx.auditLog.create({
        data: audit(me, 'staff.invited', inv.id, 'PlatformInvite', {
          email: input.email,
          role: input.role,
        }),
      });
    });

    const link = `${this.config.get('WEB_URL', { infer: true })}/staff/join/${token}`;
    await this.email.send({
      to: input.email,
      subject: `${me.name} invited you to the WakaTrade team`,
      kind: 'platform_invite',
      text: `Hi ${input.name.split(' ')[0]},\n\n${me.name} has invited you to join WakaTrade as ${ROLE_LABEL[input.role] === 'administrator' ? 'an' : 'a'} ${ROLE_LABEL[input.role]}.\n\nAccept the invitation and set your password here:\n${link}\n\nThe link works for ${INVITE_DAYS} days. If you weren’t expecting this, you can ignore this email.`,
    });
    return this.list(me);
  }

  async revokeInvite(me: AuthUser, id: string) {
    const { count } = await this.prisma.platformInvite.updateMany({
      where: { id, acceptedAt: null, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (!count) throw new NotFoundException('Invitation not found');
    await this.prisma.auditLog.create({
      data: audit(me, 'staff.invite_revoked', id, 'PlatformInvite', {}),
    });
    return this.list(me);
  }

  /** Change someone's role, or remove them from the team (`role: null`). */
  async setRole(me: AuthUser, userId: string, role: StaffRole | null) {
    if (userId === me.id)
      throw new BadRequestException(
        'You can’t change your own access. Ask another administrator.',
      );
    const changed = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${ADMIN_LOCK})`;
      const user = await tx.user.findUnique({
        where: { id: userId },
        include: { roles: true },
      });
      const current = user ? staffRoleOf(user.roles) : null;
      if (!user || !current)
        throw new NotFoundException('Team member not found');
      if (current === role) return null;
      await tx.userRole.deleteMany({
        where: { userId, role: { in: STAFF_ROLES } },
      });
      if (role) await tx.userRole.create({ data: { userId, role } });
      if (
        current === 'ADMIN' &&
        (await tx.userRole.count({ where: { role: 'ADMIN' } })) === 0
      )
        throw new BadRequestException(
          'WakaTrade needs at least one administrator.',
        );
      await tx.auditLog.create({
        data: audit(
          me,
          role ? 'staff.role_changed' : 'staff.removed',
          userId,
          'User',
          { from: current, to: role ?? 'none' },
        ),
      });
      return true;
    });
    // Signed out everywhere, so the new access applies straight away.
    if (changed) await this.sessions.revokeAllFor(userId);
    return this.list(me);
  }

  // ── Accepting an invitation (public, by link) ─────────────────────────

  async inviteInfo(token: string) {
    const inv = await this.findInvite(token);
    const existing = await this.prisma.user.findUnique({
      where: { email: inv.email },
      select: { passwordHash: true },
    });
    return {
      team: 'WakaTrade',
      name: inv.name,
      email: inv.email,
      role: inv.role,
      hasAccount: !!existing?.passwordHash,
      expiresAt: inv.expiresAt,
    };
  }

  /**
   * Accepting proves the person receives mail at the invited address. New people
   * choose a password; someone who already has a password confirms it.
   */
  async accept(token: string, input: AcceptBody) {
    const inv = await this.findInvite(token);
    const existing = await this.prisma.user.findUnique({
      where: { email: inv.email },
    });

    let userId: string;
    if (existing?.passwordHash) {
      if (!(await verifyPassword(input.password, existing.passwordHash)))
        throw new UnauthorizedException('That password is incorrect.');
      userId = existing.id;
    } else {
      await verifyPassword(input.password, DUMMY_PASSWORD_HASH); // same timing either way
      if (input.password.length < 10)
        throw new BadRequestException(
          'Use at least 10 characters for your password.',
        );
      const passwordHash = await hashPassword(input.password);
      const name = input.name?.trim() || inv.name;
      userId = existing
        ? (
            await this.prisma.user.update({
              where: { id: existing.id },
              data: { passwordHash, emailVerifiedAt: new Date(), name },
            })
          ).id
        : (
            await this.prisma.user.create({
              data: {
                email: inv.email,
                name,
                passwordHash,
                emailVerifiedAt: new Date(),
              },
            })
          ).id;
    }

    const claimed = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.platformInvite.updateMany({
        where: { id: inv.id, acceptedAt: null, revokedAt: null },
        data: { acceptedAt: new Date() },
      });
      if (!count) return false;
      // One staff role at a time: the invitation's role replaces any other.
      await tx.userRole.deleteMany({
        where: { userId, role: { in: STAFF_ROLES } },
      });
      await tx.userRole.create({ data: { userId, role: inv.role } });
      await tx.user.updateMany({
        where: { id: userId, emailVerifiedAt: null },
        data: { emailVerifiedAt: new Date() },
      });
      await tx.auditLog.create({
        data: {
          actorId: userId,
          actorRole: inv.role,
          action: 'staff.invite_accepted',
          targetType: 'PlatformInvite',
          targetId: inv.id,
          data: { role: inv.role },
        },
      });
      return true;
    });
    if (!claimed)
      throw new GoneException('This invitation was already used or withdrawn.');
    return { joined: true, email: inv.email, role: inv.role };
  }

  private async findInvite(token: string) {
    if (!/^[A-Za-z0-9_-]{20,100}$/.test(token))
      throw new NotFoundException('Invitation not found');
    const inv = await this.prisma.platformInvite.findUnique({
      where: { tokenHash: sha256(token) },
    });
    if (!inv) throw new NotFoundException('Invitation not found');
    if (inv.acceptedAt || inv.revokedAt || inv.expiresAt <= new Date())
      throw new GoneException(
        'This invitation has expired or was already used. Ask a WakaTrade administrator for a new one.',
      );
    return { ...inv, role: inv.role as StaffRole };
  }
}

function audit(
  me: AuthUser,
  action: string,
  targetId: string,
  targetType: string,
  data: Prisma.InputJsonObject,
) {
  return {
    actorId: me.id,
    actorRole: 'ADMIN',
    action,
    targetType,
    targetId,
    data,
  };
}

/** Admin → Team. Administrators only. */
@Controller('admin/team')
@UseGuards(AuthGuard)
@Roles('ADMIN')
export class AdminTeamController {
  constructor(private readonly team: AdminTeamService) {}

  @Get()
  list(@CurrentUser() me: AuthUser) {
    return this.team.list(me);
  }

  @Post('invites')
  invite(@CurrentUser() me: AuthUser, @Body() b: InviteBody) {
    return this.team.invite(me, b);
  }

  @Post('invites/:id/revoke')
  @HttpCode(200)
  revoke(
    @CurrentUser() me: AuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.team.revokeInvite(me, id);
  }

  @Post('members/:userId/role')
  @HttpCode(200)
  role(
    @CurrentUser() me: AuthUser,
    @Param('userId', new ParseUUIDPipe({ version: '4' })) userId: string,
    @Body() b: RoleBody,
  ) {
    return this.team.setRole(me, userId, b.role);
  }

  @Post('members/:userId/remove')
  @HttpCode(200)
  remove(
    @CurrentUser() me: AuthUser,
    @Param('userId', new ParseUUIDPipe({ version: '4' })) userId: string,
  ) {
    return this.team.setRole(me, userId, null);
  }
}

/** Public: the invitation link's page. */
@Controller('platform-invites')
export class PlatformInvitesController {
  constructor(
    private readonly team: AdminTeamService,
    private readonly limiter: RateLimiter,
  ) {}

  @Get(':token')
  async info(@Param('token') token: string, @Req() req: Request) {
    await this.limiter.hit(
      `platform-invite-open:${req.ip ?? 'x'}`,
      60,
      900,
      'Too many requests. Try again later.',
    );
    return this.team.inviteInfo(token);
  }

  @Post(':token/accept')
  @HttpCode(200)
  async accept(
    @Param('token') token: string,
    @Body() b: AcceptBody,
    @Req() req: Request,
  ) {
    await this.limiter.hit(
      `platform-invite-accept:${req.ip ?? 'x'}`,
      20,
      900,
      'Too many attempts. Try again later.',
    );
    return this.team.accept(token, b);
  }
}

@Module({
  controllers: [AdminTeamController, PlatformInvitesController],
  providers: [AdminTeamService],
})
export class AdminTeamModule {}
