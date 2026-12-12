import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import type { CommissionRule, Prisma } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsISO8601,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { AuthGuard, CurrentUser, Roles } from '../auth/guards';
import type { AuthUser } from '../auth/session.service';
import { storeFor } from '../auth/store-access';
import { FALLBACK_COMMISSION_BPS } from '../checkout/commission';
import { PrismaService } from '../prisma/prisma.service';

type Tx = Prisma.TransactionClient;
type Scope = 'default' | 'category' | 'store';
/** Serialises rate changes so two admins can't leave overlapping rules. */
const COMMISSION_LOCK = 7_340_002;
const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

class SetRuleBody {
  @IsIn(['default', 'category', 'store'])
  scope!: Scope;

  @IsOptional()
  @IsUUID('4')
  categoryId?: string;

  @IsOptional()
  @Matches(/^[a-z0-9-]{2,60}$/)
  merchantSlug?: string;

  /** e.g. 7.5 for 7.5%. */
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(50)
  ratePercent!: number;

  /** When it starts; now if left out. Up to a year ahead. */
  @IsOptional()
  @IsISO8601()
  effectiveFrom?: string;

  @Transform(trim)
  @IsString()
  @Length(5, 300)
  note!: string;
}

class NoteBody {
  @Transform(trim)
  @IsString()
  @Length(5, 300)
  note!: string;
}

class StoreQuery {
  @IsOptional()
  @Matches(/^[a-z0-9-]{2,60}$/)
  store?: string;
}

const pct = (bps: number) => bps / 100;
const scopeOf = (r: CommissionRule): Scope =>
  r.merchantId ? 'store' : r.categoryId ? 'category' : 'default';
const scopeWhere = (r: {
  merchantId: string | null;
  categoryId: string | null;
}): Prisma.CommissionRuleWhereInput => ({
  merchantId: r.merchantId,
  categoryId: r.categoryId,
});
const active = (now: Date): Prisma.CommissionRuleWhereInput => ({
  effectiveFrom: { lte: now },
  OR: [{ effectiveTo: null }, { effectiveTo: { gt: now } }],
});

/**
 * Admin → Commission: the platform default rate, and overrides for categories
 * and individual stores (store beats category beats default). Changes take
 * effect now or on a chosen date; orders keep the rate they were placed at.
 */
