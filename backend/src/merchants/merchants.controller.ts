import {
  Body,
  Controller,
  Get,
  HttpCode,
  Module,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { MerchantStatus } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { AuthGuard, CurrentUser, Roles } from '../auth/guards';
import { SessionService, type AuthUser } from '../auth/session.service';
import { RateLimiter } from '../common/rate-limit';
import { NIGERIAN_STATES } from '../common/nigeria';
import { PaymentsModule } from '../payments/payments.controller';
import { MerchantApplications } from './merchant-applications.service';
import { MerchantNotificationsController } from './notifications.controller';
import {
  StaffInvitesController,
  StoreSettingsController,
} from './store-settings.controller';
import { StoreSettingsService } from './store-settings.service';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

class ApplicationBody {
  @Transform(trim)
  @IsString()
  @Length(2, 80)
  businessName!: string;

  /** What the business sells, e.g. "Phones, earbuds and chargers". */
  @Transform(trim)
  @IsString()
  @Length(3, 120)
  sells!: string;

  @IsIn(NIGERIAN_STATES)
  state!: string;

  @Transform(trim)
  @IsString()
  @Length(2, 60)
  city!: string;

  @Transform(trim)
  @IsString()
  @Length(5, 200)
  businessAddress!: string;

  @IsBoolean()
  offersPickup!: boolean;

  /** CAC number, e.g. RC1234567 or BN3456789. Optional for unregistered sellers. */
  @IsOptional()
  @Transform(trim)
  @Matches(/^(RC|BN|IT)?\s?\d{4,8}$/i, {
    message: 'CAC numbers look like RC1234567 or BN3456789.',
  })
  cacNumber?: string;

  @Transform(trim)
  @IsString()
  @Length(2, 80)
  ownerName!: string;

  @IsEmail()
  @MaxLength(254)
  email!: string;

  @Matches(/^\d{6}$/, { message: 'Enter the 6-digit code from the email.' })
  emailCode!: string;

  @IsString()
  @MinLength(10, { message: 'Use at least 10 characters for your password.' })
  @MaxLength(200)
  password!: string;
}

class ListQuery {
  @IsOptional()
  @IsEnum(MerchantStatus)
  status?: MerchantStatus;
}

class ApproveBody {
  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}

class RejectBody {
  /** Shown to the applicant: what's wrong or missing. */
  @IsString()
  @Length(5, 300)
  reason!: string;
}

class SignupCodeBody {
  @Transform(trim)
  @IsEmail({}, { message: 'Enter a valid email address.' })
  @MaxLength(200)
  email!: string;
}

/**
 * Sell on WakaTrade with just an email (PRD §8.1): a code to the address, then
 * the business details. The new owner is signed in to Seller Centre at once;
 * the store stays pending until WakaTrade approves it.
 */
@Controller('merchant/signup')
export class MerchantSignupController {
  constructor(
    private readonly applications: MerchantApplications,
    private readonly sessions: SessionService,
    private readonly limiter: RateLimiter,
  ) {}

  @Post('code')
  @HttpCode(202)
  code(@Body() body: SignupCodeBody, @Req() req: Request) {
    return this.applications.sendSignupCode(body.email, req.ip ?? 'unknown');
  }

  @Post()
  async signup(
    @Body() body: ApplicationBody,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.limiter.hit(
      `seller-signup:ip:${req.ip ?? 'unknown'}`,
      10,
      3600,
      'Too many sign-ups from here. Try again in an hour.',
    );
    const { userId, store } = await this.applications.signup(body);
    const session = await this.sessions.create(userId, 'password', req);
    this.sessions.setCookie(res, session.token, session.expiresAt);
    return store;
  }
}

/** Apply to sell on WakaTrade (PRD §8.1), for someone already signed in. */
@Controller('merchant/applications')
@UseGuards(AuthGuard)
export class MerchantApplicationsController {
  constructor(private readonly applications: MerchantApplications) {}

  @Post()
  apply(@Body() body: ApplicationBody, @CurrentUser() user: AuthUser) {
    return this.applications.apply(user, body);
  }

  @Get('mine')
  mine(@CurrentUser() user: AuthUser) {
    return this.applications.mine(user);
  }
}

/** Merchant verification queue for administrators (PRD §9). */
@Controller('admin/merchants')
@UseGuards(AuthGuard)
@Roles('ADMIN')
export class AdminMerchantsController {
  constructor(private readonly applications: MerchantApplications) {}

  @Get()
  list(@Query() q: ListQuery) {
    return this.applications.list(q.status);
  }

  @Get(':id')
  detail(@Param('id', new ParseUUIDPipe({ version: '4' })) id: string) {
    return this.applications.view(id);
  }

  @Post(':id/approve')
  @HttpCode(200)
  approve(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() body: ApproveBody,
    @CurrentUser() admin: AuthUser,
  ) {
    return this.applications.decide(admin, id, 'approve', body.note);
  }

  @Post(':id/reject')
  @HttpCode(200)
  reject(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() body: RejectBody,
    @CurrentUser() admin: AuthUser,
  ) {
    return this.applications.decide(admin, id, 'reject', body.reason);
  }

  /** Hides an approved store's listings and stops new orders; owners are told why. */
  @Post(':id/suspend')
  @HttpCode(200)
  suspend(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() body: RejectBody,
    @CurrentUser() admin: AuthUser,
  ) {
    return this.applications.suspend(admin, id, body.reason.trim());
  }

  @Post(':id/reinstate')
  @HttpCode(200)
  reinstate(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() body: RejectBody,
    @CurrentUser() admin: AuthUser,
  ) {
    return this.applications.reinstate(admin, id, body.reason.trim());
  }
}

@Module({
  imports: [PaymentsModule],
  controllers: [
    MerchantSignupController,
    MerchantApplicationsController,
    AdminMerchantsController,
    StoreSettingsController,
    StaffInvitesController,
    MerchantNotificationsController,
  ],
  providers: [MerchantApplications, StoreSettingsService],
})
export class MerchantsModule {}
