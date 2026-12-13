/**
 * Runs before the API starts on a hosted site (staging or production). Safe to
 * run on every start: each step does nothing once it has been done.
 *
 * 1. An empty database gets the shop categories, and nothing else: no sample
 *    stores, products or accounts.
 * 2. ADMIN_EMAIL, when set, is made an admin (created if new). They set a
 *    password with "Forgot password" on the Seller Centre sign-in page.
 * 3. The sample accounts and stores an earlier version loaded are retired:
 *    accounts are blocked, signed out and lose their password; stores are
 *    suspended and their listings archived. Records stay, because orders,
 *    payments and the ledger refer to them. The sample admin is only retired
 *    once another admin exists, so the site is never left without one.
 */
import { PrismaClient, Role } from '@prisma/client';
import { hashPassword, randomToken } from '../src/common/crypto';
import { categories } from './seed';

export const SAMPLE_ADMIN_EMAIL = 'tolu@wakatrade.example';
export const SAMPLE_OWNER_EMAILS = [
  'adaeze@gadgethub.example',
  'musa@abujatech.example',
  'basirat@iyabasira.example',
];
export const SAMPLE_STORE_SLUGS = [
  'gadgethub-ng',
  'abuja-tech-plaza',
  'iya-basira-provisions',
];
const REASON = 'Sample account removed';

const slugOf = (name: string) =>
  name
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '-');

const audit = (
  prisma: PrismaClient,
  action: string,
  targetType: string,
  targetId: string,
  data?: object,
) =>
  prisma.auditLog.create({
    data: { actorRole: 'SYSTEM', action, targetType, targetId, data },
  });

async function addCategories(prisma: PrismaClient) {
  if ((await prisma.category.count()) > 0) return;
  for (const [position, name] of categories.entries())
    await prisma.category.create({
      data: { name, slug: slugOf(name), position },
    });
  console.log(`Empty database: added ${categories.length} shop categories.`);
}

async function ensureAdmin(prisma: PrismaClient, raw?: string) {
  const email = raw?.trim().toLowerCase();
  if (!email) return;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    console.warn(`ADMIN_EMAIL "${raw}" isn't an email address; ignored.`);
    return;
  }
  const user = await prisma.user.findUnique({
    where: { email },
    include: { roles: true },
  });
  if (user?.roles.some((r) => r.role === Role.ADMIN)) return;
  // An unusable password: "Forgot password" replaces it with theirs.
  const placeholder = await hashPassword(randomToken());
  const admin = user
    ? await prisma.user.update({
        where: { id: user.id },
        data: {
          passwordHash: user.passwordHash ?? placeholder,
          emailVerifiedAt: user.emailVerifiedAt ?? new Date(),
          roles: { create: [{ role: Role.ADMIN }] },
        },
      })
    : await prisma.user.create({
        data: {
          email,
          name: 'WakaTrade admin',
          passwordHash: placeholder,
          emailVerifiedAt: new Date(),
          roles: { create: [{ role: Role.ADMIN }] },
        },
      });
  await audit(prisma, 'admin.bootstrapped', 'User', admin.id, { email });
  console.log(
    `${email} is now an admin. Set a password with "Forgot password" on the Seller Centre sign-in page.`,
  );
}

async function retireUser(prisma: PrismaClient, email: string) {
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user || (user.blockedAt && !user.passwordHash)) return false;
  const now = new Date();
  await prisma.$transaction([
    prisma.user.update({
      where: { id: user.id },
      data: {
        blockedAt: user.blockedAt ?? now,
        blockedReason: user.blockedReason ?? REASON,
        passwordHash: null,
      },
    }),
    prisma.session.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: now },
    }),
    audit(prisma, 'sample.account_retired', 'User', user.id, { email }),
  ]);
  return true;
}

async function retireStore(prisma: PrismaClient, slug: string) {
  const store = await prisma.merchant.findUnique({ where: { slug } });
  if (!store) return false;
  const live = await prisma.product.count({
    where: { merchantId: store.id, status: { not: 'ARCHIVED' } },
  });
  if (store.status === 'SUSPENDED' && live === 0) return false;
  const now = new Date();
  await prisma.$transaction([
    prisma.merchant.update({
      where: { id: store.id },
      data: {
        status: 'SUSPENDED',
        suspendedAt: store.suspendedAt ?? now,
        suspensionReason: store.suspensionReason ?? 'Sample store removed',
      },
    }),
    prisma.productRevision.updateMany({
      where: { product: { merchantId: store.id }, status: 'PENDING' },
      data: { status: 'WITHDRAWN' },
    }),
    prisma.product.updateMany({
      where: { merchantId: store.id, status: { not: 'ARCHIVED' } },
      data: { status: 'ARCHIVED' },
    }),
    audit(prisma, 'sample.store_retired', 'Merchant', store.id, { slug }),
  ]);
  return true;
}

async function retireSamples(prisma: PrismaClient) {
  const retired: string[] = [];
  for (const slug of SAMPLE_STORE_SLUGS)
    if (await retireStore(prisma, slug)) retired.push(slug);
  for (const email of SAMPLE_OWNER_EMAILS)
    if (await retireUser(prisma, email)) retired.push(email);

  const otherAdmins = await prisma.user.count({
    where: {
      email: { not: SAMPLE_ADMIN_EMAIL },
      blockedAt: null,
      roles: { some: { role: Role.ADMIN } },
    },
  });
  const sampleAdmin = await prisma.user.findUnique({
    where: { email: SAMPLE_ADMIN_EMAIL },
  });
  if (sampleAdmin && !sampleAdmin.blockedAt && otherAdmins === 0)
    console.warn(
      `Keeping the sample admin ${SAMPLE_ADMIN_EMAIL}: there is no other admin yet. Add one in Admin → Team, or set ADMIN_EMAIL, and restart.`,
    );
  else if (await retireUser(prisma, SAMPLE_ADMIN_EMAIL))
    retired.push(SAMPLE_ADMIN_EMAIL);

  if (retired.length) console.log(`Retired samples: ${retired.join(', ')}`);
}

export async function hostedSetup(prisma: PrismaClient) {
  await addCategories(prisma);
  await ensureAdmin(prisma, process.env.ADMIN_EMAIL);
  await retireSamples(prisma);
}

if (require.main === module) {
  const prisma = new PrismaClient();
  hostedSetup(prisma)
    .then(() => prisma.$disconnect())
    .then(() => process.exit(0))
    .catch((e) => {
      console.error(e);
      process.exit(1);
    });
}
