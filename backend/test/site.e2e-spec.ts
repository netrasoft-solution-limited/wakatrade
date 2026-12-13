/** Public site settings: the WakaTrade WhatsApp number behind "Shop on WhatsApp". */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/main';

describe('Site settings', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication({ rawBody: true });
    configureApp(app);
    await app.init();
  });

  afterAll(() => app.close());

  it('gives the website the WhatsApp number and a ready wa.me link, cacheable, without signing in', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/site')
      .expect(200);
    const body = res.body as { whatsappNumber: string; whatsappUrl: string };
    expect(body.whatsappNumber).toMatch(/^\d{8,15}$/);
    expect(body.whatsappUrl).toBe(
      `https://wa.me/${body.whatsappNumber}?text=Hi%20WakaTrade%2C%20I%20want%20to%20shop`,
    );
    expect(res.headers['cache-control']).toContain('max-age=300');
    expect(
      (res.body as { defaultCommissionPercent: number })
        .defaultCommissionPercent,
    ).toBeGreaterThan(0);
  });
});
