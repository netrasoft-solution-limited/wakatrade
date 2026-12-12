import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Prisma, PromotionType } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { AuthGuard, CurrentUser, Roles } from '../auth/guards';
import type { AuthUser } from '../auth/session.service';
import { membershipFor, requireOwner, storeFor } from '../auth/store-access';
import { kobo } from '../common/money';
import { PrismaService } from '../prisma/prisma.service';
import { describe, isLive } from './promotion-rules';
import { normaliseCode } from './promotions.service';

const toCode = ({ value }: { value: unknown }) =>
  typeof value === 'string' && value.trim() ? normaliseCode(value) : undefined;

class StoreQuery {
  @IsOptional()
  @Matches(/^[a-z0-9-]{2,60}$/)
  store?: string;
}

class CreateBody {
  @IsString()
  @Length(2, 60)
  name!: string;

  /** Leave empty for an automatic promotion (no code needed). */
  @IsOptional()
  @Transform(toCode)
  @Matches(/^[A-Z0-9]{3,20}$/, {
    message: 'Codes are 3–20 letters and numbers, e.g. ADA10.',
  })
  code?: string;

  @IsEnum(PromotionType)
  type!: PromotionType;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(90)
  percentOff?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(5_000) // ₦50
  @Max(100_000_000)
  amountOffKobo?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(5_000)
  @Max(100_000_000)
  maxDiscountKobo?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1_000_000_000)
  minSpendKobo?: number;

  @IsOptional()
  @IsISO8601()
  startsAt?: string;

  @IsOptional()
  @IsISO8601()
  endsAt?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  totalLimit?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  perCustomerLimit?: number;
}

class UpdateBody {
  @IsOptional()
  @IsString()
  @Length(2, 60)
  name?: string;

  /** null to run until paused. */
  @IsOptional()
  @IsISO8601()
  endsAt?: string | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  totalLimit?: number | null;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

type PromoRow = Prisma.PromotionGetPayload<object>;

const statusOf = (p: PromoRow, now = new Date()) =>
  !p.active
    ? 'PAUSED'
    : p.endsAt && p.endsAt <= now
      ? 'ENDED'
      : p.startsAt > now
        ? 'SCHEDULED'
        : p.totalLimit !== null && p.usedCount >= p.totalLimit
          ? 'USED_UP'
          : 'ACTIVE';

/** Seller Centre → Promotions. Everyone on the team can see them; owners create and change them. */
@Controller('merchant/promotions')
@UseGuards(AuthGuard)
@Roles('MERCHANT')
export class MerchantPromotionsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list(@CurrentUser() user: AuthUser, @Query() q: StoreQuery) {
    const store = await storeFor(this.prisma, user, q.store);
    const promos = await this.prisma.promotion.findMany({
      where: { merchantId: store.id },
      orderBy: { createdAt: 'desc' },
    });
    // Results from orders that used each promotion and still count (paid, not rejected or cancelled).
    const stats = await this.prisma.$queryRaw<
      { promotionId: string; orders: number; discount: bigint; sales: bigint }[]
    >`
      SELECT r."promotionId", COUNT(*)::int AS orders, SUM(r."discountKobo")::bigint AS discount,
             SUM((SELECT SUM(oi.qty * oi."unitPriceKobo") FROM "OrderItem" oi WHERE oi."merchantOrderId" = mo.id))::bigint AS sales
      FROM "PromotionRedemption" r
      JOIN "MerchantOrder" mo ON mo.id = r."merchantOrderId"
      JOIN "Order" o ON o.id = mo."orderId"
      WHERE mo."merchantId" = ${store.id}::uuid AND r."releasedAt" IS NULL AND o."paidAt" IS NOT NULL
        AND mo."fulfilmentStatus" NOT IN ('REJECTED', 'CANCELLED')
      GROUP BY 1`;
    return promos.map((p) => {
      const st = stats.find((x) => x.promotionId === p.id);
      return {
        ...view(p),
        results: {
          orders: st?.orders ?? 0,
          discountKobo: st ? kobo(st.discount) : 0,
          salesKobo: st ? kobo(st.sales) : 0,
        },
      };
    });
  }

