/** Shared set-up for the WhatsApp assistant tests: stores, listings, and chat helpers. */
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types';
import { SessionService } from '../src/auth/session.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { RedisService } from '../src/redis/redis.service';

export const naira = (n: number) => n * 100;
export const rnd = () =>
  String(Math.floor(Math.random() * 1e7)).padStart(7, '0');

export type Sent = {
  at: string;
  direction: 'INBOUND' | 'OUTBOUND';
  kind: string;
  body: { text?: string; buttons?: { id: string; title: string }[] };
};

export type Fixture = {
  tag: string;
  oyoShop: { id: string; slug: string };
  lagosShop: { id: string; slug: string };
  /** ₦15,000, Black and White, Oyo shop. */
  buds: { productId: string; black: string; white: string };
  /** ₦25,000, Oyo shop. */
  budsMax: { productId: string; variant: string };
  /** ₦12,000, Lagos-only shop. */
  budsLagos: { productId: string; variant: string };
  /** ₦8,000, Oyo shop, no stock. */
  soldOut: { productId: string; variant: string };
};

export async function createFixture(
  app: INestApplication<App>,
): Promise<Fixture> {
  const prisma = app.get(PrismaService);
  const redis = app.get(RedisService).client;
  const stale = await redis.keys('rl:agent:*');
  if (stale.length) await redis.del(...stale);

  const tag = `zq${Math.random().toString(36).slice(2, 7)}`;
  const audio = await prisma.category.findUniqueOrThrow({
    where: { slug: 'audio' },
  });
  const shop = (slug: string, states: [string, number][], pickup: boolean) =>
    prisma.merchant.create({
      data: {
        slug: `${slug}-${tag}`,
        name: `${slug === 'agent-oyo' ? 'Ibadan Sounds' : 'Lekki Audio'} ${tag}`,
        city: slug === 'agent-oyo' ? 'Ibadan' : 'Lagos',
        state: slug === 'agent-oyo' ? 'Oyo' : 'Lagos',
        status: 'APPROVED',
        verifiedAt: new Date(),
        pickupAddress: pickup ? '12 Dugbe Market Road, Ibadan' : null,
        deliveryRates: {
          create: states.map(([state, fee]) => ({
            state,
            feeKobo: BigInt(naira(fee)),
            etaText: '1–2 days',
          })),
        },
      },
    });
  const oyo = await shop(
    'agent-oyo',
    [
      ['Oyo', 1_500],
      ['Lagos', 3_000],
    ],
    true,
  );
  const lagos = await shop('agent-lagos', [['Lagos', 1_000]], false);

  const product = async (
    merchantId: string,
    name: string,
    variants: [string, number, number][],
  ) => {
    const p = await prisma.product.create({
      data: {
        merchantId,
        categoryId: audio.id,
        name,
        description: `${name}. Bluetooth 5.3, 24-hour battery.`,
        status: 'PUBLISHED',
      },
    });
    const ids: string[] = [];
    for (const [i, [label, price, stock]] of variants.entries()) {
      const v = await prisma.variant.create({
        data: {
          productId: p.id,
          merchantId,
          sku: `AG-${label}-${tag}-${rnd()}`,
          name: label,
          priceKobo: BigInt(naira(price)),
          stock,
          position: i,
        },
      });
      ids.push(v.id);
    }
    return { productId: p.id, ids };
  };

  const buds = await product(oyo.id, `Agent Earbuds ${tag}`, [
    ['Black', 15_000, 5],
    ['White', 15_000, 5],
  ]);
  const max = await product(oyo.id, `Agent Earbuds Max ${tag}`, [
    ['Default', 25_000, 5],
  ]);
  const lag = await product(lagos.id, `Agent Earbuds Lagos ${tag}`, [
    ['Default', 12_000, 5],
  ]);
  const out = await product(oyo.id, `Agent Earbuds Mini ${tag}`, [
    ['Default', 8_000, 0],
  ]);
  return {
    tag,
    oyoShop: { id: oyo.id, slug: oyo.slug },
    lagosShop: { id: lagos.id, slug: lagos.slug },
    buds: { productId: buds.productId, black: buds.ids[0], white: buds.ids[1] },
    budsMax: { productId: max.productId, variant: max.ids[0] },
    budsLagos: { productId: lag.productId, variant: lag.ids[0] },
    soldOut: { productId: out.productId, variant: out.ids[0] },
  };
}

export async function removeFixture(
  app: INestApplication<App>,
  f: Fixture | undefined,
) {
  if (!f) return;
  await app.get(PrismaService).product.updateMany({
    where: { merchantId: { in: [f.oyoShop.id, f.lagosShop.id] } },
    data: { status: 'ARCHIVED' },
  });
}

/** A WhatsApp customer talking to the assistant through the dev simulator. */
export function chat(app: INestApplication<App>, name = 'Kemi Adebayo') {
  const phone = `+234809${rnd()}`;
  const api = () => request(app.getHttpServer());
  let seen = 0;

  const all = async (): Promise<Sent[]> => {
    const res = await api()
      .get('/api/v1/dev/whatsapp/messages')
      .query({ phone, limit: 200 })
      .expect(200);
    return (res.body as Sent[]).reverse();
  };

  /** Outbound messages since the last call. */
  const replies = async (): Promise<Sent[]> => {
    const out = (await all()).filter((m) => m.direction === 'OUTBOUND');
    const fresh = out.slice(seen);
    seen = out.length;
    return fresh;
  };

  return {
    phone,
    replies,
    /** Sends a message and returns the bot's replies to it (oldest first). */
    async say(text: string): Promise<Sent[]> {
      await api()
        .post('/api/v1/dev/whatsapp/inbound')
        .send({ from: phone, text, name })
        .expect(200);
      return replies();
    },
    async tap(buttonId: string): Promise<Sent[]> {
      await api()
        .post('/api/v1/dev/whatsapp/inbound')
        .send({ from: phone, buttonId, name })
        .expect(200);
      return replies();
    },
    async session() {
      const prisma = app.get(PrismaService);
      const user = await prisma.user.findUniqueOrThrow({ where: { phone } });
      const { token } = await app
        .get(SessionService)
        .create(user.id, 'whatsapp_link');
      return { userId: user.id, auth: `Bearer ${token}` };
    },
  };
}

export async function staffAuth(
  app: INestApplication<App>,
  role: 'ADMIN' | 'SUPPORT',
) {
  const prisma = app.get(PrismaService);
  const user = await prisma.user.create({
    data: {
      name: `Support ${rnd()}`,
      email: `support-${rnd()}@example.test`,
      roles: { create: [{ role }] },
    },
  });
  const { token } = await app.get(SessionService).create(user.id, 'password');
  return `Bearer ${token}`;
}
