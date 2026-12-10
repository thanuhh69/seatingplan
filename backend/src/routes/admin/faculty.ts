import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { UserRole } from '@prisma/client';
import { getPrisma } from '../../db/prisma.js';
import { authenticate, requireRoles } from '../../auth/middleware.js';
import { hashPassword } from '../../auth/jwt.js';
import {
  buildPaginatedResult,
  getPaginationSkipTake,
  paginationQuerySchema
} from '../../lib/pagination.js';
import { writeAuditLog } from '../../lib/audit.js';

const facultyQuerySchema = paginationQuerySchema.extend({
  branchId: z.string().optional(),
  role: z.enum(['HOD', 'INVIGILATOR', 'FACULTY']).optional(),
  isActive: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true'))
});

const reportPermissionSchema = z.object({
  canViewMaster: z.boolean().optional(),
  canViewRoomPdf: z.boolean().optional(),
  canViewAttendance: z.boolean().optional(),
  canViewStudentList: z.boolean().optional(),
  branchOnly: z.boolean().optional()
});

const createFacultySchema = z.object({
  name: z.string().trim().min(2, 'Faculty name is required').max(120),
  email: z.string().trim().email('Valid email address is required'),
  role: z.enum(['HOD', 'INVIGILATOR', 'FACULTY']),
  branchId: z.string().min(1).optional().nullable(),
  password: z.string().min(8, 'Password must be at least 8 characters').optional(),
  reportPermission: reportPermissionSchema.optional()
});

const updateFacultySchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  email: z.string().trim().email().optional(),
  role: z.enum(['HOD', 'INVIGILATOR', 'FACULTY']).optional(),
  branchId: z.string().min(1).optional().nullable(),
  isActive: z.boolean().optional(),
  reportPermission: reportPermissionSchema.optional()
});