  @Post()
  async create(
    @CurrentUser() user: AuthUser,
    @Query() q: StoreQuery,
    @Body() b: CreateBody,
  ) {
    const { store, role } = await membershipFor(this.prisma, user, q.store);
    requireOwner(role);
    if (b.type === 'PERCENT' && !b.percentOff)
      throw new BadRequestException('Set the percentage off (1–90).');
    if (b.type === 'FIXED' && !b.amountOffKobo)
      throw new BadRequestException('Set the amount off.');
    const startsAt = b.startsAt ? new Date(b.startsAt) : new Date();
    const endsAt = b.endsAt ? new Date(b.endsAt) : null;
    if (endsAt && endsAt <= startsAt)
      throw new BadRequestException('The end must be after the start.');

    try {
      const p = await this.prisma.$transaction(async (tx) => {
        const created = await tx.promotion.create({
          data: {
            merchantId: store.id,
            name: b.name.trim(),
            code: b.code ?? null,
            type: b.type,
            percentOff: b.type === 'PERCENT' ? b.percentOff : null,
            amountOffKobo: b.type === 'FIXED' ? BigInt(b.amountOffKobo!) : null,
            maxDiscountKobo:
              b.type === 'PERCENT' && b.maxDiscountKobo
                ? BigInt(b.maxDiscountKobo)
                : null,
            minSpendKobo: BigInt(b.minSpendKobo ?? 0),
            startsAt,
            endsAt,
            totalLimit: b.totalLimit ?? null,
            // A code is once per customer unless the owner says otherwise; automatic ones apply every time.
            perCustomerLimit: b.perCustomerLimit ?? (b.code ? 1 : null),
            createdById: user.id,
          },
        });
        await tx.auditLog.create({
          data: {
            actorId: user.id,
            actorRole: 'MERCHANT',
            action: 'promotion.created',
            targetType: 'Promotion',
            targetId: created.id,
            data: {
              name: created.name,
              code: created.code,
              label: describe(created),
            },
          },
        });
        return created;
      });
      return view(p);
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002'
      )
        throw new ConflictException({
          code: 'CODE_TAKEN',
          message: 'That code is already used on WakaTrade. Try another.',
        });
      throw e;
    }
  }

  /** Name, end date, overall limit and pause/resume. The discount itself can't change once created. */
  @Patch(':id')
  async update(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Query() q: StoreQuery,
    @Body() b: UpdateBody,
  ) {
    const { store, role } = await membershipFor(this.prisma, user, q.store);
    requireOwner(role);
    const p = await this.prisma.promotion.findUnique({ where: { id } });
    if (!p || p.merchantId !== store.id)
      throw new NotFoundException('Promotion not found');
    const endsAt =
      b.endsAt === undefined
        ? undefined
        : b.endsAt === null
          ? null
          : new Date(b.endsAt);
    if (endsAt && endsAt <= p.startsAt)
      throw new BadRequestException('The end must be after the start.');
    if (b.totalLimit != null && b.totalLimit < p.usedCount)
      throw new BadRequestException(
        `It has already been used ${p.usedCount} times; the limit can’t be lower.`,
      );
    const updated = await this.prisma.$transaction(async (tx) => {
      const u = await tx.promotion.update({
        where: { id },
        data: {
          ...(b.name ? { name: b.name.trim() } : {}),
          ...(endsAt !== undefined ? { endsAt } : {}),
          ...(b.totalLimit !== undefined ? { totalLimit: b.totalLimit } : {}),
          ...(b.active !== undefined ? { active: b.active } : {}),
        },
      });
      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorRole: 'MERCHANT',
          action: 'promotion.updated',
          targetType: 'Promotion',
          targetId: id,
          data: JSON.parse(JSON.stringify(b)) as Prisma.InputJsonValue,
        },
      });
      return u;
    });
    return view(updated);
  }
}

/** Public: a store's automatic promotions, for its product pages. Codes stay private. */
@Controller('stores/:slug/promotions')
export class StorePromotionsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list(@Param('slug') slug: string) {
    if (!/^[a-z0-9-]{1,60}$/.test(slug))
      throw new NotFoundException('Store not found');
    const now = new Date();
    const promos = await this.prisma.promotion.findMany({
      where: {
        merchant: { slug, status: 'APPROVED' },
        code: null,
        active: true,
        startsAt: { lte: now },
      },
    });
    return promos
      .filter(
        (p) =>
          isLive(p, now) &&
          (p.totalLimit === null || p.usedCount < p.totalLimit),
      )
      .map((p) => ({ name: p.name, label: describe(p), endsAt: p.endsAt }));
  }
}

function view(p: PromoRow) {
  return {
    id: p.id,
    name: p.name,
    code: p.code,
    automatic: p.code === null,
    type: p.type,
    percentOff: p.percentOff,
    amountOffKobo: p.amountOffKobo === null ? null : kobo(p.amountOffKobo),
    maxDiscountKobo:
      p.maxDiscountKobo === null ? null : kobo(p.maxDiscountKobo),
    minSpendKobo: kobo(p.minSpendKobo),
    label: describe(p),
    startsAt: p.startsAt,
    endsAt: p.endsAt,
    totalLimit: p.totalLimit,
    perCustomerLimit: p.perCustomerLimit,
    usedCount: p.usedCount,
    active: p.active,
    status: statusOf(p),
  };
}
