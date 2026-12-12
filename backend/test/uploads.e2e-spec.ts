/**
 * Product photo uploads: the file's own bytes decide its type, it's stored (the
 * local folder in tests; Publitio when configured), and a listing may only use
 * its own store's uploads.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { SessionService } from '../src/auth/session.service';
import { UsersService } from '../src/auth/users.service';
import { configureApp } from '../src/main';
import { UploadCleanupService } from '../src/storage/upload-cleanup.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { RedisService } from '../src/redis/redis.service';

const tag = Math.random().toString(36).slice(2, 7);
const rnd = () => String(Math.floor(Math.random() * 1e7)).padStart(7, '0');
/** A real 1×1 PNG. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

describe('Photo uploads', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const api = () => request(app.getHttpServer());
  const a = { id: '', auth: '' };
  const b = { id: '', auth: '' };
  let uploadedUrl = '';

  async function store(key: string) {
    const m = await prisma.merchant.create({
      data: {
        slug: `upl-${key}-${tag}`,
        name: `Uploads ${key} ${tag}`,
        city: 'Lagos',
        state: 'Lagos',
        status: 'APPROVED',
        verifiedAt: new Date(),
      },
    });
    const u = await prisma.user.create({
      data: {
        name: `Upload Owner ${key}`,
        email: `upl-${key}-${tag}@example.test`,
        roles: { create: [{ role: 'MERCHANT' }] },
        memberships: { create: [{ merchantId: m.id, role: 'OWNER' }] },
      },
    });
    return {
      id: m.id,
      auth: `Bearer ${(await app.get(SessionService).create(u.id, 'password')).token}`,
    };
  }
  const upload = (auth: string, data: Buffer, name = 'photo.png') =>
    api()
      .post('/api/v1/merchant/uploads/images')
      .set('Authorization', auth)
      .attach('file', data, name);
  const draft = (auth: string, images: string[]) =>
    api()
      .post('/api/v1/merchant/products')
      .set('Authorization', auth)
      .send({
        name: `Photo test ${tag}`,
        images,
        variants: [{ sku: `UP${rnd()}`, priceKobo: 500_000 }],
      });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication({ rawBody: true });
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    const redis = app.get(RedisService).client;
    const stale = await redis.keys('rl:*');
    if (stale.length) await redis.del(...stale);
    Object.assign(a, await store('a'));
    Object.assign(b, await store('b'));
  });

  afterAll(async () => {
    await prisma.product.updateMany({
      where: { merchantId: { in: [a.id, b.id] } },
      data: { status: 'ARCHIVED' },
    });
    await app.close();
  });

  it('stores a real photo and serves it back', async () => {
    const res = await upload(a.auth, PNG, 'whatever.jpg').expect(201);
    const body = res.body as { url: string; type: string; bytes: number };
    // The bytes decide the type, not the name.
    expect(body).toMatchObject({ type: 'image/png', bytes: PNG.length });
    expect(body.url).toMatch(/^\/api\/v1\/files\/[0-9a-f-]{36}\.png$/);
    uploadedUrl = body.url;

    const got = await api().get(uploadedUrl).expect(200);
    expect(got.headers['content-type']).toContain('image/png');
    expect(got.headers['x-content-type-options']).toBe('nosniff');
    expect(Buffer.compare(got.body as Buffer, PNG)).toBe(0);

    const row = await prisma.upload.findUniqueOrThrow({
      where: { url: uploadedUrl },
    });
    expect(row).toMatchObject({ merchantId: a.id, provider: 'local' });
    await api().get('/api/v1/files/../../etc/passwd').expect(404);
    await api().get('/api/v1/files/not-a-file.png').expect(404);
  });

  it('refuses things that aren’t photos, oversized files and non-sellers', async () => {
    const fake = await upload(
      a.auth,
      Buffer.from('<script>alert(1)</script>'),
      'evil.jpg',
    ).expect(400);
    expect((fake.body as { code: string }).code).toBe('NOT_AN_IMAGE');
    await api()
      .post('/api/v1/merchant/uploads/images')
      .set('Authorization', a.auth)
      .expect(400);
    const big = Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]);
    await upload(a.auth, big).expect(413);

    const u = await app
      .get(UsersService)
      .customerForVerifiedPhone(`+234807${rnd()}`, 'Not A Seller');
    const customer = `Bearer ${(await app.get(SessionService).create(u.id, 'sms_otp')).token}`;
    await upload(customer, PNG).expect(403);
    await api()
      .post('/api/v1/merchant/uploads/images')
      .attach('file', PNG, 'p.png')
      .expect(401);
  });

  it('lets a listing use only its own store’s uploads', async () => {
    await draft(a.auth, [uploadedUrl]).expect(201);
    await draft(a.auth, ['/c62286a3-76c0-4a86-840c-b46ccf204556.jpg']).expect(
      201,
    ); // bundled sample photo

    const stolen = await draft(b.auth, [uploadedUrl]).expect(400);
    expect(
      (stolen.body as { errors: Record<string, string> }).errors['images[0]'],
    ).toContain('Upload this photo again');
    const outside = await draft(a.auth, [
      'https://images.example.com/x.jpg',
    ]).expect(400);
    expect(
      (outside.body as { errors: Record<string, string> }).errors['images[0]'],
    ).toContain('Upload this photo again');

    // Whatever shape the provider's address takes, the store's own upload is accepted.
    const odd = `https://media.publit.io/file/wakatrade/Iya-Basira_${tag}.PNG?v=2`;
    await prisma.upload.create({
      data: {
        merchantId: a.id,
        uploadedById: (
          await prisma.user.findFirstOrThrow({
            where: { email: `upl-a-${tag}@example.test` },
          })
        ).id,
        provider: 'publitio',
        providerId: `pub${tag}`,
        url: odd,
        contentType: 'image/png',
        bytes: 1234,
      },
    });
    await draft(a.auth, [odd]).expect(201);
    await draft(b.auth, [odd]).expect(400);
  });

  describe('cleanup of unused uploads', () => {
    const old = new Date(Date.now() - 2 * 86_400_000);
    const put = async () =>
      ((await upload(a.auth, PNG).expect(201)).body as { url: string }).url;
    const age = (url: string) =>
      prisma.upload.update({ where: { url }, data: { createdAt: old } });
    const row = (url: string) =>
      prisma.upload.findUniqueOrThrow({ where: { url } });

    it('removes uploads nothing uses, and keeps photos in listings, edits under review and recent uploads', async () => {
      const inListing = await put();
      const inReview = await put();
      const unused = await put();
      const recent = await put();
      const listing = (await draft(a.auth, [inListing]).expect(201)).body as {
        id: string;
      };
      await prisma.productRevision.create({
        data: {
          productId: listing.id,
          content: { images: [inReview], variants: [] },
        },
      });
      for (const u of [inListing, inReview, unused]) await age(u);

      const result = await app.get(UploadCleanupService).run();
      const unusedRow = await row(unused);
      expect(result.retired).toContain(unusedRow.id);
      expect(unusedRow.deletedAt).not.toBeNull();
      expect(unusedRow.purgedAt).not.toBeNull();
      await api().get(unused).expect(404); // file gone

      for (const kept of [inListing, inReview, recent]) {
        expect((await row(kept)).deletedAt).toBeNull();
        await api().get(kept).expect(200);
      }
      // A removed upload can't be put back into a listing.
      const again = await draft(a.auth, [unused]).expect(400);
      expect(
        (again.body as { errors: Record<string, string> }).errors['images[0]'],
      ).toContain('Upload this photo again');
    });

    it('never takes a photo while a save that uses it is in progress', async () => {
      const url = await put();
      await age(url);
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      let locked!: () => void;
      const holding = new Promise<void>((r) => (locked = r));
      // A save in progress: holds FOR SHARE on the upload, like the product check.
      const save = prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM "Upload" WHERE url = ${url} FOR SHARE`;
          locked();
          await gate;
        },
        { timeout: 20_000 },
      );
      await holding;
      const during = await app.get(UploadCleanupService).retireUnused();
      const id = (await row(url)).id;
      expect(during).not.toContain(id);
      release();
      await save;
      expect((await row(url)).deletedAt).toBeNull();
    });

    it('retries a file the storage provider couldn’t remove, then gives up', async () => {
      const u = await prisma.upload.create({
        data: {
          merchantId: a.id,
          uploadedById: (
            await prisma.user.findFirstOrThrow({
              where: { email: `upl-a-${tag}@example.test` },
            })
          ).id,
          provider: 'publitio', // no Publitio keys in tests: removal fails
          providerId: `gone${tag}`,
          url: `https://wakatrade.publit.io/file/x/${tag}.png`,
          contentType: 'image/png',
          bytes: 10,
          createdAt: old,
          deletedAt: old,
        },
      });
      const cleanup = app.get(UploadCleanupService);
      for (let i = 0; i < 6; i++) await cleanup.purgeRetired();
      const after = await prisma.upload.findUniqueOrThrow({
        where: { id: u.id },
      });
      expect(after.purgedAt).toBeNull();
      expect(after.purgeAttempts).toBe(5); // stops at the limit
      expect(after.purgeError).toContain('Publitio keys are not set');
    });
  });
});
