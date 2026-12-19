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

const sectionQuerySchema = paginationQuerySchema.extend({
  academicYearId: z.string().optional(),
  branchId: z.string().optional(),
  yearOfStudy: z.coerce.number().int().min(1).max(6).optional()
});

const createSectionSchema = z.object({
  branchId: z.string().min(1, 'Branch is required'),
  yearOfStudy: z.coerce.number().int().min(1).max(6),
  name: z.string().trim().min(1, 'Section name is required').max(16)
});

const updateSectionSchema = z.object({
  yearOfStudy: z.coerce.number().int().min(1).max(6).optional(),
  name: z.string().trim().min(1).max(16).optional()
});

export async function sectionRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    '/api/admin/sections',
    { preHandler: [authenticate, requireRoles('ADMIN', 'EXAM_CELL', 'FACULTY')] },
    async (request, reply) => {
      const { page, pageSize, search, academicYearId, branchId, yearOfStudy } =
        sectionQuerySchema.parse(request.query);
      const prisma = getPrisma();

      const where = {
        ...(branchId ? { branchId } : {}),
        ...(yearOfStudy ? { yearOfStudy } : {}),
        ...(academicYearId ? { branch: { academicYearId } } : {}),
        ...(search
          ? {
              OR: [
                { name: { contains: search, mode: 'insensitive' as const } },
                { branch: { code: { contains: search, mode: 'insensitive' as const } } }
              ]
            }
          : {})
      };

      const { skip, take } = getPaginationSkipTake(page, pageSize);
      const [items, total] = await Promise.all([
        prisma.section.findMany({
          where,
          orderBy: [{ branch: { code: 'asc' } }, { yearOfStudy: 'asc' }, { name: 'asc' }],
          skip,
          take,
          include: {
            branch: {
              select: {
                id: true,
                code: true,
                name: true,
                academicYearId: true,
                academicYear: { select: { id: true, name: true } }
              }
            },
            _count: { select: { students: true } }
          }
        }),
        prisma.section.count({ where })
      ]);

      return reply.send(buildPaginatedResult(items, total, page, pageSize));
    }
  );

  app.post(
    '/api/admin/sections',
    { preHandler: [authenticate, requireRoles('ADMIN')] },
    async (request, reply) => {
      const body = createSectionSchema.parse(request.body);
      const prisma = getPrisma();

      const created = await prisma.$transaction(async (tx) => {
        const section = await tx.section.create({
          data: {
            branchId: body.branchId,
            yearOfStudy: body.yearOfStudy,
            name: body.name.toUpperCase()
          },
          include: {
            branch: { select: { id: true, code: true, name: true } }
          }
        });

        await writeAuditLog(tx, {
          actorUserId: request.authUser!.sub,
          actorRole: request.authUser!.role,
          action: 'SECTION_CREATE',
          entityType: 'section',
          entityId: section.id,
          afterSummary: {
            branchId: section.branchId,
            yearOfStudy: section.yearOfStudy,
            name: section.name
          },
          ipAddress: request.ip
        });

        return section;
      });

      return reply.code(201).send(created);
    }
  );

  app.patch(
    '/api/admin/sections/:id',
    { preHandler: [authenticate, requireRoles('ADMIN')] },
    async (request, reply) => {
      const { id } = z.object({ id: z.string().min(1) }).parse(request.params);
      const body = updateSectionSchema.parse(request.body);
      const prisma = getPrisma();

      const existing = await prisma.section.findUnique({ where: { id } });
      if (!existing) {
        return reply.code(404).send({ error: 'NotFound', message: 'Section not found' });
      }

      const updated = await prisma.$transaction(async (tx) => {
        const section = await tx.section.update({
          where: { id },
          data: {
            yearOfStudy: body.yearOfStudy,
            name: body.name ? body.name.toUpperCase() : undefined
          }
        });

        await writeAuditLog(tx, {
          actorUserId: request.authUser!.sub,
          actorRole: request.authUser!.role,
          action: 'SECTION_UPDATE',
          entityType: 'section',
          entityId: section.id,
          beforeSummary: { name: existing.name, yearOfStudy: existing.yearOfStudy },
          afterSummary: { name: section.name, yearOfStudy: section.yearOfStudy },
          ipAddress: request.ip
        });

        return section;
      });

      return reply.send(updated);
    }
  );

  app.delete(
    '/api/admin/sections/:id',
    { preHandler: [authenticate, requireRoles('ADMIN')] },
    async (request, reply) => {
      const { id } = z.object({ id: z.string().min(1) }).parse(request.params);
      const prisma = getPrisma();

      const existing = await prisma.section.findUnique({ where: { id } });
      if (!existing) {
        return reply.code(404).send({ error: 'NotFound', message: 'Section not found' });
      }

      await prisma.$transaction(async (tx) => {
        const studentIds = (
          await tx.student.findMany({ where: { sectionId: id }, select: { id: true } })
        ).map((s) => s.id);

        if (studentIds.length > 0) {
          await tx.allocation.deleteMany({ where: { studentId: { in: studentIds } } });
        }
        await tx.examGroupSection.deleteMany({ where: { sectionId: id } });
        await tx.student.deleteMany({ where: { sectionId: id } });
        await tx.section.delete({ where: { id } });

        await writeAuditLog(tx, {
          actorUserId: request.authUser!.sub,
          actorRole: request.authUser!.role,
          action: 'SECTION_DELETE',
          entityType: 'section',
          entityId: id,
          beforeSummary: {
            name: existing.name,
            yearOfStudy: existing.yearOfStudy,
            removedStudents: studentIds.length
          },
          ipAddress: request.ip
        });
      });

      return reply.code(204).send();
    }
  );
}
