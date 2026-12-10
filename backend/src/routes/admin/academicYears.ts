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

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format');

const createAcademicYearSchema = z
  .object({
    name: z.string().trim().min(4, 'Academic year name is required (e.g. 2025-2026)').max(32),
    startDate: isoDate,
    endDate: isoDate,
    isActive: z.boolean().optional().default(false)
  })
  .refine((d) => new Date(d.endDate) > new Date(d.startDate), {
    path: ['endDate'],
    message: 'End date must be after start date'
  });

const updateAcademicYearSchema = z.object({
  name: z.string().trim().min(4).max(32).optional(),
  startDate: isoDate.optional(),
  endDate: isoDate.optional(),
  isActive: z.boolean().optional()
});

export async function academicYearRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    '/api/admin/academic-years',
    { preHandler: [authenticate, requireRoles('ADMIN', 'EXAM_CELL', 'FACULTY')] },
    async (request, reply) => {
      const { page, pageSize, search } = paginationQuerySchema.parse(request.query);
      const prisma = getPrisma();

      const where = search
        ? { name: { contains: search, mode: 'insensitive' as const } }
        : {};

      const { skip, take } = getPaginationSkipTake(page, pageSize);
      const [items, total] = await Promise.all([
        prisma.academicYear.findMany({
          where,
          orderBy: [{ isActive: 'desc' }, { startDate: 'desc' }],
          skip,
          take,
          include: {
            _count: { select: { branches: true, students: true, exams: true } }
          }
        }),
        prisma.academicYear.count({ where })
      ]);

      return reply.send(buildPaginatedResult(items, total, page, pageSize));
    }
  );

  app.post(
    '/api/admin/academic-years',
    { preHandler: [authenticate, requireRoles('ADMIN')] },
    async (request, reply) => {
      const body = createAcademicYearSchema.parse(request.body);
      const prisma = getPrisma();

      const created = await prisma.$transaction(async (tx) => {
        if (body.isActive) {
          await tx.academicYear.updateMany({
            where: { isActive: true },
            data: { isActive: false }
          });
        }

        const year = await tx.academicYear.create({
          data: {
            name: body.name,
            startDate: new Date(`${body.startDate}T00:00:00.000Z`),
            endDate: new Date(`${body.endDate}T00:00:00.000Z`),
            isActive: body.isActive
          }
        });

        await writeAuditLog(tx, {
          actorUserId: request.authUser!.sub,
          actorRole: request.authUser!.role,
          action: 'ACADEMIC_YEAR_CREATE',
          entityType: 'academic_year',
          entityId: year.id,
          afterSummary: { name: year.name, isActive: year.isActive },
          ipAddress: request.ip
        });

        return year;
      });

      return reply.code(201).send(created);
    }
  );

  app.patch(
    '/api/admin/academic-years/:id',
    { preHandler: [authenticate, requireRoles('ADMIN')] },
    async (request, reply) => {
      const { id } = z.object({ id: z.string().min(1) }).parse(request.params);
      const body = updateAcademicYearSchema.parse(request.body);
      const prisma = getPrisma();

      const existing = await prisma.academicYear.findUnique({ where: { id } });
      if (!existing) {
        return reply.code(404).send({ error: 'NotFound', message: 'Academic year not found' });
      }

      const nextStart = body.startDate
        ? new Date(`${body.startDate}T00:00:00.000Z`)
        : existing.startDate;
      const nextEnd = body.endDate
        ? new Date(`${body.endDate}T00:00:00.000Z`)
        : existing.endDate;

      if (nextEnd <= nextStart) {
        return reply.code(400).send({
          error: 'ValidationError',
          message: 'End date must be after start date'
        });
      }

      const updated = await prisma.$transaction(async (tx) => {
        if (body.isActive === true) {
          await tx.academicYear.updateMany({
            where: { isActive: true, id: { not: id } },
            data: { isActive: false }
          });
        }

        const year = await tx.academicYear.update({
          where: { id },
          data: {
            name: body.name,
            startDate: nextStart,
            endDate: nextEnd,
            isActive: body.isActive
          }
        });

        await writeAuditLog(tx, {
          actorUserId: request.authUser!.sub,
          actorRole: request.authUser!.role,
          action: 'ACADEMIC_YEAR_UPDATE',
          entityType: 'academic_year',
          entityId: year.id,
          beforeSummary: { name: existing.name, isActive: existing.isActive },
          afterSummary: { name: year.name, isActive: year.isActive },
          ipAddress: request.ip
        });

        return year;
      });

      return reply.send(updated);
    }
  );
}
