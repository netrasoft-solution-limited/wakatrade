import { Controller, Get, Header } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FALLBACK_COMMISSION_BPS } from '../checkout/commission';
import type { Env } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';

/** Public settings the website needs, e.g. the WakaTrade WhatsApp number for "Shop on WhatsApp". */
@Controller('site')
export class SiteController {
  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly prisma: PrismaService,
  ) {}

  @Get()
  @Header('Cache-Control', 'public, max-age=300')
  async site() {
    const number = this.config.get('WHATSAPP_BUSINESS_NUMBER', { infer: true });
    const now = new Date();
    // The platform default commission, for the "Sell on WakaTrade" page.
    const rule = await this.prisma.commissionRule.findFirst({
      where: {
        merchantId: null,
        categoryId: null,
        effectiveFrom: { lte: now },
        OR: [{ effectiveTo: null }, { effectiveTo: { gt: now } }],
      },
      orderBy: { effectiveFrom: 'desc' },
    });
    return {
      defaultCommissionPercent:
        (rule?.rateBps ?? FALLBACK_COMMISSION_BPS) / 100,
      whatsappNumber: number,
      whatsappUrl: `https://wa.me/${number}?text=${encodeURIComponent('Hi WakaTrade, I want to shop')}`,
    };
  }
}
