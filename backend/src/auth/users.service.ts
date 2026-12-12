import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Finds the customer for a phone that has just been proven (WhatsApp message or
   * SMS code), creating them if new. Accounts are only ever matched on a verified
   * phone, never on unverified details (PRD §6.2).
   */
  async customerForVerifiedPhone(phone: string, displayName?: string) {
    const now = new Date();
    const user = await this.prisma.user.upsert({
      where: { phone },
      create: {
        phone,
        name: displayName?.slice(0, 80) || 'WakaTrade customer',
        phoneVerifiedAt: now,
      },
      update: {},
    });
    await this.prisma.$transaction([
      this.prisma.user.updateMany({
        where: { id: user.id, phoneVerifiedAt: null },
        data: { phoneVerifiedAt: now },
      }),
      this.prisma.userRole.createMany({
        data: [{ userId: user.id, role: 'CUSTOMER' }],
        skipDuplicates: true,
      }),
    ]);
    return user;
  }

  async profile(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: { roles: true, memberships: { include: { merchant: true } } },
    });
    return {
      id: user.id,
      name: user.name,
      phone: user.phone,
      email: user.email,
      phoneVerified: user.phoneVerifiedAt !== null,
      emailVerified: user.emailVerifiedAt !== null,
      roles: user.roles.map((r) => r.role),
      merchants: user.memberships.map((m) => ({
        id: m.merchant.id,
        slug: m.merchant.slug,
        name: m.merchant.name,
        role: m.role,
        status: m.merchant.status,
        suspensionReason: m.merchant.suspensionReason,
      })),
    };
  }
}
