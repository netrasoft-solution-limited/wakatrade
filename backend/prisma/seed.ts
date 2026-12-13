/**
 * Development and test seed: the same sample marketplace the frontend prototype
 * uses, with sample accounts. Resets all data. Refuses to run on a hosted site
 * (staging or production); those use hosted-setup.ts instead.
 */
import {
  MemberRole,
  MerchantStatus,
  PrismaClient,
  ProductStatus,
  Role,
} from '@prisma/client';

import { hashPassword } from '../src/common/crypto';

const prisma = new PrismaClient();

/** Development-only password for every seeded staff account. */
const DEV_STAFF_PASSWORD = 'wakatrade-dev-2026';
const naira = (n: number) => BigInt(n) * 100n;

/** What each sample store sells (Settings → Store). */
const SELLS: Record<string, string> = {
  'gadgethub-ng': 'Phones, audio and computer accessories',
  'abuja-tech-plaza': 'Wearables, headsets and cables',
  'iya-basira-provisions': 'Drinks, tea and snacks',
};

export const categories = [
  'Audio',
  'Computer Accessories',
  'Gaming',
  'Wearables',
  'Cables & Adapters',
  'Drinks',
  'Tea & Coffee',
  'Snacks',
];

/** Placeholder commission rates (PRD §11.4: not approved commercial terms). */
const commissionBps: Record<string, number> = {
  Audio: 800,
  'Computer Accessories': 700,
  Gaming: 800,
  Wearables: 1000,
  'Cables & Adapters': 1000,
  Drinks: 500,
  'Tea & Coffee': 500,
  Snacks: 500,
};

type SeedVariant = [
  name: string,
  sku: string,
  priceNaira: number,
  stock: number,
];
type SeedProduct = {
  key: string;
  name: string;
  category: string;
  description: string;
  image: string;
  status: ProductStatus;
  lowStockAt?: number;
  sold?: number;
  moderationNote?: string;
  variants: SeedVariant[];
  /** A pending edit to a published listing. */
  revision?: {
    description: string;
    variants: [name: string, sku: string, priceNaira: number][];
  };
};

