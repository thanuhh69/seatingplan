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

const branchQuerySchema = paginationQuerySchema.extend({
  academicYearId: z.string().optional()
});

const createBranchSchema = z.object({
  academicYearId: z.string().min(1, 'Academic year is required'),
  code: z
    .string()
    .trim()
    .min(2, 'Branch code must be at least 2 characters')
    .max(16)
    .regex(/^[A-Za-z0-9_-]+$/, 'Branch code must be alphanumeric'),
  name: z.string().trim().min(2, 'Branch name is required').max(120)
});

const updateBranchSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(16)
    .regex(/^[A-Za-z0-9_-]+$/)
    .optional(),
  name: z.string().trim().min(2).max(120).optional()
});

export async function branchRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    '/api/admin/branches',
    { preHandler: [authenticate, requireRoles('ADMIN', 'EXAM_CELL', 'FACULTY')] },
    async (request, reply) => {
      const { page, pageSize, search, academicYearId } = branchQuerySchema.parse(request.query);
      const prisma = getPrisma();

      const where = {
        ...(academicYearId ? { academicYearId } : {}),
        ...(search
          ? {
              OR: [
                { code: { contains: search, mode: 'insensitive' as const } },
                { name: { contains: search, mode: 'insensitive' as const } }
              ]
            }
          : {})
      };

      const { skip, take } = getPaginationSkipTake(page, pageSize);
      const [items, total] = await Promise.all([
        prisma.branch.findMany({
          where,
          orderBy: [{ code: 'asc' }],
          skip,
          take,
          include: {
            academicYear: { select: { id: true, name: true, isActive: true } },
            _count: { select: { sections: true, students: true, faculty: true } }
          }
        }),
        prisma.branch.count({ where })
      ]);

      return reply.send(buildPaginatedResult(items, total, page, pageSize));
    }
  );

  app.post(
    '/api/admin/branches',
    { preHandler: [authenticate, requireRoles('ADMIN')] },
    async (request, reply) => {
      const body = createBranchSchema.parse(request.body);
      const prisma = getPrisma();

      const branch = await prisma.$transaction(async (tx) => {
        const created = await tx.branch.create({
          data: {
            academicYearId: body.academicYearId,
            code: body.code.toUpperCase(),
            name: body.name
          },
          include: {
            academicYear: { select: { id: true, name: true } }
          }
        });

        await writeAuditLog(tx, {
          actorUserId: request.authUser!.sub,
          actorRole: request.authUser!.role,
          action: 'BRANCH_CREATE',
          entityType: 'branch',
          entityId: created.id,
          afterSummary: { code: created.code, name: created.name, academicYearId: created.academicYearId },
          ipAddress: request.ip
        });

        return created;
      });

      return reply.code(201).send(branch);
    }
  );

  app.patch(
    '/api/admin/branches/:id',
    { preHandler: [authenticate, requireRoles('ADMIN')] },
    async (request, reply) => {
      const { id } = z.object({ id: z.string().min(1) }).parse(request.params);
      const body = updateBranchSchema.parse(request.body);
      const prisma = getPrisma();

      const existing = await prisma.branch.findUnique({ where: { id } });
      if (!existing) {
        return reply.code(404).send({ error: 'NotFound', message: 'Branch not found' });
      }

      const updated = await prisma.$transaction(async (tx) => {
        const branch = await tx.branch.update({
          where: { id },
          data: {
            code: body.code ? body.code.toUpperCase() : undefined,
            name: body.name
          }
        });

        await writeAuditLog(tx, {
          actorUserId: request.authUser!.sub,
          actorRole: request.authUser!.role,
          action: 'BRANCH_UPDATE',
          entityType: 'branch',
          entityId: branch.id,
          beforeSummary: { code: existing.code, name: existing.name },
          afterSummary: { code: branch.code, name: branch.name },
          ipAddress: request.ip
        });

        return branch;
      });

      return reply.send(updated);
    }
  );

  app.delete(
    '/api/admin/branches/:id',
    { preHandler: [authenticate, requireRoles('ADMIN')] },
    async (request, reply) => {
      const { id } = z.object({ id: z.string().min(1) }).parse(request.params);
      const prisma = getPrisma();

      const existing = await prisma.branch.findUnique({ where: { id } });
      if (!existing) {
        return reply.code(404).send({ error: 'NotFound', message: 'Branch not found' });
      }

      await prisma.$transaction(async (tx) => {
        const studentIds = (
          await tx.student.findMany({ where: { branchId: id }, select: { id: true } })
        ).map((s) => s.id);
        const sectionIds = (
          await tx.section.findMany({ where: { branchId: id }, select: { id: true } })
        ).map((s) => s.id);

        if (studentIds.length > 0) {
          await tx.allocation.deleteMany({ where: { studentId: { in: studentIds } } });
        }
        if (sectionIds.length > 0) {
          await tx.examGroupSection.deleteMany({ where: { sectionId: { in: sectionIds } } });
        }
        await tx.examGroup.deleteMany({ where: { branchId: id } });
        await tx.student.deleteMany({ where: { branchId: id } });
        await tx.section.deleteMany({ where: { branchId: id } });
        await tx.branch.delete({ where: { id } });

        await writeAuditLog(tx, {
          actorUserId: request.authUser!.sub,
          actorRole: request.authUser!.role,
          action: 'BRANCH_DELETE',
          entityType: 'branch',
          entityId: id,
          beforeSummary: {
            code: existing.code,
            name: existing.name,
            removedSections: sectionIds.length,
            removedStudents: studentIds.length
          },
          ipAddress: request.ip
        });
      });

      return reply.code(204).send();
    }
  );
}
