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
import { Prisma } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, Length, MaxLength } from 'class-validator';
import { AuthGuard, CurrentUser, Roles } from '../auth/guards';
import { SessionService, type AuthUser } from '../auth/session.service';
import { kobo } from '../common/money';
import { PrismaService } from '../prisma/prisma.service';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

class ListQuery {
  /** Name, phone or email. */
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(80)
  q?: string;

  @IsOptional()
  @IsIn(['blocked'])
  show?: 'blocked';
}

class ReasonBody {
  /** Kept on record; for blocking, also the reason we give if they contact us. */
  @Transform(trim)
  @IsString()
  @Length(5, 300)
  reason!: string;
}

const STAFF = ['ADMIN', 'SUPPORT'] as const;

function asPhone(q: string): string | null {
  const d = q.replace(/[\s()-]/g, '');
  if (/^\+234\d{10}$/.test(d)) return d;
  if (/^234\d{10}$/.test(d)) return `+${d}`;
  if (/^0\d{10}$/.test(d)) return `+234${d.slice(1)}`;
  return null;
}

/**
 * Admin → Customers: look people up, and block accounts used for fraud or
 * abuse (PRD §9: customer account support and restrictions). Blocking signs
 * them out everywhere and stops sign-in, ordering and WhatsApp shopping.
 */
@Controller('admin/customers')
@UseGuards(AuthGuard)
@Roles('ADMIN')
export class AdminCustomersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
  ) {}

  @Get()
  async list(@Query() q: ListQuery) {
    const text = q.q ?? '';
    const phone = text ? asPhone(text) : null;
    const where: Prisma.UserWhereInput = {
      roles: { some: { role: 'CUSTOMER' } },
      ...(q.show === 'blocked' ? { blockedAt: { not: null } } : {}),
      ...(text
        ? phone
          ? { phone }
          : {
              OR: [
                { name: { contains: text, mode: 'insensitive' } },
                { email: { equals: text.toLowerCase() } },
              ],
            }
        : {}),
    };
    const rows = await this.prisma.user.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: { _count: { select: { orders: true } } },
    });
    return rows.map((u) => ({
      id: u.id,
      name: u.name,
      phone: u.phone,
      email: u.email,
      joinedAt: u.createdAt,
      orders: u._count.orders,
      blockedAt: u.blockedAt,
      blockedReason: u.blockedReason,
    }));
  }

  @Get(':id')
  async detail(@Param('id', new ParseUUIDPipe({ version: '4' })) id: string) {
    const u = await this.prisma.user.findUnique({
      where: { id },
      include: {
        roles: true,
        orders: {
          orderBy: { createdAt: 'desc' },
          take: 20,
          select: {
            ref: true,
            createdAt: true,
            paymentStatus: true,
            grandTotalKobo: true,
          },
        },
      },
    });
    if (!u) throw new NotFoundException('Customer not found');
    const paid = await this.prisma.order.aggregate({
      where: { customerId: id, paidAt: { not: null } },
      _sum: { grandTotalKobo: true },
      _count: true,
    });
    return {
      id: u.id,
      name: u.name,
      phone: u.phone,
      email: u.email,
      joinedAt: u.createdAt,
      roles: u.roles.map((r) => r.role),
      blockedAt: u.blockedAt,
      blockedReason: u.blockedReason,
      paidOrders: paid._count,
      spentKobo: kobo(paid._sum.grandTotalKobo ?? 0n),
      orders: u.orders.map((o) => ({
        ...o,
        grandTotalKobo: kobo(o.grandTotalKobo),
      })),
    };
  }

  @Post(':id/block')
  @HttpCode(200)
  async block(
    @CurrentUser() admin: AuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() b: ReasonBody,
  ) {
    const u = await this.prisma.user.findUnique({
      where: { id },
      include: { roles: true },
    });
    if (!u) throw new NotFoundException('Customer not found');
    if (u.id === admin.id)
      throw new BadRequestException('You can’t block yourself.');
    if (u.roles.some((r) => (STAFF as readonly string[]).includes(r.role)))
      throw new BadRequestException(
        'This is a WakaTrade staff account. Remove their access from Team instead.',
      );
    if (!u.blockedAt)
      await this.prisma.$transaction([
        this.prisma.user.update({
          where: { id },
          data: { blockedAt: new Date(), blockedReason: b.reason },
        }),
        this.prisma.auditLog.create({
          data: {
            actorId: admin.id,
            actorRole: 'ADMIN',
            action: 'customer.blocked',
            targetType: 'User',
            targetId: id,
            data: { reason: b.reason },
          },
        }),
      ]);
    await this.sessions.revokeAllFor(id);
    return this.detail(id);
  }

  @Post(':id/unblock')
  @HttpCode(200)
  async unblock(
    @CurrentUser() admin: AuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() b: ReasonBody,
  ) {
    const { count } = await this.prisma.user.updateMany({
      where: { id, blockedAt: { not: null } },
      data: { blockedAt: null, blockedReason: null },
    });
    if (count)
      await this.prisma.auditLog.create({
        data: {
          actorId: admin.id,
          actorRole: 'ADMIN',
          action: 'customer.unblocked',
          targetType: 'User',
          targetId: id,
          data: { note: b.reason },
        },
      });
    return this.detail(id);
  }
}
