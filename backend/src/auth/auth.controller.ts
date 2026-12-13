import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import {
  IsEmail,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import type { Request, Response } from 'express';
import {
  DUMMY_PASSWORD_HASH,
  hashPassword,
  verifyPassword,
} from '../common/crypto';
import { EmailService } from '../messaging/email.service';
import { EmailCodeService } from './email-code.service';
import { normaliseNgMobile } from '../common/phone';
import { RateLimiter } from '../common/rate-limit';
import { PrismaService } from '../prisma/prisma.service';
import { AuthGuard, CurrentUser } from './guards';
import { SessionService, type AuthUser } from './session.service';
import { SmsOtpService } from './sms-otp.service';
import { UsersService } from './users.service';
import { WhatsAppLoginService } from './whatsapp-login.service';

class EmailBody {
  @IsEmail()
  @MaxLength(254)
  email!: string;
}

class EmailSignInBody extends EmailBody {
  @Matches(/^\d{6}$/)
  code!: string;

  /** For a new account: what to call them (otherwise asked at checkout). */
  @IsOptional()
  @IsString()
  @Length(2, 80)
  name?: string;
}

class ResetPasswordBody extends EmailBody {
  @Matches(/^\d{6}$/)
  code!: string;

  /** At least 10 characters (PRD §16.1). */
  @IsString()
  @MinLength(10, { message: 'Use at least 10 characters for your password.' })
  @MaxLength(200)
  password!: string;
}

class PhoneBody {
  @IsString()
  @MaxLength(20)
  phone!: string;
}

class VerifySmsBody extends PhoneBody {
  @Matches(/^\d{6}$/)
  code!: string;
}

class PasswordLoginBody {
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(200)
  password!: string;
}

const clientIp = (req: Request) => req.ip ?? 'unknown';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly whatsapp: WhatsAppLoginService,
    private readonly sms: SmsOtpService,
    private readonly sessions: SessionService,
    private readonly users: UsersService,
    private readonly prisma: PrismaService,
    private readonly limiter: RateLimiter,
    private readonly emailCodes: EmailCodeService,
    private readonly mail: EmailService,
  ) {}

  /* ---------- Customers: Continue with WhatsApp ---------- */

  @Post('whatsapp')
  @HttpCode(201)
  startWhatsApp(@Req() req: Request) {
    return this.whatsapp.start(clientIp(req));
  }

  @Get('whatsapp/:attemptId')
  async whatsAppStatus(
    @Param('attemptId') attemptId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(attemptId))
      throw new BadRequestException('Invalid attempt');
    const { session, ...status } = await this.whatsapp.status(attemptId);
    if (session) {
      this.sessions.setCookie(res, session.token, new Date(session.expiresAt));
      return {
        ...status,
        user: {
          ...(await this.users.profile(session.userId)),
          sessionMethod: 'whatsapp_link',
        },
      };
    }
    return status;
  }

  /* ---------- Customers: SMS fallback ---------- */

  @Post('sms')
  @HttpCode(202)
  async startSms(@Body() body: PhoneBody, @Req() req: Request) {
    const phone = normaliseNgMobile(body.phone);
    if (!phone)
      throw new BadRequestException(
        'Enter a Nigerian mobile number, such as 0803 555 0142.',
      );
    return this.sms.start(phone, clientIp(req));
  }

  @Post('sms/verify')
  @HttpCode(200)
  async verifySms(
    @Body() body: VerifySmsBody,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const phone = normaliseNgMobile(body.phone);
    if (!phone)
      throw new BadRequestException(
        'Enter a Nigerian mobile number, such as 0803 555 0142.',
      );
    const user = await this.sms.verify(phone, body.code);
    const session = await this.sessions.create(user.id, 'sms_otp', req);
    this.sessions.setCookie(res, session.token, session.expiresAt);
    return {
      user: {
        ...(await this.users.profile(user.id)),
        sessionMethod: 'sms_otp',
      },
    };
  }

  /* ---------- Customers: email + a 6-digit code, every time ---------- */

  /**
   * Sends a sign-in code. New and existing customers alike: the answer is the
   * same either way, so it can't be used to find out who has an account.
   */
  @Post('email/start')
  @HttpCode(202)
  async startEmail(@Body() body: EmailBody, @Req() req: Request) {
    const email = body.email.trim().toLowerCase();
    await this.emailCodes.send(
      'sign_in',
      `signin:${email}`,
      email,
      clientIp(req),
    );
    return { expiresInSeconds: 15 * 60 };
  }

  @Post('email/verify')
  @HttpCode(200)
  async verifyEmail(
    @Body() body: EmailSignInBody,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const email = body.email.trim().toLowerCase();
    await this.emailCodes.verify(
      'sign_in',
      `signin:${email}`,
      email,
      body.code,
    );
    const user = await this.users.customerForVerifiedEmail(email, body.name);
    const session = await this.sessions.create(user.id, 'email_code', req);
    this.sessions.setCookie(res, session.token, session.expiresAt);
    return {
      user: {
        ...(await this.users.profile(user.id)),
        sessionMethod: 'email_code',
      },
    };
  }

  /* ---------- Merchants and staff: email + password ---------- */

  @Post('login')
  @HttpCode(200)
  async login(
    @Body() body: PasswordLoginBody,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const email = body.email.trim().toLowerCase();
    await this.limiter.hit(
      `login:email:${email}`,
      5,
      900,
      'Too many sign-in attempts. Try again in 15 minutes.',
    );
    await this.limiter.hit(
      `login:ip:${clientIp(req)}`,
      30,
      900,
      'Too many sign-in attempts. Try again in 15 minutes.',
    );

    const user = await this.prisma.user.findUnique({
      where: { email },
      include: { roles: true },
    });
    // Always run the hash so response time doesn't reveal whether the email exists.
    const ok = await verifyPassword(
      body.password,
      user?.passwordHash ?? DUMMY_PASSWORD_HASH,
    );
    const isStaff = !!user?.roles.some((r) => r.role !== 'CUSTOMER');
    // Only addresses proven by a code we sent can sign in.
    if (!user || !ok || !isStaff || !user.emailVerifiedAt)
      throw new UnauthorizedException('Email or password is incorrect.');

    // TODO(PRD §20): second factor (WhatsApp or SMS code) for staff before production.
    const session = await this.sessions.create(user.id, 'password', req);
    this.sessions.setCookie(res, session.token, session.expiresAt);
    return {
      user: {
        ...(await this.users.profile(user.id)),
        sessionMethod: 'password',
      },
    };
  }

  /** Sends a code proving the signed-in user receives mail at this address. */
  @Post('email/code')
  @HttpCode(202)
  @UseGuards(AuthGuard)
  async emailCode(
    @Body() body: EmailBody,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ) {
    const email = body.email.trim().toLowerCase();
    const owner = await this.prisma.user.findUnique({ where: { email } });
    if (owner && owner.id !== user.id)
      throw new ConflictException({
        code: 'EMAIL_IN_USE',
        message: 'That email is already used by another WakaTrade account.',
      });
    return this.emailCodes.send('verify_email', user.id, email, clientIp(req));
  }

  /**
   * Starts a password reset. The answer is the same whether or not the address
   * belongs to an account, so it can't be used to find out who has one.
   */
  @Post('password/forgot')
  @HttpCode(202)
  async forgotPassword(@Body() body: EmailBody, @Req() req: Request) {
    const email = body.email.trim().toLowerCase();
    await this.limiter.hit(
      `pw-forgot:ip:${clientIp(req)}`,
      10,
      900,
      'Too many requests. Try again in 15 minutes.',
    );
    const user = await this.prisma.user.findUnique({
      where: { email },
      include: { roles: true },
    });
    const eligible =
      user?.passwordHash &&
      user.emailVerifiedAt &&
      user.roles.some((r) => r.role !== 'CUSTOMER');
    if (eligible)
      await this.emailCodes
        .send('reset_password', user.id, email, clientIp(req))
        .catch(() => undefined); // rate limits and send failures look the same
    return {
      message:
        'If that email belongs to a WakaTrade staff or merchant account, we’ve sent it a code.',
    };
  }

  @Post('password/reset')
  @HttpCode(200)
  async resetPassword(@Body() body: ResetPasswordBody) {
    const email = body.email.trim().toLowerCase();
    const fail = () =>
      new UnauthorizedException('That code is wrong or has expired.');
    await this.limiter.hit(
      `pw-reset:email:${email}`,
      10,
      900,
      'Too many attempts. Try again in 15 minutes.',
    );
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user?.passwordHash) throw fail();
    await this.emailCodes.verify('reset_password', user.id, email, body.code);

    const passwordHash = await hashPassword(body.password);
    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: user.id },
        data: { passwordHash },
      }),
      this.prisma.auditLog.create({
        data: {
          actorId: user.id,
          actorRole: 'SELF',
          action: 'password.reset',
          targetType: 'User',
          targetId: user.id,
        },
      }),
    ]);
    await this.sessions.revokeAllFor(user.id);
    await this.mail
      .send({
        to: email,
        subject: 'Your WakaTrade password was changed',
        kind: 'password_changed',
        text: `Your WakaTrade password was just changed, and you were signed out on all devices.\n\nIf this wasn’t you, reply to this email or contact WakaTrade support straight away.`,
      })
      .catch(() => undefined);
    return { reset: true };
  }

  /* ---------- Everyone ---------- */

  @Get('me')
  @UseGuards(AuthGuard)
  async me(@CurrentUser() user: AuthUser) {
    // How this session started: staff screens need a staff (password) sign-in.
    return {
      ...(await this.users.profile(user.id)),
      sessionMethod: user.method,
    };
  }

  @Post('logout')
  @HttpCode(204)
  @UseGuards(AuthGuard)
  async logout(
    @CurrentUser() user: AuthUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.sessions.revoke(user.sessionId);
    this.sessions.clearCookie(res);
  }
}
