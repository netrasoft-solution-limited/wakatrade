import {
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
import { PayoutStatus } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  Length,
} from 'class-validator';
import { AuthGuard, CurrentUser, Roles } from '../auth/guards';
import type { AuthUser } from '../auth/session.service';
import { kobo } from '../common/money';
import {
  MIN_PAYOUT_KOBO,
  PAYABLE_AFTER_DAYS,
  PayoutsService,
} from '../payments/payouts.service';
import { PrismaService } from '../prisma/prisma.service';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

class ListQuery {
  @IsOptional()
  @IsEnum(PayoutStatus)
  status?: PayoutStatus;
}

class ApproveBody {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @IsUUID('4', { each: true })
  ids!: string[];

  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(0, 300)
  note?: string;
}

class NoteBody {
  @Transform(trim)
  @IsString()
  @Length(5, 300)
  note!: string;
}

const masked = (n: string) => `••••${n.slice(-4)}`;

/**
 * Admin → Payouts: prepare the week's payouts, approve them (Paystack sends),
 * or hold one back. Every action is audited.
 */
@Controller('admin/payouts')
@UseGuards(AuthGuard)
@Roles('ADMIN')
export class AdminPayoutsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly payouts: PayoutsService,
  ) {}

  @Get()
  async list(@Query() q: ListQuery) {
    const [rows, counts, payable, lastRun] = await Promise.all([
      this.prisma.payout.findMany({
        where: q.status ? { status: q.status } : {},
        orderBy: { createdAt: 'desc' },
        take: 200,
        include: {
          merchant: { select: { name: true, slug: true, status: true } },
          _count: { select: { entries: true } },
        },
      }),
      this.prisma.payout.groupBy({
        by: ['status'],
        _count: true,
        _sum: { amountKobo: true },
      }),
      this.payouts.payableNow(),
      this.prisma.auditLog.findFirst({
        where: { action: 'payouts.prepared' },
        orderBy: { createdAt: 'desc' },
        include: { actor: { select: { name: true } } },
      }),
    ]);
    return {
      rules: {
        payableAfterDays: PAYABLE_AFTER_DAYS,
        minimumKobo: kobo(MIN_PAYOUT_KOBO),
        schedule:
          'Prepared every Monday from 8am (Lagos); sent once an admin approves.',
      },
      counts: Object.fromEntries(
        counts.map((c) => [
          c.status,
          { count: c._count, amountKobo: kobo(c._sum.amountKobo ?? 0n) },
        ]),
      ),
      payableNow: payable.map((p) => ({
        store: p.name,
        amountKobo: kobo(p.total),
        ready:
          p.status === 'APPROVED' && p.verified && p.total >= MIN_PAYOUT_KOBO,
        why:
          p.status !== 'APPROVED'
            ? `Store ${p.status.toLowerCase()}`
            : !p.verified
              ? 'No payout account'
              : p.total < MIN_PAYOUT_KOBO
                ? 'Below minimum'
                : null,
      })),
      lastRun: lastRun
        ? {
            at: lastRun.createdAt,
            by: lastRun.actor?.name ?? 'Automatic',
            data: lastRun.data,
          }
        : null,
      items: rows.map((p) => ({
        id: p.id,
        ref: p.ref,
        store: p.merchant,
        amountKobo: kobo(p.amountKobo),
        status: p.status,
        scheduledFor: p.scheduledFor,
        createdAt: p.createdAt,
        account: `${p.bankName} ${masked(p.accountNumber)} · ${p.accountName}`,
        approvedAt: p.approvedAt,
        sentAt: p.sentAt,
        paidAt: p.paidAt,
        failedAt: p.failedAt,
        note: p.note,
        entries: p._count.entries,
      })),
    };
  }

  @Get(':id')
  async detail(@Param('id', new ParseUUIDPipe({ version: '4' })) id: string) {
    const p = await this.prisma.payout.findUnique({
      where: { id },
      include: {
        merchant: { select: { name: true, slug: true } },
        entries: {
          orderBy: { createdAt: 'asc' },
          include: { merchantOrder: { select: { ref: true } } },
        },
      },
    });
    if (!p) throw new NotFoundException('Payout not found');
    return {
      ref: p.ref,
      status: p.status,
      store: p.merchant,
      amountKobo: kobo(p.amountKobo),
      account: `${p.bankName} ${masked(p.accountNumber)} · ${p.accountName}`,
      note: p.note,
      entries: p.entries.map((e) => ({
        ref: e.merchantOrder?.ref ?? null,
        type: e.type,
        amountKobo: kobo(e.amountKobo),
        status: e.status,
        description: e.description,
      })),
    };
  }

  /** Prepares payouts now instead of waiting for Monday. */
  @Post('prepare')
  @HttpCode(200)
  async prepare(@CurrentUser() admin: AuthUser) {
    const r = await this.payouts.prepare(admin);
    return {
      scheduledFor: r.scheduledFor,
      created: r.created.map((c) => ({ ...c, amountKobo: kobo(c.amountKobo) })),
      skipped: r.skipped.map((s) => ({ ...s, amountKobo: kobo(s.amountKobo) })),
    };
  }

  @Post('approve')
  @HttpCode(200)
  approve(@CurrentUser() admin: AuthUser, @Body() b: ApproveBody) {
    return this.payouts.approve(admin, b.ids, b.note || undefined);
  }

  @Post(':id/hold')
  @HttpCode(200)
  async hold(
    @CurrentUser() admin: AuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() b: NoteBody,
  ) {
    const p = await this.payouts.cancel(admin, id, b.note);
    return { ref: p.ref, status: p.status };
  }
}