const merchants: {
  slug: string;
  name: string;
  city: string;
  state: string;
  pickup?: string;
  owner: { name: string; phone: string; email: string };
  rates: [state: string, feeNaira: number, eta: string][];
  products: SeedProduct[];
}[] = [
  {
    slug: 'gadgethub-ng',
    name: 'GadgetHub NG',
    city: 'Lagos',
    state: 'Lagos',
    pickup: '12 Ikorodu Road, Yaba, Lagos',
    owner: {
      name: 'Adaeze Okafor',
      phone: '+2348035550101',
      email: 'adaeze@gadgethub.example',
    },
    rates: [
      ['Lagos', 2500, '1–2 days'],
      ['Ogun', 3500, '2–3 days'],
      ['Oyo', 4000, '2–4 days'],
      ['FCT Abuja', 4500, '3–5 days'],
      ['Rivers', 5000, '3–5 days'],
      ['Kano', 5000, '4–6 days'],
      ['Enugu', 4500, '3–5 days'],
    ],
    products: [
      {
        key: 'm1',
        name: 'Keychron x401K Mechanical Keyboard',
        category: 'Computer Accessories',
        status: 'PUBLISHED',
        sold: 1012,
        description:
          'Compact wireless mechanical keyboard with hot-swappable switches, Bluetooth 5.1 and USB-C wired mode. Works with Windows and macOS.',
        image: '/bd719140-49ac-4fa1-81d2-cb09682cf1b3.jpg',
        variants: [
          ['Brown switches', 'WT-KEY-401K-BR', 145000, 14],
          ['Red switches', 'WT-KEY-401K-RD', 145000, 10],
        ],
      },
      {
        key: 'm2',
        name: 'Ultra-Light Gaming Mouse',
        category: 'Gaming',
        status: 'PUBLISHED',
        sold: 135,
        description:
          '58 g wired gaming mouse with a 26,000 DPI sensor, paracord cable and PTFE feet.',
        image: '/282ceb50-40b0-4917-8760-7349e15a8c19.jpg',
        variants: [
          ['Black', 'WT-MOU-UL1-BK', 38500, 2],
          ['White', 'WT-MOU-UL1-WH', 38500, 1],
          ['Pink', 'WT-MOU-UL1-PK', 38500, 0],
        ],
      },
      {
        key: 'm3',
        name: 'Wireless Over-Ear Headphones',
        category: 'Audio',
        status: 'PUBLISHED',
        lowStockAt: 4,
        sold: 58,
        description:
          'Active noise-cancelling headphones with 40-hour battery life and fast charging over USB-C.',
        image: '/e7956140-af23-470d-926f-0d912c2b597e.jpg',
        variants: [['', 'WT-AUD-OE2', 62000, 0]],
      },
      {
        key: 'm4',
        name: 'Multi-Platform Game Controller',
        category: 'Gaming',
        status: 'PENDING_REVIEW',
        lowStockAt: 3,
        description:
          'Wireless controller for PC, Android and console, with hall-effect sticks and a rechargeable battery.',
        image: '/b8517aad-930f-4b7e-94f9-2a9d2e2c9476.jpg',
        variants: [
          ['Standard', 'WT-GAM-MPC', 165000, 8],
          ['With charging dock', 'WT-GAM-MPC-DK', 185000, 4],
        ],
      },
      {
        key: 'm5',
        name: 'Premium Coiled USB-C Cable',
        category: 'Cables & Adapters',
        status: 'PUBLISHED',
        lowStockAt: 10,
        sold: 135,
        description:
          'Braided coiled USB-C cable with aviator connector, rated for 100 W charging and 10 Gbps data.',
        image: '/c62286a3-76c0-4a86-840c-b46ccf204556.jpg',
        variants: [
          ['1 m', 'WT-CAB-CL1-1M', 8500, 25],
          ['2 m', 'WT-CAB-CL1-2M', 10500, 20],
          ['3 m', 'WT-CAB-CL1-3M', 12500, 15],
        ],
      },
      {
        key: 'm6',
        name: 'Ergonomic Wireless Mouse',
        category: 'Computer Accessories',
        status: 'PUBLISHED',
        sold: 180,
        description:
          'Vertical ergonomic mouse that reduces wrist strain, with silent clicks and a rechargeable battery.',
        image: '/ad7164ed-0e00-4573-8625-e9e7b612dc6a.jpg',
        variants: [['', 'WT-MOU-ERG', 32000, 18]],
        revision: {
          description:
            'Vertical ergonomic mouse that reduces wrist strain, with silent clicks, Bluetooth and USB receiver, and a rechargeable battery.',
          variants: [['', 'WT-MOU-ERG', 29500]],
        },
      },
      {
        key: 'm7',
        name: 'Compact USB-C to USB-A Adapter',
        category: 'Cables & Adapters',
        status: 'REJECTED',
        lowStockAt: 10,
        description:
          'Aluminium USB-C male to USB-A female adapter supporting USB 3.2 data transfer.',
        image: '/5cb9ebb2-f419-4289-87ac-af012ad0aed6.jpg',
        moderationNote:
          'Photos show a different brand from the title. Upload photos of the actual product.',
        variants: [['', 'WT-ADP-CA1', 6500, 40]],
      },
      {
        key: 'm8',
        name: 'Protective Travel Case',
        category: 'Computer Accessories',
        status: 'DRAFT',
        description:
          'Hard-shell case for mice, chargers and small accessories.',
        image: '/19107363-70ca-430e-855e-9902f8251c9f.jpg',
        variants: [
          ['Small', 'WT-ACC-TC1-S', 12000, 20],
          ['Large', 'WT-ACC-TC1-L', 15000, 15],
        ],
      },
      {
        key: 'm9',
        name: 'Rose Gold Smartwatch',
        category: 'Wearables',
        status: 'PENDING_REVIEW',
        lowStockAt: 3,
        description:
          'Smartwatch with heart-rate and sleep tracking, notifications and up to 7 days of battery life.',
        image: '/2d850c5c-e91d-4b30-9558-50f9c52454f0.jpg',
        variants: [
          ['40 mm', 'WT-WEA-RG1-40', 89000, 4],
          ['44 mm', 'WT-WEA-RG1-44', 95000, 3],
        ],
      },
      {
        key: 'm10',
        name: 'Wireless Earbuds Pro',
        category: 'Audio',
        status: 'PUBLISHED',
        sold: 640,
        description:
          'True wireless earbuds with noise cancelling, transparency mode and a wireless charging case.',
        image: '/66371c70-3d3a-4693-a11e-0bf1f010023a.jpg',
        variants: [
          ['White', 'WT-AUD-EBP-WH', 54000, 2],
          ['Black', 'WT-AUD-EBP-BK', 54000, 2],
          ['Blue', 'WT-AUD-EBP-BL', 54000, 0],
        ],
      },
      {
        key: 'm11',
        name: 'Wired Earbuds (2025 model)',
        category: 'Audio',
        status: 'ARCHIVED',
        sold: 412,
        description:
          'Wired in-ear earphones with an inline microphone and 3.5 mm jack.',
        image: '/66371c70-3d3a-4693-a11e-0bf1f010023a.jpg',
        variants: [['', 'WT-AUD-WE5', 9500, 0]],
      },
    ],
  },
  {
    slug: 'abuja-tech-plaza',
    name: 'Abuja Tech Plaza',
    city: 'Abuja',
    state: 'FCT Abuja',
    pickup: 'Banex Plaza, Wuse 2, Abuja',
    owner: {
      name: 'Musa Ibrahim',
      phone: '+2348065550102',
      email: 'musa@abujatech.example',
    },
    rates: [
      ['FCT Abuja', 2000, '1–2 days'],
      ['Niger', 3500, '2–3 days'],
      ['Kaduna', 4000, '2–4 days'],
      ['Kano', 4500, '3–4 days'],
      ['Lagos', 5500, '3–5 days'],
    ],
    products: [
      {
        key: 'a1',
        name: 'Fitness Smart Band',
        category: 'Wearables',
        status: 'PUBLISHED',
        sold: 210,
        description:
          'Slim fitness band with heart-rate, step and sleep tracking. Up to 10 days of battery and water resistant to 50 m.',
        image: '/2d850c5c-e91d-4b30-9558-50f9c52454f0.jpg',
        variants: [
          ['Black', 'ATP-FSB-BK', 24500, 12],
          ['Pink', 'ATP-FSB-PK', 24500, 6],
        ],
      },
      {
        key: 'a2',
        name: 'Bluetooth Gaming Headset',
        category: 'Audio',
        status: 'PUBLISHED',
        sold: 74,
        description:
          'Low-latency wireless headset with a detachable boom microphone and 30-hour battery.',
        image: '/e7956140-af23-470d-926f-0d912c2b597e.jpg',
        variants: [['', 'ATP-BGH-01', 41000, 9]],
      },
      {
        key: 'a3',
        name: 'USB-C Charging Cable (2-pack)',
        category: 'Cables & Adapters',
        status: 'PUBLISHED',
        sold: 530,
        description:
          'Two 1 m braided USB-C cables supporting 60 W fast charging.',
        image: '/c62286a3-76c0-4a86-840c-b46ccf204556.jpg',
        variants: [['', 'ATP-CBL-2P', 6000, 40]],
      },
    ],
  },
  {
    slug: 'iya-basira-provisions',
    name: 'Iya Basira Provisions',
    city: 'Ibadan',
    state: 'Oyo',
    pickup: 'Shop 14, Bodija Market, Ibadan',
    owner: {
      name: 'Basirat Adewale',
      phone: '+2348075550103',
      email: 'basirat@iyabasira.example',
    },
    rates: [
      ['Oyo', 1500, 'Same or next day'],
      ['Ogun', 2500, '1–2 days'],
      ['Lagos', 3000, '1–2 days'],
    ],
    products: [
      {
        key: 'b1',
        name: 'Fresh Juice Milk 300 ml (6-pack)',
        category: 'Drinks',
        status: 'PUBLISHED',
        sold: 880,
        description:
          'Chilled fruit juice and milk blend in 300 ml bottles. Mixed tropical flavours. Best before date printed on each bottle.',
        image: '/6d94693d-9a1c-4555-9c1f-a851a1d6c233.jpg',
        variants: [['', 'IBP-JML-6', 4200, 30]],
      },
      {
        key: 'b2',
        name: 'Loose Leaf Green Tea, 100 g',
        category: 'Tea & Coffee',
        status: 'PUBLISHED',
        sold: 145,
        description: 'Hand-picked green tea leaves, freshly packed every week.',
        image: '/c9e9c561-a700-401a-ba17-bdfdf318634a.jpg',
        variants: [['', 'IBP-GRT-100', 3500, 20]],
      },
      {
        key: 'b3',
        name: 'Citra Lemon Soda (6-pack)',
        category: 'Drinks',
        status: 'PUBLISHED',
        sold: 402,
        description: 'Sparkling lemon soda in 330 ml cans.',
        image: '/5f9725c1-6d1a-42f1-a73f-c2a0a5472824.jpg',
        variants: [['', 'IBP-CLS-6', 3500, 0]],
      },
      {
        key: 'b4',
        name: 'Fishy Bites Snack Mix',
        category: 'Snacks',
        status: 'PUBLISHED',
        sold: 690,
        description:
          'Crunchy fish-shaped crackers with a mild pepper seasoning.',
        image: '/4dd070a3-3577-49cc-9b72-adef3e5fd745.jpg',
        variants: [
          ['Small (150 g)', 'IBP-FSB-S', 1800, 50],
          ['Large (400 g)', 'IBP-FSB-L', 3200, 25],
        ],
      },
    ],
  },
];

