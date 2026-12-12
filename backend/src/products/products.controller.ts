import {
  Body,
  Controller,
  Get,
  HttpCode,
  Module,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ProductStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsEnum,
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
import { MerchantProductsService } from './merchant-products.service';
import { ModerationService, type QueueKind } from './moderation.service';
import { ProductInput, StockBody } from './product-input';

class StoreQuery {
  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9-]{2,60}$/)
  store?: string;
}

class ListQuery extends StoreQuery {
  @IsOptional()
  @IsEnum(ProductStatus)
  status?: ProductStatus;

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

/** Seller Centre listings (PRD §8.3). A merchant sees only their own stores' products. */
@Controller('merchant/products')
@UseGuards(AuthGuard)
@Roles('MERCHANT')
export class MerchantProductsController {
  constructor(private readonly products: MerchantProductsService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() q: ListQuery) {
    return this.products.list(user, {
      store: q.store,
      status: q.status,
      q: q.q?.trim() || undefined,
      page: q.page ?? 1,
      pageSize: q.pageSize ?? 20,
    });
  }

  @Post()
  create(
    @CurrentUser() user: AuthUser,
    @Query() q: StoreQuery,
    @Body() body: ProductInput,
  ) {
    return this.products.create(user, q.store, body);
  }

  @Get(':id')
  one(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.products.detail(user, id);
  }

  /** Save the whole form. Live listings: stock now, content as a pending revision. */
  @Put(':id')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ProductInput,
  ) {
    return this.products.update(user, id, body);
  }

  @Post(':id/stock')
  @HttpCode(200)
  stock(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: StockBody,
  ) {
    return this.products.adjust(user, id, body.adjustments);
  }

  @Post(':id/submit')
  @HttpCode(200)
  submit(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.products.submit(user, id);
  }

  @Post(':id/revision/withdraw')
  @HttpCode(200)
  withdraw(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.products.withdrawRevision(user, id);
  }

  @Post(':id/archive')
  @HttpCode(200)
  archive(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.products.archive(user, id);
  }

  @Post(':id/restore')
  @HttpCode(200)
  restore(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.products.restore(user, id);
  }
}

class QueueQuery {
  @IsOptional()
  @IsIn(['new', 'edit'])
  kind?: QueueKind;
}

class DecisionBody {
  /** The `version` shown in the review (queue item or detail). */
  @IsInt()
  @Min(1)
  version!: number;
}

class RejectBody extends DecisionBody {
  /** Shown to the merchant: what to fix. */
  @IsString()
  @Length(5, 500)
  note!: string;
}

class RemoveBody {
  @IsString()
  @Length(5, 500)
  note!: string;
}

class AuditQuery {
  @IsOptional()
  @IsString()
  @MaxLength(40)
  targetType?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  targetId?: string;
}

/** Admin product moderation (PRD §9). Decisions are audited. */
@Controller('admin')
@UseGuards(AuthGuard)
@Roles('ADMIN')
export class AdminModerationController {
  constructor(private readonly moderation: ModerationService) {}

  @Get('moderation')
  queue(@Query() q: QueueQuery) {
    return this.moderation.queue(q.kind);
  }

  @Get('moderation/products/:id')
  one(@Param('id', ParseUUIDPipe) id: string) {
    return this.moderation.detail(id);
  }

  @Post('moderation/products/:id/approve')
  @HttpCode(200)
  approve(
    @CurrentUser() admin: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: DecisionBody,
  ) {
    return this.moderation.approve(admin, id, body.version);
  }

  @Post('moderation/products/:id/reject')
  @HttpCode(200)
  reject(
    @CurrentUser() admin: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RejectBody,
  ) {
    return this.moderation.reject(admin, id, body.version, body.note.trim());
  }

  @Post('moderation/products/:id/remove')
  @HttpCode(200)
  remove(
    @CurrentUser() admin: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RemoveBody,
  ) {
    return this.moderation.remove(admin, id, body.note.trim());
  }
}

/** Read-only audit trail for admins (PRD §16.5). */
@Controller('admin/audit')
@UseGuards(AuthGuard)
@Roles('ADMIN')
export class AdminAuditController {
  constructor(private readonly moderation: ModerationService) {}

  @Get()
  async list(@Query() q: AuditQuery) {
    return this.moderation.auditTrail(q.targetType, q.targetId);
  }
}

@Module({
  controllers: [
    MerchantProductsController,
    AdminModerationController,
    AdminAuditController,
  ],
  providers: [MerchantProductsService, ModerationService],
  exports: [MerchantProductsService, ModerationService],
})
export class ProductsModule {}
