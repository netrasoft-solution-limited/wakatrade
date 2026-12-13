import {
  BadRequestException,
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
import { FulfilmentStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { AuthGuard, CurrentUser, Roles } from '../auth/guards';
import type { AuthUser } from '../auth/session.service';
import { AcceptanceDeadlineService } from './acceptance-deadline.service';
import { MerchantFinanceController } from './finance.controller';
import { MerchantAnalyticsController } from './analytics.controller';
import { MerchantCustomersController } from './customers.controller';
import { MerchantOverviewController } from './overview.controller';
import { MerchantShipmentsController } from './shipments.controller';
import { FulfilmentService, TABS, type Tab } from './fulfilment.service';
import { REJECT_REASONS, type RejectReason } from './transitions';

const SUB_REF = /^WT-\d{6}-[A-Z0-9]{4,8}-[A-Z]$/;

class ListQuery {
  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9-]{2,60}$/)
  store?: string;

  @IsOptional()
  @IsIn(Object.keys(TABS))
  tab?: Tab;

  /** Comma-separated fulfilment statuses, e.g. ACCEPTED,PREPARING. */
  @IsOptional()
  @Matches(/^[A-Z_]+(,[A-Z_]+)*$/)
  status?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  q?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  pageSize?: number;
}

class RejectBody {
  @IsIn(REJECT_REASONS)
  reason!: RejectReason;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}

class DispatchBody {
  @IsString()
  @Length(2, 80)
  courier!: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  contact?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  trackingRef?: string;
}

class NoteBody {
  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}

class CustomerCancelBody {
  /** The store's part of the order, e.g. WT-261212-K7Q2M9-A. */
  @Matches(/^WT-\d{6}-[A-Z0-9]{4,8}-[A-Z]$/)
  subRef!: string;
}

/** Customers: cancel a store's part of a paid order before the store accepts it. */
@Controller('orders')
@UseGuards(AuthGuard)
@Roles('CUSTOMER')
export class CustomerOrderActionsController {
  constructor(private readonly fulfilment: FulfilmentService) {}

  @Post(':ref/cancel')
  @HttpCode(200)
  async cancel(
    @CurrentUser() user: AuthUser,
    @Param('ref') ref: string,
    @Body() b: CustomerCancelBody,
  ) {
    if (!b.subRef.startsWith(`${ref}-`))
      throw new BadRequestException('That part isn’t from this order.');
    await this.fulfilment.cancelByCustomer(user.id, b.subRef);
    return { cancelled: b.subRef };
  }
}

/** Seller Centre order handling (PRD §8.4). Merchants see only their own stores' sub-orders. */
@Controller('merchant/orders')
@UseGuards(AuthGuard)
@Roles('MERCHANT')
export class FulfilmentController {
  constructor(private readonly fulfilment: FulfilmentService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() q: ListQuery) {
    return this.fulfilment.list(user, {
      store: q.store,
      tab: q.tab ?? 'action',
      statuses: q.status
        ?.split(',')
        .filter((x): x is FulfilmentStatus =>
          (Object.values(FulfilmentStatus) as string[]).includes(x),
        ),
      q: q.q?.trim() || undefined,
      page: q.page ?? 1,
      pageSize: q.pageSize ?? 20,
    });
  }

  @Get(':ref')
  one(@CurrentUser() user: AuthUser, @Param('ref') ref: string) {
    return this.fulfilment.detail(user, checkRef(ref));
  }

  @Post(':ref/accept')
  @HttpCode(200)
  accept(@CurrentUser() user: AuthUser, @Param('ref') ref: string) {
    return this.fulfilment.act(user, checkRef(ref), 'accept', {});
  }

  @Post(':ref/reject')
  @HttpCode(200)
  reject(
    @CurrentUser() user: AuthUser,
    @Param('ref') ref: string,
    @Body() body: RejectBody,
  ) {
    return this.fulfilment.act(user, checkRef(ref), 'reject', body);
  }

  @Post(':ref/prepare')
  @HttpCode(200)
  prepare(@CurrentUser() user: AuthUser, @Param('ref') ref: string) {
    return this.fulfilment.act(user, checkRef(ref), 'prepare', {});
  }

  @Post(':ref/ready')
  @HttpCode(200)
  ready(@CurrentUser() user: AuthUser, @Param('ref') ref: string) {
    return this.fulfilment.act(user, checkRef(ref), 'ready', {});
  }

  @Post(':ref/dispatch')
  @HttpCode(200)
  dispatch(
    @CurrentUser() user: AuthUser,
    @Param('ref') ref: string,
    @Body() body: DispatchBody,
  ) {
    return this.fulfilment.act(user, checkRef(ref), 'dispatch', body);
  }

  @Post(':ref/deliver')
  @HttpCode(200)
  deliver(
    @CurrentUser() user: AuthUser,
    @Param('ref') ref: string,
    @Body() body: NoteBody,
  ) {
    return this.fulfilment.act(user, checkRef(ref), 'deliver', body);
  }

  @Post(':ref/failed-attempt')
  @HttpCode(200)
  failedAttempt(
    @CurrentUser() user: AuthUser,
    @Param('ref') ref: string,
    @Body() body: NoteBody,
  ) {
    return this.fulfilment.act(user, checkRef(ref), 'failed_attempt', body);
  }

  @Post(':ref/retry-delivery')
  @HttpCode(200)
  retryDelivery(@CurrentUser() user: AuthUser, @Param('ref') ref: string) {
    return this.fulfilment.act(user, checkRef(ref), 'retry_delivery', {});
  }
}

function checkRef(ref: string) {
  if (!SUB_REF.test(ref))
    throw new BadRequestException('Invalid sub-order reference');
  return ref;
}

@Module({
  controllers: [
    FulfilmentController,
    CustomerOrderActionsController,
    MerchantFinanceController,
    MerchantOverviewController,
    MerchantCustomersController,
    MerchantShipmentsController,
    MerchantAnalyticsController,
  ],
  providers: [FulfilmentService, AcceptanceDeadlineService],
  exports: [FulfilmentService, AcceptanceDeadlineService],
})
export class FulfilmentModule {}