export async function facultyRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    '/api/admin/faculty',
    { preHandler: [authenticate, requireRoles('ADMIN', 'EXAM_CELL')] },
    async (request, reply) => {
      const { page, pageSize, search, branchId, role, isActive } =
        facultyQuerySchema.parse(request.query);
      const prisma = getPrisma();

      const where = {
        ...(branchId ? { branchId } : {}),
        ...(role ? { role } : {}),
        ...(isActive !== undefined ? { isActive } : {}),
        ...(search
          ? {
              OR: [
                { name: { contains: search, mode: 'insensitive' as const } },
                { email: { contains: search, mode: 'insensitive' as const } }
              ]
            }
          : {})
      };

      const { skip, take } = getPaginationSkipTake(page, pageSize);
      const [items, total] = await Promise.all([
        prisma.faculty.findMany({
          where,
          orderBy: [{ role: 'asc' }, { name: 'asc' }],
          skip,
          take,
          include: {
            branch: { select: { id: true, code: true, name: true } },
            reportPermission: true
          }
        }),
        prisma.faculty.count({ where })
      ]);

      return reply.send(buildPaginatedResult(items, total, page, pageSize));
    }
  );

  app.post(
    '/api/admin/faculty',
    { preHandler: [authenticate, requireRoles('ADMIN')] },
    async (request, reply) => {
      const body = createFacultySchema.parse(request.body);
      const email = body.email.toLowerCase();
      const prisma = getPrisma();
      const passwordHash = body.password ? await hashPassword(body.password) : null;

      const created = await prisma.$transaction(async (tx) => {
        let userId: string | null = null;
        if (passwordHash) {
          const user = await tx.user.create({
            data: {
              email,
              name: body.name,
              passwordHash,
              role: UserRole.FACULTY
            }
          });
          userId = user.id;
        }

        const isHod = body.role === 'HOD';
        const perm = body.reportPermission ?? {};

        const faculty = await tx.faculty.create({
          data: {
            name: body.name,
            email,
            role: body.role,
            branchId: body.branchId ?? null,
            userId,
            reportPermission: {
              create: {
                canViewMaster: perm.canViewMaster ?? isHod,
                canViewRoomPdf: perm.canViewRoomPdf ?? true,
                canViewAttendance: perm.canViewAttendance ?? isHod,
                canViewStudentList: perm.canViewStudentList ?? isHod,
                branchOnly: perm.branchOnly ?? true
              }
            }
          },
          include: {
            branch: { select: { id: true, code: true, name: true } },
            reportPermission: true
          }
        });

        await writeAuditLog(tx, {
          actorUserId: request.authUser!.sub,
          actorRole: request.authUser!.role,
          action: 'FACULTY_CREATE',
          entityType: 'faculty',
          entityId: faculty.id,
          afterSummary: { name: faculty.name, email: faculty.email, role: faculty.role },
          ipAddress: request.ip
        });

        return faculty;
      });

      return reply.code(201).send(created);
    }
  );

  app.patch(
    '/api/admin/faculty/:id',
    { preHandler: [authenticate, requireRoles('ADMIN')] },
    async (request, reply) => {
      const { id } = z.object({ id: z.string().min(1) }).parse(request.params);
      const body = updateFacultySchema.parse(request.body);
      const prisma = getPrisma();

      const existing = await prisma.faculty.findUnique({ where: { id } });
      if (!existing) {
        return reply.code(404).send({ error: 'NotFound', message: 'Faculty member not found' });
      }

      const updated = await prisma.$transaction(async (tx) => {
        const faculty = await tx.faculty.update({
          where: { id },
          data: {
            name: body.name,
            email: body.email ? body.email.toLowerCase() : undefined,
            role: body.role,
            branchId: body.branchId === undefined ? undefined : body.branchId,
            isActive: body.isActive,
            ...(body.reportPermission
              ? {
                  reportPermission: {
                    upsert: {
                      create: {
                        canViewMaster: body.reportPermission.canViewMaster ?? false,
                        canViewRoomPdf: body.reportPermission.canViewRoomPdf ?? true,
                        canViewAttendance: body.reportPermission.canViewAttendance ?? false,
                        canViewStudentList: body.reportPermission.canViewStudentList ?? false,
                        branchOnly: body.reportPermission.branchOnly ?? true
                      },
                      update: body.reportPermission
                    }
                  }
                }
              : {})
          },
          include: {
            branch: { select: { id: true, code: true, name: true } },
            reportPermission: true
          }
        });

        if (existing.userId && (body.name || body.email || body.isActive !== undefined)) {
          await tx.user.update({
            where: { id: existing.userId },
            data: {
              name: body.name,
              email: body.email ? body.email.toLowerCase() : undefined,
              isActive: body.isActive
            }
          });
        }

        await writeAuditLog(tx, {
          actorUserId: request.authUser!.sub,
          actorRole: request.authUser!.role,
          action: 'FACULTY_UPDATE',
          entityType: 'faculty',
          entityId: faculty.id,
          beforeSummary: { name: existing.name, role: existing.role, isActive: existing.isActive },
          afterSummary: { name: faculty.name, role: faculty.role, isActive: faculty.isActive },
          ipAddress: request.ip
        });

        return faculty;
      });

      return reply.send(updated);
    }
  );

  app.delete(
    '/api/admin/faculty/:id',
    { preHandler: [authenticate, requireRoles('ADMIN')] },
    async (request, reply) => {
      const { id } = z.object({ id: z.string().min(1) }).parse(request.params);
      const prisma = getPrisma();

      const existing = await prisma.faculty.findUnique({ where: { id } });
      if (!existing) {
        return reply.code(404).send({ error: 'NotFound', message: 'Faculty member not found' });
      }

      await prisma.$transaction(async (tx) => {
        await tx.faculty.delete({ where: { id } });
        await writeAuditLog(tx, {
          actorUserId: request.authUser!.sub,
          actorRole: request.authUser!.role,
          action: 'FACULTY_DELETE',
          entityType: 'faculty',
          entityId: id,
          beforeSummary: { name: existing.name, email: existing.email },
          ipAddress: request.ip
        });
      });

      return reply.code(204).send();
    }
  );
}
