import {
  BadRequestException,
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
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { AuthGuard, CurrentUser, Roles } from '../auth/guards';
import type { AuthUser } from '../auth/session.service';
import { storeFor } from '../auth/store-access';
import { PrismaService } from '../prisma/prisma.service';
import { ReviewsService } from './reviews.service';

const ORDER_REF = /^WT-\d{6}-[A-Z0-9]{4,8}$/;

class PageQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  page?: number;
}

class StoreReviewsQuery extends PageQuery {
  @IsOptional()
  @Matches(/^[a-z0-9-]{2,60}$/)
  store?: string;

  @IsOptional()
  @IsIn(['all', 'unreplied', 'low'])
  filter?: 'all' | 'unreplied' | 'low';
}

class ReviewBody {
  @Matches(/^WT-\d{6}-[A-Z0-9]{4,8}-[A-Z]$/)
  subRef!: string;

  @IsUUID('4')
  productId!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  rating!: number;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  body?: string;
}

class TextBody {
  @IsString()
  @Length(2, 1000)
  text!: string;
}

class ReasonBody {
  @IsString()
  @Length(5, 300)
  reason!: string;
}

class ModerateBody {
  @IsIn(['hide', 'restore', 'dismiss'])
  action!: 'hide' | 'restore' | 'dismiss';

  @IsString()
  @Length(5, 300)
  note!: string;
}

/** Public: reviews on a product page. */
@Controller('products/:id/reviews')
export class ProductReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Get()
  list(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Query() q: PageQuery,
  ) {
    return this.reviews.forProduct(id, q.page ?? 1);
  }
}

/** Customers: rate what they received. */
@Controller('orders/:ref/reviews')
@UseGuards(AuthGuard)
@Roles('CUSTOMER')
export class OrderReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Param('ref') ref: string) {
    if (!ORDER_REF.test(ref))
      throw new BadRequestException('Invalid order reference');
    return this.reviews.forOrder(user.id, ref);
  }

  @Put()
  async save(
    @CurrentUser() user: AuthUser,
    @Param('ref') ref: string,
    @Body() body: ReviewBody,
  ) {
    if (!ORDER_REF.test(ref))
      throw new BadRequestException('Invalid order reference');
    await this.reviews.upsert(user.id, { orderRef: ref, ...body });
    return this.reviews.forOrder(user.id, ref);
  }
}

/** Seller Centre → Reviews. */
@Controller('merchant/reviews')
@UseGuards(AuthGuard)
@Roles('MERCHANT')
export class MerchantReviewsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reviews: ReviewsService,
  ) {}

  @Get()
  async list(@CurrentUser() user: AuthUser, @Query() q: StoreReviewsQuery) {
    const store = await storeFor(this.prisma, user, q.store);
    return this.reviews.forStore(store.id, q.filter ?? 'all', q.page ?? 1);
  }

  @Put(':id/reply')
  async reply(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() body: TextBody,
    @Query() q: StoreReviewsQuery,
  ) {
    const store = await storeFor(this.prisma, user, q.store);
    return this.reviews.reply(user, store.id, id, body.text);
  }

  @Post(':id/report')
  @HttpCode(200)
  async report(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() body: ReasonBody,
    @Query() q: StoreReviewsQuery,
  ) {
    const store = await storeFor(this.prisma, user, q.store);
    return this.reviews.report(store.id, id, body.reason);
  }
}

/** WakaTrade admins: reported reviews. */
@Controller('admin/reviews')
@UseGuards(AuthGuard)
@Roles('ADMIN')
export class AdminReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Get()
  list() {
    return this.reviews.reported();
  }

  @Post(':id/moderate')
  @HttpCode(200)
  moderate(
    @CurrentUser() admin: AuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() body: ModerateBody,
  ) {
    return this.reviews.moderate(admin, id, body.action, body.note.trim());
  }
}

@Module({
  controllers: [
    ProductReviewsController,
    OrderReviewsController,
    MerchantReviewsController,
    AdminReviewsController,
  ],
  providers: [ReviewsService],
  exports: [ReviewsService],
})
export class ReviewsModule {}
