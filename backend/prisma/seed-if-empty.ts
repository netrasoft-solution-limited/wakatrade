/**
 * First deploy of a hosted test site: fills an empty database with the sample
 * marketplace, and does nothing once any user exists, so restarts and
 * redeploys never wipe what testers created. Never runs in production.
 */
import { PrismaClient } from '@prisma/client';
import { main as seed } from './seed';

async function run() {
  if (process.env.NODE_ENV === 'production') return;
  const prisma = new PrismaClient();
  const users = await prisma.user.count();
  await prisma.$disconnect();
  if (users > 0) {
    console.log(`Database already has ${users} users; not seeding.`);
    return;
  }
  console.log('Empty database: loading the sample marketplace.');
  await seed();
}

run()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
