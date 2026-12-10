import type { FastifyInstance } from 'fastify';
import { getPrisma } from '../db/prisma.js';

export async function healthRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/health', async (_request, reply) => {
    try {
      const prisma = getPrisma();
      await prisma.$queryRaw`SELECT 1`;
      return reply.send({
        status: 'ok',
        service: 'smartseat-backend',
        database: 'connected',
        timestamp: new Date().toISOString()
      });
    } catch {
      return reply.code(503).send({
        status: 'degraded',
        service: 'smartseat-backend',
        database: 'disconnected',
        timestamp: new Date().toISOString()
      });
    }
  });
}