export async function main() {
  if (['staging', 'production'].includes(process.env.NODE_ENV ?? ''))
    throw new Error('Refusing to load sample data on a hosted site.');

  // TRUNCATE skips the append-only row triggers on purpose: this is a dev reset.
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  await prisma.$executeRawUnsafe(
    `TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`,
  );

  const cats = new Map<string, string>();
  for (const [i, name] of categories.entries()) {
    const c = await prisma.category.create({
      data: {
        name,
        slug: name
          .toLowerCase()
          .replace(/&/g, 'and')
          .replace(/[^a-z0-9]+/g, '-'),
        position: i,
      },
    });
    cats.set(name, c.id);
    await prisma.commissionRule.create({
      data: {
        categoryId: c.id,
        rateBps: commissionBps[name],
        effectiveFrom: new Date('2026-01-01T00:00:00Z'),
      },
    });
  }

  const passwordHash = await hashPassword(DEV_STAFF_PASSWORD);

  const admin = await prisma.user.create({
    data: {
      passwordHash,
      name: 'Tolu Adeyemi',
      email: 'tolu@wakatrade.example',
      phone: '+2348095550100',
      phoneVerifiedAt: new Date(),
      emailVerifiedAt: new Date(),
      roles: { create: [{ role: Role.ADMIN }] },
    },
  });

  for (const m of merchants) {
    const owner = await prisma.user.create({
      data: {
        ...m.owner,
        passwordHash,
        phoneVerifiedAt: new Date(),
        emailVerifiedAt: new Date(),
        roles: { create: [{ role: Role.MERCHANT }] },
      },
    });
    const merchant = await prisma.merchant.create({
      data: {
        slug: m.slug,
        name: m.name,
        city: m.city,
        state: m.state,
        status: MerchantStatus.APPROVED,
        verifiedAt: new Date('2026-09-01T09:00:00Z'),
        submittedAt: new Date('2026-08-28T09:00:00Z'),
        reviewedAt: new Date('2026-09-01T09:00:00Z'),
        pickupAddress: m.pickup,
        businessAddress: m.pickup ?? `${m.city}, ${m.state}`,
        sells: SELLS[m.slug] ?? 'General goods',
        members: { create: [{ userId: owner.id, role: MemberRole.OWNER }] },
        deliveryRates: {
          create: m.rates.map(([state, fee, etaText]) => ({
            state,
            feeKobo: naira(fee),
            etaText,
          })),
        },
      },
    });

    for (const p of m.products) {
      const product = await prisma.product.create({
        data: {
          merchantId: merchant.id,
          categoryId: cats.get(p.category),
          name: p.name,
          description: p.description,
          status: p.status,
          lowStockAt: p.lowStockAt ?? 5,
          soldCount: p.sold ?? 0,
          moderationNote: p.moderationNote,
          submittedAt:
            p.status === 'DRAFT' ? null : new Date(Date.now() - 6 * 3_600_000),
          images: { create: [{ url: p.image, position: 0 }] },
        },
      });
      const variantIds: string[] = [];
      for (const [i, [name, sku, price, stock]] of p.variants.entries()) {
        const v = await prisma.variant.create({
          data: {
            productId: product.id,
            merchantId: merchant.id,
            name,
            sku,
            priceKobo: naira(price),
            stock,
            position: i,
          },
        });
        variantIds.push(v.id);
        if (stock > 0) {
          await prisma.inventoryMovement.create({
            data: { variantId: v.id, delta: stock, reason: 'SEED' },
          });
        }
      }
      if (p.revision) {
        await prisma.productRevision.create({
          data: {
            productId: product.id,
            submittedAt: new Date(Date.now() - 12 * 3_600_000),
            content: {
              name: p.name,
              description: p.revision.description,
              categoryId: cats.get(p.category),
              images: [p.image],
              variants: p.revision.variants.map(([name, sku, price], i) => ({
                id: variantIds[i],
                name,
                sku,
                priceKobo: String(naira(price)),
              })),
              newVariantStock: {},
            },
          },
        });
      }
      if (p.status === 'REJECTED') {
        await prisma.auditLog.create({
          data: {
            actorId: admin.id,
            actorRole: 'ADMIN',
            action: 'listing.rejected',
            targetType: 'Product',
            targetId: product.id,
            data: { note: p.moderationNote, merchant: m.name },
          },
        });
      }
    }
  }

  const counts = {
    merchants: await prisma.merchant.count(),
    products: await prisma.product.count(),
    variants: await prisma.variant.count(),
    published: await prisma.product.count({ where: { status: 'PUBLISHED' } }),
    pendingRevisions: await prisma.productRevision.count({
      where: { status: 'PENDING' },
    }),
  };
  console.log('Seeded', counts);
  console.log(
    `Staff accounts use the development password "${DEV_STAFF_PASSWORD}" (e.g. tolu@wakatrade.example, adaeze@gadgethub.example).`,
  );
}

// Runs when called directly (npm run db:seed).
if (require.main === module)
  main()
    .catch((e) => {
      console.error(e);
      process.exit(1);
    })
    .finally(() => prisma.$disconnect());
