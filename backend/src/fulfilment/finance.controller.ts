import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { AuthGuard, CurrentUser, Roles } from '../auth/guards';
import type { AuthUser } from '../auth/session.service';
import { storeFor } from '../auth/store-access';
import { kobo } from '../common/money';
import { PrismaService } from '../prisma/prisma.service';

class FinanceQuery {
  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9-]{2,60}$/)
  store?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(366)
  days?: number;
}

/**
 * Merchant finance (PRD §8.5, §11.3): the append-only ledger as the merchant
 * sees it, plus payouts. Balances are labelled by status and never imply money
 * is withdrawable before settlement rules say so.
 */
@Controller('merchant/finance')
@UseGuards(AuthGuard)
@Roles('MERCHANT')
export class MerchantFinanceController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async ledger(@CurrentUser() user: AuthUser, @Query() q: FinanceQuery) {
    const store = await storeFor(this.prisma, user, q.store);
    const since = new Date(Date.now() - (q.days ?? 90) * 86_400_000);
    const [entries, payouts, totals, account] = await Promise.all([
      this.prisma.ledgerEntry.findMany({
        where: { merchantId: store.id, createdAt: { gte: since } },
        orderBy: { createdAt: 'desc' },
        take: 1000,
        include: {
          merchantOrder: { select: { ref: true } },
          payout: { select: { ref: true } },
        },
      }),
      this.prisma.payout.findMany({
        where: { merchantId: store.id },
        orderBy: { scheduledFor: 'desc' },
        take: 50,
        include: { _count: { select: { entries: true } } },
      }),
      this.prisma.ledgerEntry.groupBy({
        by: ['status'],
        // Payout entries record money leaving; the balances count what was earned.
        where: { merchantId: store.id, type: { not: 'PAYOUT' } },
        _sum: { amountKobo: true },
      }),
      this.prisma.merchant.findUniqueOrThrow({
        where: { id: store.id },
        select: {
          payoutBankName: true,
          payoutAccountNumber: true,
          payoutAccountName: true,
        },
      }),
    ]);
    const sum = (s: string) =>
      kobo(totals.find((t) => t.status === s)?._sum.amountKobo ?? 0n);
    return {
      store: { slug: store.slug, name: store.name },
      /** Where payouts go (Settings → Payouts); account number masked. */
      payoutAccount: account.payoutAccountNumber
        ? {
            bankName: account.payoutBankName,
            accountNumber: `••••••${account.payoutAccountNumber.slice(-4)}`,
            accountName: account.payoutAccountName,
          }
        : null,
      balances: {
        /** Orders in progress or within their return window: not payable yet. */
        pendingKobo: sum('PENDING'),
        /** Completed orders, included in the next payout. */
        readyKobo: sum('READY'),
        paidOutKobo: sum('PAID_OUT'),
      },
      entries: entries.map((e) => ({
        id: e.id,
        at: e.createdAt,
        type: e.type,
        ref: e.merchantOrder?.ref ?? e.payout?.ref ?? '',
        description: e.description,
        amountKobo: kobo(e.amountKobo),
        status: e.status,
        payoutRef: e.payout?.ref ?? null,
      })),
      payouts: payouts.map((p) => ({
        ref: p.ref,
        amountKobo: kobo(p.amountKobo),
        status: p.status,
        scheduledFor: p.scheduledFor,
        paidAt: p.paidAt,
        entries: p._count.entries,
      })),
    };
  }
}
