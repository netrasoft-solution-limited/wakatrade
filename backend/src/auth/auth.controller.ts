import {
  BadRequestException,
  Body,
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
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import type { Request, Response } from 'express';
import { DUMMY_PASSWORD_HASH, verifyPassword } from '../common/crypto';
import { normaliseNgMobile } from '../common/phone';
import { RateLimiter } from '../common/rate-limit';
import { PrismaService } from '../prisma/prisma.service';
import { AuthGuard, CurrentUser } from './guards';
import { SessionService, type AuthUser } from './session.service';
import { SmsOtpService } from './sms-otp.service';
import { UsersService } from './users.service';
import { WhatsAppLoginService } from './whatsapp-login.service';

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
      return { ...status, user: await this.users.profile(session.userId) };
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
    return { user: await this.users.profile(user.id) };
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
    if (!user || !ok || !isStaff)
      throw new UnauthorizedException('Email or password is incorrect.');

    // TODO(PRD §20): second factor (WhatsApp or SMS code) for staff before production.
    const session = await this.sessions.create(user.id, 'password', req);
    this.sessions.setCookie(res, session.token, session.expiresAt);
    return { user: await this.users.profile(user.id) };
  }

  /* ---------- Everyone ---------- */

  @Get('me')
  @UseGuards(AuthGuard)
  me(@CurrentUser() user: AuthUser) {
    return this.users.profile(user.id);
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
