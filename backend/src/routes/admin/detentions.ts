import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getPrisma } from '../../db/prisma.js';
import { authenticate, requireRoles } from '../../auth/middleware.js';
import {
  buildPaginatedResult,
  getPaginationSkipTake,
  paginationQuerySchema
} from '../../lib/pagination.js';
import { writeAuditLog } from '../../lib/audit.js';
import { detectPostPublishStudentImpact } from '../../services/postPublishDetector.js';

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format');

const detentionQuerySchema = paginationQuerySchema.extend({
  academicYearId: z.string().optional(),
  status: z.enum(['active', 'inactive', 'all']).default('active')
});

const createDetentionSchema = z
  .object({
    studentId: z.string().min(1).optional(),
    academicYearId: z.string().min(1).optional(),
    regNo: z.string().trim().min(1).optional(),
    fromDate: isoDate,
    reason: z.string().trim().min(3, 'Reason must be at least 3 characters').max(300)
  })
  .refine((d) => Boolean(d.studentId || (d.academicYearId && d.regNo)), {
    message: 'Provide either studentId or both academicYearId and regNo'
  });

const releaseDetentionSchema = z.object({
  toDate: isoDate.optional()
});

export async function detentionRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    '/api/admin/detentions',
    { preHandler: [authenticate, requireRoles('ADMIN', 'EXAM_CELL')] },
    async (request, reply) => {
      const { page, pageSize, search, academicYearId, status } =
        detentionQuerySchema.parse(request.query);
      const prisma = getPrisma();

      const where = {
        ...(status === 'active' ? { active: true } : status === 'inactive' ? { active: false } : {}),
        ...(academicYearId ? { student: { academicYearId } } : {}),
        ...(search
          ? {
              OR: [
                { reason: { contains: search, mode: 'insensitive' as const } },
                { student: { regNo: { contains: search, mode: 'insensitive' as const } } },
                { student: { name: { contains: search, mode: 'insensitive' as const } } }
              ]
            }
          : {})
      };

      const { skip, take } = getPaginationSkipTake(page, pageSize);
      const [items, total] = await Promise.all([
        prisma.detention.findMany({
          where,
          orderBy: [{ active: 'desc' }, { fromDate: 'desc' }, { createdAt: 'desc' }],
          skip,
          take,
          include: {
            student: {
              select: {
                id: true,
                regNo: true,
                name: true,
                yearOfStudy: true,
                academicYear: { select: { id: true, name: true } },
                branch: { select: { id: true, code: true } },
                section: { select: { id: true, name: true } }
              }
            },
            createdBy: { select: { id: true, name: true, email: true } }
          }
        }),
        prisma.detention.count({ where })
      ]);

      return reply.send(buildPaginatedResult(items, total, page, pageSize));
    }
  );

  app.post(
    '/api/admin/detentions',
    { preHandler: [authenticate, requireRoles('ADMIN')] },
    async (request, reply) => {
      const body = createDetentionSchema.parse(request.body);
      const prisma = getPrisma();

      const student = body.studentId
        ? await prisma.student.findUnique({ where: { id: body.studentId } })
        : await prisma.student.findUnique({
            where: {
              academicYearId_regNo: {
                academicYearId: body.academicYearId!,
                regNo: body.regNo!.toUpperCase()
              }
            }
          });

      if (!student) {
        return reply.code(404).send({
          error: 'NotFound',
          message: 'Student not found for detention record'
        });
      }

      const activeExisting = await prisma.detention.findFirst({
        where: { studentId: student.id, active: true }
      });

      if (activeExisting) {
        return reply.code(409).send({
          error: 'Conflict',
          message: `Student ${student.regNo} already has an active detention record`
        });
      }

      const created = await prisma.$transaction(async (tx) => {
        const detention = await tx.detention.create({
          data: {
            studentId: student.id,
            fromDate: new Date(`${body.fromDate}T00:00:00.000Z`),
            reason: body.reason,
            active: true,
            createdById: request.authUser!.sub
          },
          include: {
            student: {
              select: {
                id: true,
                regNo: true,
                name: true,
                yearOfStudy: true,
                branch: { select: { code: true } },
                section: { select: { name: true } }
              }
            }
          }
        });

        await writeAuditLog(tx, {
          actorUserId: request.authUser!.sub,
          actorRole: request.authUser!.role,
          action: 'DETENTION_CREATE',
          entityType: 'detention',
          entityId: detention.id,
          afterSummary: {
            studentId: student.id,
            regNo: student.regNo,
            fromDate: body.fromDate,
            reason: body.reason,
            active: true
          },
          ipAddress: request.ip
        });

        return detention;
      });

      await detectPostPublishStudentImpact({
        studentId: student.id,
        sectionIds: [student.sectionId],
        changeType: 'DETENTION_ADDED',
        summary: `Student ${student.regNo} (${student.name}) was added to the detained list (${body.reason}).`
      });

      return reply.code(201).send(created);
    }
  );

  // Release / revoke detention while keeping complete history (active = false, toDate recorded)
  app.patch(
    '/api/admin/detentions/:id/release',
    { preHandler: [authenticate, requireRoles('ADMIN')] },
    async (request, reply) => {
      const { id } = z.object({ id: z.string().min(1) }).parse(request.params);
      const body = releaseDetentionSchema.parse(request.body ?? {});
      const prisma = getPrisma();

      const existing = await prisma.detention.findUnique({
        where: { id },
        include: { student: { select: { id: true, regNo: true, name: true, sectionId: true } } }
      });
      if (!existing) {
        return reply.code(404).send({ error: 'NotFound', message: 'Detention record not found' });
      }
      if (!existing.active) {
        return reply.code(400).send({
          error: 'InvalidState',
          message: 'Detention record is already inactive'
        });
      }

      const todayIso = new Date().toISOString().slice(0, 10);
      const toDate = new Date(`${body.toDate ?? todayIso}T00:00:00.000Z`);

      const updated = await prisma.$transaction(async (tx) => {
        const detention = await tx.detention.update({
          where: { id },
          data: {
            active: false,
            toDate
          }
        });

        await writeAuditLog(tx, {
          actorUserId: request.authUser!.sub,
          actorRole: request.authUser!.role,
          action: 'DETENTION_RELEASE',
          entityType: 'detention',
          entityId: id,
          beforeSummary: { regNo: existing.student.regNo, active: true },
          afterSummary: {
            regNo: existing.student.regNo,
            active: false,
            toDate: toDate.toISOString().slice(0, 10)
          },
          ipAddress: request.ip
        });

        return detention;
      });

      await detectPostPublishStudentImpact({
        studentId: existing.student.id,
        sectionIds: [existing.student.sectionId],
        changeType: 'DETENTION_RELEASED',
        summary: `Student ${existing.student.regNo} (${existing.student.name}) was released from detention.`
      });

      return reply.send(updated);
    }
  );
}
