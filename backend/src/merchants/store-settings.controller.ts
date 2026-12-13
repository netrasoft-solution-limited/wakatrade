import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import type { Request } from 'express';
import { AuthGuard, CurrentUser, Roles } from '../auth/guards';
import type { AuthUser } from '../auth/session.service';
import { NIGERIAN_STATES } from '../common/nigeria';
import { RateLimiter } from '../common/rate-limit';
import {
  MAX_DELIVERY_FEE_KOBO,
  StoreSettingsService,
} from './store-settings.service';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

class StoreQuery {
  @IsOptional()
  @Matches(/^[a-z0-9-]{2,60}$/)
  store?: string;
}

class ProfileBody {
  @Transform(trim)
  @IsString()
  @Length(2, 80)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @Transform(trim)
  @IsString()
  @Length(3, 120)
  sells!: string;

  @Transform(trim)
  @IsString()
  @Length(2, 60)
  city!: string;

  @IsIn(NIGERIAN_STATES)
  state!: string;

  @Transform(trim)
  @IsString()
  @Length(5, 200)
  businessAddress!: string;

  /** Shown to customers for questions about orders. */
  @IsOptional()
  @IsString()
  @MaxLength(20)
  contactPhone?: string;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === '' ? undefined : value,
  )
  @IsEmail()
  @MaxLength(254)
  contactEmail?: string;
}

class RateDto {
  @IsIn(NIGERIAN_STATES)
  state!: string;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(MAX_DELIVERY_FEE_KOBO)
  feeKobo!: number;

  /** e.g. "1–2 days" */
  @Transform(trim)
  @IsString()
  @Length(2, 40)
  etaText!: string;
}

class DeliveryBody {
  @IsArray()
  @ArrayMaxSize(37)
  @ValidateNested({ each: true })
  @Type(() => RateDto)
  rates!: RateDto[];

  /** null = no pickup. */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  pickupAddress?: string | null;
}

class InviteBody {
  @Transform(trim)
  @IsString()
  @Length(2, 80)
  name!: string;

  @IsEmail()
  @MaxLength(254)
  email!: string;
}

class PayoutBody {
  @Matches(/^[0-9A-Za-z]{2,10}$/)
  bankCode!: string;

  @Matches(/^\d{10}$/, { message: 'Account numbers are 10 digits (NUBAN).' })
  accountNumber!: string;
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

/** Seller Centre → Settings. Team members read; owners change (checked in the service). */
@Controller('merchant/settings')
@UseGuards(AuthGuard)
@Roles('MERCHANT')
export class StoreSettingsController {
  constructor(private readonly settings: StoreSettingsService) {}

  @Get()
  get(@CurrentUser() user: AuthUser, @Query() q: StoreQuery) {
    return this.settings.get(user, q.store);
  }

  /** New-store checklist for the Seller Centre overview. */
  @Get('setup')
  setup(@CurrentUser() user: AuthUser, @Query() q: StoreQuery) {
    return this.settings.setup(user, q.store);
  }

  @Put('profile')
  profile(
    @CurrentUser() user: AuthUser,
    @Query() q: StoreQuery,
    @Body() body: ProfileBody,
  ) {
    return this.settings.updateProfile(user, q.store, body);
  }

  @Put('delivery')
  delivery(
    @CurrentUser() user: AuthUser,
    @Query() q: StoreQuery,
    @Body() body: DeliveryBody,
  ) {
    return this.settings.updateDelivery(user, q.store, {
      rates: body.rates,
      pickupAddress: body.pickupAddress ?? null,
    });
  }

  @Post('team/invites')
  invite(
    @CurrentUser() user: AuthUser,
    @Query() q: StoreQuery,
    @Body() body: InviteBody,
  ) {
    return this.settings.invite(user, q.store, body);
  }

  @Delete('team/invites/:id')
  revoke(
    @CurrentUser() user: AuthUser,
    @Query() q: StoreQuery,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.settings.revokeInvite(user, q.store, id);
  }

  @Delete('team/members/:userId')
  remove(
    @CurrentUser() user: AuthUser,
    @Query() q: StoreQuery,
    @Param('userId', new ParseUUIDPipe({ version: '4' })) userId: string,
  ) {
    return this.settings.removeMember(user, q.store, userId);
  }

  @Get('payout/banks')
  banks() {
    return this.settings.banks();
  }

  /** Look up the account name without saving. */
  @Post('payout/resolve')
  @HttpCode(200)
  resolve(
    @CurrentUser() user: AuthUser,
    @Query() q: StoreQuery,
    @Body() body: PayoutBody,
  ) {
    return this.settings.resolve(
      user,
      q.store,
      body.bankCode,
      body.accountNumber,
    );
  }

  @Put('payout')
  payout(
    @CurrentUser() user: AuthUser,
    @Query() q: StoreQuery,
    @Body() body: PayoutBody,
  ) {
    return this.settings.savePayout(
      user,
      q.store,
      body.bankCode,
      body.accountNumber,
    );
  }
}

/** Public: open and accept a team invitation from the emailed link. */
@Controller('staff-invites')
export class StaffInvitesController {
  constructor(
    private readonly settings: StoreSettingsService,
    private readonly limiter: RateLimiter,
  ) {}

  @Get(':token')
  async info(@Param('token') token: string, @Req() req: Request) {
    await this.limiter.hit(
      `invite-open:${req.ip ?? 'x'}`,
      60,
      900,
      'Too many requests. Try again later.',
    );
    return this.settings.inviteInfo(token);
  }

  @Post(':token/accept')
  @HttpCode(200)
  async accept(
    @Param('token') token: string,
    @Body() body: AcceptBody,
    @Req() req: Request,
  ) {
    await this.limiter.hit(
      `invite-accept:${req.ip ?? 'x'}`,
      20,
      900,
      'Too many attempts. Try again later.',
    );
    return this.settings.acceptInvite(token, body);
  }
}
