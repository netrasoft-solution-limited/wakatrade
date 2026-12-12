import { Controller, Get, Header } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env';

/** Public settings the website needs, e.g. the WakaTrade WhatsApp number for "Shop on WhatsApp". */
@Controller('site')
export class SiteController {
  constructor(private readonly config: ConfigService<Env, true>) {}

  @Get()
  @Header('Cache-Control', 'public, max-age=300')
  site() {
    const number = this.config.get('WHATSAPP_BUSINESS_NUMBER', { infer: true });
    return {
      whatsappNumber: number,
      whatsappUrl: `https://wa.me/${number}?text=${encodeURIComponent('Hi WakaTrade, I want to shop')}`,
    };
  }
}
