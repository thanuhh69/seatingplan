import { getEnv } from './config/env.js';
import { buildApp } from './app.js';
import { disconnectPrisma } from './db/prisma.js';

async function main(): Promise<void> {
  const env = getEnv();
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