@Controller('admin/commission')
@UseGuards(AuthGuard)
@Roles('ADMIN')
export class AdminCommissionController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async overview() {
    const now = new Date();
    const current = await this.prisma.commissionRule.findMany({
      where: {
        OR: [active(now), { effectiveFrom: { gt: now } }],
      },
      orderBy: { effectiveFrom: 'asc' },
      include: {
        category: { select: { name: true } },
        merchant: { select: { name: true, slug: true } },
      },
    });
    const view = (r: (typeof current)[number]) => ({
      id: r.id,
      scope: scopeOf(r),
      categoryId: r.categoryId,
      category: r.category?.name ?? null,
      store: r.merchant
        ? { name: r.merchant.name, slug: r.merchant.slug }
        : null,
      ratePercent: pct(r.rateBps),
      effectiveFrom: r.effectiveFrom,
      effectiveTo: r.effectiveTo,
      scheduled: r.effectiveFrom > now,
    });
    const [categories, history] = await Promise.all([
      this.prisma.category.findMany({
        orderBy: { name: 'asc' },
        select: { id: true, name: true },
      }),
      this.prisma.auditLog.findMany({
        where: { action: { in: ['commission.set', 'commission.removed'] } },
        orderBy: { createdAt: 'desc' },
        take: 30,
        include: { actor: { select: { name: true } } },
      }),
    ]);
    const rules = current.map(view);
    const defaultRule = rules.find(
      (r) => r.scope === 'default' && !r.scheduled,
    );
    return {
      defaultPercent: defaultRule?.ratePercent ?? pct(FALLBACK_COMMISSION_BPS),
      rules,
      categories,
      history: history.map((h) => ({
        at: h.createdAt,
        by: h.actor?.name ?? 'Someone',
        action: h.action,
        data: h.data,
      })),
    };
  }

  @Post('rules')
  async set(@CurrentUser() admin: AuthUser, @Body() b: SetRuleBody) {
    const now = new Date();
    const from = b.effectiveFrom ? new Date(b.effectiveFrom) : now;
    if (from < new Date(now.getTime() - 60_000))
      throw new BadRequestException('The start can’t be in the past.');
    if (from > new Date(now.getTime() + 366 * 86_400_000))
      throw new BadRequestException('Choose a start within the next year.');
    const scope = await this.resolveScope(b);
    const rateBps = Math.round(b.ratePercent * 100);

    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${COMMISSION_LOCK})`;
      // A new change replaces anything already scheduled for this scope…
      await tx.commissionRule.deleteMany({
        where: { ...scopeWhere(scope), effectiveFrom: { gt: now } },
      });
      // …and the rule in force now ends when the new one starts.
      await tx.commissionRule.updateMany({
        where: { ...scopeWhere(scope), ...active(now) },
        data: { effectiveTo: from },
      });
      const created = await tx.commissionRule.create({
        data: {
          merchantId: scope.merchantId,
          categoryId: scope.categoryId,
          rateBps,
          effectiveFrom: from,
          createdById: admin.id,
        },
      });
      await this.audit(tx, admin, 'commission.set', created.id, {
        scope: b.scope,
        target: scope.label,
        ratePercent: b.ratePercent,
        effectiveFrom: from.toISOString(),
        note: b.note,
      });
    });
    return this.overview();
  }

  /** Ends a category or store override (it falls back to the next rule). */
  @Post('rules/:id/remove')
  @HttpCode(200)
  async remove(
    @CurrentUser() admin: AuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() b: NoteBody,
  ) {
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${COMMISSION_LOCK})`;
      const r = await tx.commissionRule.findUnique({ where: { id } });
      if (!r || (r.effectiveTo && r.effectiveTo <= now))
        throw new NotFoundException('Rate not found');
      if (scopeOf(r) === 'default')
        throw new BadRequestException(
          'The default rate can’t be removed; set a new one instead.',
        );
      if (r.effectiveFrom > now)
        await tx.commissionRule.delete({ where: { id } });
      else
        await tx.commissionRule.update({
          where: { id },
          data: { effectiveTo: now },
        });
      await this.audit(tx, admin, 'commission.removed', id, {
        scope: scopeOf(r),
        ratePercent: pct(r.rateBps),
        note: b.note,
      });
    });
    return this.overview();
  }

  private async resolveScope(b: SetRuleBody) {
    if (b.scope === 'default')
      return { merchantId: null, categoryId: null, label: 'default' };
    if (b.scope === 'category') {
      if (!b.categoryId) throw new BadRequestException('Choose a category.');
      const c = await this.prisma.category.findUnique({
        where: { id: b.categoryId },
      });
      if (!c) throw new BadRequestException('Unknown category.');
      return { merchantId: null, categoryId: c.id, label: c.name };
    }
    if (!b.merchantSlug) throw new BadRequestException('Choose a store.');
    const m = await this.prisma.merchant.findUnique({
      where: { slug: b.merchantSlug },
    });
    if (!m) throw new BadRequestException('No store has that web address.');
    return { merchantId: m.id, categoryId: null, label: m.name };
  }

  private audit(
    tx: Tx,
    admin: AuthUser,
    action: string,
    targetId: string,
    data: Prisma.InputJsonObject,
  ) {
    return tx.auditLog.create({
      data: {
        actorId: admin.id,
        actorRole: 'ADMIN',
        action,
        targetType: 'CommissionRule',
        targetId,
        data,
      },
    });
  }
}

/** Seller Centre: the commission rates that apply to this store now. */
@Controller('merchant/commission')
@UseGuards(AuthGuard)
@Roles('MERCHANT')
export class MerchantCommissionController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async mine(@CurrentUser() user: AuthUser, @Query() q: StoreQuery) {
    const store = await storeFor(this.prisma, user, q.store);
    const now = new Date();
    const rules = await this.prisma.commissionRule.findMany({
      // Both conditions use OR, so they must sit side by side under AND.
      where: {
        AND: [
          active(now),
          {
            OR: [
              { merchantId: store.id },
              { merchantId: null, categoryId: { not: null } },
              { merchantId: null, categoryId: null },
            ],
          },
        ],
      },
      orderBy: { effectiveFrom: 'desc' },
      include: { category: { select: { name: true } } },
    });
    const own = rules.find((r) => r.merchantId === store.id);
    const def = rules.find((r) => !r.merchantId && !r.categoryId);
    const base = own?.rateBps ?? def?.rateBps ?? FALLBACK_COMMISSION_BPS;
    return {
      ratePercent: pct(base),
      storeRate: !!own,
      // A store rate applies to everything; otherwise categories may differ.
      categories: own
        ? []
        : rules
            .filter((r) => !r.merchantId && r.categoryId && r.rateBps !== base)
            .map((r) => ({
              category: r.category!.name,
              ratePercent: pct(r.rateBps),
            }))
            .sort((a, b) => a.category.localeCompare(b.category)),
    };
  }
}
