import {
  Body,
  ConflictException,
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
import { RefundStatus } from '@prisma/client';
import { IsEnum, IsOptional, IsString, Length, Matches } from 'class-validator';
import { AuthGuard, CurrentUser, Roles } from '../auth/guards';
import type { AuthUser } from '../auth/session.service';
import { kobo } from '../common/money';
import { PrismaService } from '../prisma/prisma.service';
import { RefundsService } from './refunds.service';

class ListQuery {
  @IsOptional()
  @IsEnum(RefundStatus)
  status?: RefundStatus;
}

class NoteBody {
  /** Why: what was checked, e.g. "Not in the Paystack dashboard; safe to resend". */
  @IsString()
  @Length(5, 300)
  note!: string;
}

class LinkBody extends NoteBody {
  /** The provider's refund id, found in its dashboard. */
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{1,60}$/)
  providerRef!: string;
}

/**
 * Admin handling of refunds that need a person (PRD §13: refunds reconciled;
 * every manual action audited). A refund in NEEDS_REVIEW may or may not exist
 * at the provider, so the admin either resends it after checking that it
 * doesn't, or links the one the provider has; that link is then verified.
 */
@Controller('admin/refunds')
@UseGuards(AuthGuard)
@Roles('ADMIN')
export class AdminRefundsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly refunds: RefundsService,
  ) {}

  @Get()
  async list(@Query() q: ListQuery) {
    const rows = await this.prisma.refund.findMany({
      where: q.status ? { status: q.status } : { status: { not: 'SUCCEEDED' } },
      orderBy: { createdAt: 'asc' },
      take: 100,
      include: {
        order: { select: { ref: true, contactName: true } },
        merchantOrder: { select: { ref: true } },
        payment: { select: { reference: true, provider: true } },
      },
    });
    return rows.map((r) => ({
      id: r.id,
      orderRef: r.order.ref,
      subOrderRef: r.merchantOrder?.ref ?? null,
      customerName: r.order.contactName,
      amountKobo: kobo(r.amountKobo),
      reason: r.reason,
      status: r.status,
      attempts: r.attempts,
      lastError: r.lastError,
      notBefore: r.notBefore,
      provider: r.payment.provider,
      paymentReference: r.payment.reference,
      providerRef: r.providerRef,
      createdAt: r.createdAt,
    }));
  }

  /** Resend after confirming in the provider dashboard that no refund was created. */
  @Post(':id/retry')
  @HttpCode(200)
  async retry(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: NoteBody,
  ) {
    const r = await this.find(id);
    if (!['NEEDS_REVIEW', 'FAILED'].includes(r.status))
      throw new ConflictException(
        'Only refunds needing review or failed can be retried',
      );
    await this.prisma.$transaction([
      this.prisma.refund.update({
        where: { id },
        data: {
          status: 'PENDING',
          attempts: 0,
          notBefore: new Date(),
          providerRef: null,
        },
      }),
      this.audit(user, 'refund.retry', id, { from: r.status, note: body.note }),
    ]);
    return { id, status: 'PENDING', sent: await this.refunds.send(id) };
  }

  /** The provider did create it: attach its id, then confirm the status with the provider. */
  @Post(':id/link')
  @HttpCode(200)
  async link(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: LinkBody,
  ) {
    const r = await this.find(id);
    if (r.status !== 'NEEDS_REVIEW')
      throw new ConflictException('Only refunds needing review can be linked');
    await this.prisma.$transaction([
      this.prisma.refund.update({
        where: { id },
        data: { status: 'PROCESSING', providerRef: body.providerRef },
      }),
      this.audit(user, 'refund.link', id, {
        providerRef: body.providerRef,
        note: body.note,
      }),
    ]);
    return { id, outcome: await this.refunds.reconcile(id) };
  }

  /** Skip the grace period on a late-payment refund. */
  @Post(':id/send-now')
  @HttpCode(200)
  async sendNow(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: NoteBody,
  ) {
    const r = await this.find(id);
    if (r.status !== 'PENDING')
      throw new ConflictException('Only pending refunds can be sent');
    await this.prisma.$transaction([
      this.prisma.refund.update({
        where: { id },
        data: { notBefore: new Date() },
      }),
      this.audit(user, 'refund.send_now', id, { note: body.note }),
    ]);
    return { id, sent: await this.refunds.send(id) };
  }

  private async find(id: string) {
    const r = await this.prisma.refund.findUnique({ where: { id } });
    if (!r) throw new NotFoundException('Refund not found');
    return r;
  }

  private audit(
    user: AuthUser,
    action: string,
    targetId: string,
    data: Record<string, string>,
  ) {
    return this.prisma.auditLog.create({
      data: {
        actorId: user.id,
        actorRole: 'ADMIN',
        action,
        targetType: 'Refund',
        targetId,
        data,
      },
    });
  }
}
