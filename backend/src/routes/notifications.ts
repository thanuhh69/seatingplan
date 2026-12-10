import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getPrisma } from '../db/prisma.js';
import { authenticate, requireRoles } from '../auth/middleware.js';
import {
  buildPaginatedResult,
  getPaginationSkipTake,
  paginationQuerySchema
} from '../lib/pagination.js';
import { retryNotificationById } from '../services/notifications.js';

const notificationQuerySchema = paginationQuerySchema.extend({
  status: z.enum(['PENDING', 'SENT', 'FAILED', 'RETRIED']).optional(),
  examId: z.string().optional()
});

export async function notificationRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    '/api/notifications',
    { preHandler: [authenticate, requireRoles('ADMIN', 'EXAM_CELL')] },
    async (request, reply) => {
      const { page, pageSize, search, status, examId } =
        notificationQuerySchema.parse(request.query);
      const prisma = getPrisma();

      const where = {
        ...(status ? { status } : {}),
        ...(examId ? { examId } : {}),
        ...(search
          ? {
              OR: [
                { recipientEmail: { contains: search, mode: 'insensitive' as const } },
                { subject: { contains: search, mode: 'insensitive' as const } },
                { notificationType: { contains: search, mode: 'insensitive' as const } }
              ]
            }
          : {})
      };

      const { skip, take } = getPaginationSkipTake(page, pageSize);
      const [items, total, failedCount] = await Promise.all([
        prisma.notificationLog.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip,
          take,
          include: {
            exam: { select: { id: true, name: true, date: true, session: true } },
            plan: { select: { id: true, version: true } }
          }
        }),
        prisma.notificationLog.count({ where }),
        prisma.notificationLog.count({ where: { status: 'FAILED' } })
      ]);

      return reply.send({
        ...buildPaginatedResult(items, total, page, pageSize),
        failedCount
      });
    }
  );

  app.post(
    '/api/notifications/:id/retry',
    { preHandler: [authenticate, requireRoles('ADMIN', 'EXAM_CELL')] },
    async (request, reply) => {
      const { id } = z.object({ id: z.string().min(1) }).parse(request.params);
      const updated = await retryNotificationById(id);
      if (!updated) {
        return reply.code(404).send({
          error: 'NotFound',
          message: 'Notification log entry not found'
        });
      }
      return reply.send(updated);
    }
  );

  app.post(
    '/api/notifications/retry-failed',
    { preHandler: [authenticate, requireRoles('ADMIN', 'EXAM_CELL')] },
    async (request, reply) => {
      const { examId } = z
        .object({ examId: z.string().optional() })
        .parse(request.body ?? {});
      const prisma = getPrisma();

      const failedLogs = await prisma.notificationLog.findMany({
        where: { status: 'FAILED', ...(examId ? { examId } : {}) },
        select: { id: true }
      });

      const results = [];
      for (const f of failedLogs) {
        const res = await retryNotificationById(f.id);
        if (res) results.push(res);
      }

      return reply.send({
        attempted: failedLogs.length,
        succeeded: results.filter((r) => r.status === 'RETRIED').length,
        stillFailed: results.filter((r) => r.status === 'FAILED').length
      });
    }
  );
}
