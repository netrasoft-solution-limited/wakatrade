import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';
import type { AuthUser } from './session.service';

/**
 * The store a merchant user is working in (PRD §8.4: no cross-merchant access).
 * `slug` is needed only when the user belongs to several stores.
 */
export async function storeFor(
  prisma: PrismaService,
  user: AuthUser,
  slug?: string,
) {
  const memberships = await prisma.merchantMember.findMany({
    where: { userId: user.id },
    include: {
      merchant: {
        select: { id: true, slug: true, name: true, status: true },
      },
    },
    orderBy: { merchant: { name: 'asc' } },
  });
  if (!memberships.length)
    throw new ForbiddenException('You are not a member of any store');
  if (slug) {
    const m = memberships.find((x) => x.merchant.slug === slug);
    if (!m) throw new NotFoundException('Store not found');
    return m.merchant;
  }
  if (memberships.length > 1)
    throw new BadRequestException({
      code: 'STORE_REQUIRED',
      message: 'You belong to several stores. Choose one with ?store=<slug>.',
      stores: memberships.map((m) => m.merchant.slug),
    });
  return memberships[0].merchant;
}
