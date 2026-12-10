import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getPrisma } from '../db/prisma.js';
import { authenticate, requireRoles } from '../auth/middleware.js';
import { getEnv } from '../config/env.js';
import { writeAuditLog } from '../lib/audit.js';
import { seedDatabase } from '../../prisma/seed.js';

const resetSchema = z.object({
  confirmed: z.literal(true, {
    errorMap: () => ({ message: 'Explicit confirmation (confirmed: true) is required' })
  })
});

export async function demoResetRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    '/api/admin/demo-reset',
    { preHandler: [authenticate, requireRoles('ADMIN')] },
    async (request, reply) => {
      resetSchema.parse(request.body);
      const env = getEnv();

      if (env.NODE_ENV === 'production' && process.env.ALLOW_DEMO_RESET !== 'true') {
        return reply.code(403).send({
          error: 'Forbidden',
          message: 'Demo reset is disabled in production unless ALLOW_DEMO_RESET=true'
        });
      }

      const prisma = getPrisma();

      // Clean transactional wipe in FK-safe order, then re-run deterministic seed
      await prisma.$transaction(async (tx) => {
        await tx.notificationLog.deleteMany();
        await tx.allocation.deleteMany();
        await tx.benchBlock.deleteMany();
        await tx.seatingPlan.deleteMany();
        await tx.examRoom.deleteMany();
        await tx.examGroupSection.deleteMany();
        await tx.examGroup.deleteMany();
        await tx.exam.deleteMany();
        await tx.detention.deleteMany();
        await tx.student.deleteMany();
        await tx.section.deleteMany();
        await tx.facultyReportPermission.deleteMany();
        await tx.faculty.deleteMany();
        await tx.classroom.deleteMany();
        await tx.branch.deleteMany();
        await tx.academicYear.deleteMany();
      });

      const summary = await seedDatabase(prisma);

      await writeAuditLog(prisma, {
        actorUserId: request.authUser!.sub,
        actorRole: request.authUser!.role,
        action: 'DEMO_DATA_RESET',
        entityType: 'system',
        afterSummary: summary,
        ipAddress: request.ip
      });

      return reply.send({
        reset: true,
        summary
      });
    }
  );
}
