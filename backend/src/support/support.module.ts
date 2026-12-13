import {
  Body,
  Controller,
  Get,
  HttpCode,
  Module,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SupportCaseStatus, SupportTopic } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  Length,
  Matches,
} from 'class-validator';
import { SUPPORT_HOURS } from '../agent/wording';
import { AuthGuard, CurrentUser, Roles } from '../auth/guards';
import type { AuthUser } from '../auth/session.service';
import { storeFor } from '../auth/store-access';
import { HOLD_MINUTES } from '../checkout/checkout.service';
import type { Env } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import { SupportService, type CustomerProblem } from './support.service';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
const CASE_REF = /^SC-\d{6}-[A-Z0-9]{6}$/;

class StoreQuery {
  @IsOptional()
  @Matches(/^[a-z0-9-]{2,60}$/)
  store?: string;
}

class StoreListQuery extends StoreQuery {
  @IsOptional()
  @IsIn(['open', 'resolved'])
  status?: 'open' | 'resolved';
}

class OpenBody {
  @IsEnum(SupportTopic)
  topic!: SupportTopic;

  @Transform(trim)
  @IsString()
  @Length(5, 120, {
    message: 'Give the case a short title (5–120 characters).',
  })
  subject!: string;

  @Transform(trim)
  @IsString()
  @Length(10, 3000, { message: 'Describe the problem in 10–3,000 characters.' })
  body!: string;

  /** An order or sub-order reference, e.g. WT-261212-K7Q2M9 or WT-261212-K7Q2M9-A. */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && value.trim()
      ? value.trim().toUpperCase()
      : undefined,
  )
  @Matches(/^WT-\d{6}-[A-Z0-9]{4,8}(-[A-Z])?$/, {
    message: 'Order references look like WT-261212-K7Q2M9.',
  })
  orderRef?: string;
}

class TextBody {
  @Transform(trim)
  @IsString()
  @Length(1, 3000)
  text!: string;
}

class ResolveBody {
  /** What was done, for the store and the record. */
  @Transform(trim)
  @IsString()
  @Length(5, 300)
  note!: string;
}

class StaffListQuery {
  @IsOptional()
  @IsIn(['OPEN', 'ANSWERED', 'RESOLVED', 'ALL'])
  status?: SupportCaseStatus | 'ALL';
}

class RefParam {
  @Matches(CASE_REF)
  ref!: string;
}

/** Seller Centre → Help: the store's cases with WakaTrade support. */
@Controller('merchant/support')
@UseGuards(AuthGuard)
@Roles('MERCHANT')
export class MerchantSupportController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly support: SupportService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /** Live platform settings the help guides quote, so they never go stale. */
  @Get('facts')
  facts() {
    return {
      acceptWindowHours: this.config.get('ACCEPT_WINDOW_HOURS', {
        infer: true,
      }),
      acceptReminderMinutes: this.config.get('ACCEPT_REMINDER_MINUTES', {
        infer: true,
      }),
      holdMinutes: HOLD_MINUTES,
      supportHours: 'Monday to Saturday, 8am to 8pm (Lagos time)',
      supportDays: SUPPORT_HOURS.days,
    };
  }

  @Get('cases')
  async list(@CurrentUser() user: AuthUser, @Query() q: StoreListQuery) {
    const store = await storeFor(this.prisma, user, q.store);
    return this.support.listForStore(store.id, q.status);
  }

  @Post('cases')
  async open(
    @CurrentUser() user: AuthUser,
    @Query() q: StoreQuery,
    @Body() b: OpenBody,
  ) {
    const store = await storeFor(this.prisma, user, q.store);
    return this.support.open(store, user, b);
  }

  @Get('cases/:ref')
  async detail(
    @CurrentUser() user: AuthUser,
    @Param() p: RefParam,
    @Query() q: StoreQuery,
  ) {
    const store = await storeFor(this.prisma, user, q.store);
    return this.support.detailForStore(store.id, p.ref);
  }

  @Post('cases/:ref/messages')
  @HttpCode(200)
  async reply(
    @CurrentUser() user: AuthUser,
    @Param() p: RefParam,
    @Query() q: StoreQuery,
    @Body() b: TextBody,
  ) {
    const store = await storeFor(this.prisma, user, q.store);
    return this.support.storeReply(store.id, user, p.ref, b.text);
  }

  @Post('cases/:ref/resolve')
  @HttpCode(200)
  async resolve(
    @CurrentUser() user: AuthUser,
    @Param() p: RefParam,
    @Query() q: StoreQuery,
  ) {
    const store = await storeFor(this.prisma, user, q.store);
    return this.support.storeResolve(store.id, user, p.ref);
  }
}

class CustomerCaseBody {
  /** The order or the store's part of it, e.g. WT-261212-K7Q2M9 or …-A. */
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @Matches(/^WT-\d{6}-[A-Z0-9]{4,8}(-[A-Z])?$/)
  orderRef!: string;

  @IsIn(['not_received', 'wrong_item', 'damaged', 'refund', 'payment', 'other'])
  problem!: CustomerProblem;

  @Transform(trim)
  @IsString()
  @Length(10, 3000, {
    message: 'Tell us what happened in 10–3,000 characters.',
  })
  body!: string;
}

/** Customers: "Get help with this order" and the conversation that follows. */
@Controller('support/cases')
@UseGuards(AuthGuard)
@Roles('CUSTOMER')
export class CustomerSupportController {
  constructor(private readonly support: SupportService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.support.listForCustomer(user.id);
  }

  @Post()
  open(@CurrentUser() user: AuthUser, @Body() b: CustomerCaseBody) {
    return this.support.openForCustomer(user, b);
  }

  @Get(':ref')
  detail(@CurrentUser() user: AuthUser, @Param() p: RefParam) {
    return this.support.detailForCustomer(user.id, p.ref);
  }

  @Post(':ref/messages')
  @HttpCode(200)
  reply(
    @CurrentUser() user: AuthUser,
    @Param() p: RefParam,
    @Body() b: TextBody,
  ) {
    return this.support.customerReply(user, p.ref, b.text);
  }
}

/** WakaTrade staff: seller support cases. */
@Controller('admin/support/cases')
@UseGuards(AuthGuard)
@Roles('ADMIN', 'SUPPORT')
export class AdminSupportCasesController {
  constructor(private readonly support: SupportService) {}

  @Get()
  list(@Query() q: StaffListQuery) {
    return this.support.listForStaff(q.status ?? 'OPEN');
  }

  @Get(':ref')
  detail(@Param() p: RefParam) {
    return this.support.detailForStaff(p.ref);
  }

  @Post(':ref/reply')
  @HttpCode(200)
  reply(
    @CurrentUser() staff: AuthUser,
    @Param() p: RefParam,
    @Body() b: TextBody,
  ) {
    return this.support.staffReply(staff, p.ref, b.text);
  }

  @Post(':ref/resolve')
  @HttpCode(200)
  resolve(
    @CurrentUser() staff: AuthUser,
    @Param() p: RefParam,
    @Body() b: ResolveBody,
  ) {
    return this.support.staffResolve(staff, p.ref, b.note);
  }
}

@Module({
  controllers: [
    MerchantSupportController,
    AdminSupportCasesController,
    CustomerSupportController,
  ],
  providers: [SupportService],
})
export class SupportModule {}
