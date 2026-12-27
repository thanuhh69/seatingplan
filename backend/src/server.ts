import { getEnv } from './config/env.js';
import { buildApp } from './app.js';
import { disconnectPrisma, getPrisma } from './db/prisma.js';
import { seedDatabase } from '../prisma/seed.js';

async function main(): Promise<void> {
  const env = getEnv();

  if (process.env.AUTO_SEED_IF_EMPTY === 'true') {
    const prisma = getPrisma();
    const userCount = await prisma.user.count();
    if (userCount === 0) {
      console.log('Empty database detected with AUTO_SEED_IF_EMPTY=true; running initial seed...');
      const summary = await seedDatabase(prisma);
      console.log('Initial seed completed:', summary);
    }
  }

  const app = buildApp();

  const shutdown = async (signal: string) => {
    app.log.info(`Received ${signal}, shutting down...`);
    await app.close();
    await disconnectPrisma();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  await app.listen({ host: env.HOST, port: env.PORT });
  app.log.info(`SmartSeat backend running at http://${env.HOST}:${env.PORT}`);
}

main().catch(async (err) => {
  console.error('Failed to start SmartSeat backend:', err);
  await disconnectPrisma();
  process.exit(1);
});
