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
import { normalizeE164Phone } from '../../lib/phone.js';
import { parseAndValidateFacultyImport } from '../../domain/facultyImport.js';

const facultyQuerySchema = paginationQuerySchema.extend({
  branchId: z.string().optional(),
  department: z.string().trim().optional(),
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
  employeeId: z.string().trim().max(40).optional().nullable(),
  name: z.string().trim().min(2, 'Faculty name is required').max(120),
  department: z.string().trim().max(80).optional().nullable(),
  designation: z.string().trim().max(80).optional().nullable(),
  email: z.string().trim().email('Valid email address is required'),
  phone: z.string().trim().max(30).optional().nullable(),
  role: z.enum(['HOD', 'INVIGILATOR', 'FACULTY']).default('INVIGILATOR'),
  branchId: z.string().min(1).optional().nullable(),
  password: z.string().min(8, 'Password must be at least 8 characters').optional(),
  reportPermission: reportPermissionSchema.optional()
});

const updateFacultySchema = z.object({
  employeeId: z.string().trim().max(40).optional().nullable(),
  name: z.string().trim().min(2).max(120).optional(),
  department: z.string().trim().max(80).optional().nullable(),
  designation: z.string().trim().max(80).optional().nullable(),
  email: z.string().trim().email().optional(),
  phone: z.string().trim().max(30).optional().nullable(),
  role: z.enum(['HOD', 'INVIGILATOR', 'FACULTY']).optional(),
  branchId: z.string().min(1).optional().nullable(),
  isActive: z.boolean().optional(),
  reportPermission: reportPermissionSchema.optional()
});

const facultyImportPreviewSchema = z
  .object({
    csvText: z.string().optional(),
    fileBase64: z.string().optional(),
    fileName: z.string().optional()
  })
  .refine(
    (v) => Boolean(v.csvText?.trim() || v.fileBase64?.trim()),
    'Provide either CSV text or an uploaded CSV/Excel file'
  );

const facultyImportCommitSchema = z
  .object({
    csvText: z.string().optional(),
    fileBase64: z.string().optional(),
    fileName: z.string().optional(),
    confirmUpsert: z.boolean().optional().default(true)
  })
  .refine(
    (v) => Boolean(v.csvText?.trim() || v.fileBase64?.trim()),
    'Provide either CSV text or an uploaded CSV/Excel file'
  );

export async function facultyRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    '/api/admin/faculty',
    { preHandler: [authenticate, requireRoles('ADMIN', 'EXAM_CELL')] },
    async (request, reply) => {
      const { page, pageSize, search, branchId, department, role, isActive } =
        facultyQuerySchema.parse(request.query);
      const prisma = getPrisma();

      const where = {
        ...(branchId ? { branchId } : {}),
        ...(department
          ? { department: { equals: department, mode: 'insensitive' as const } }
          : {}),
        ...(role ? { role } : {}),
        ...(isActive !== undefined ? { isActive } : {}),
        ...(search
          ? {
              OR: [
                { name: { contains: search, mode: 'insensitive' as const } },
                { email: { contains: search, mode: 'insensitive' as const } },
                { employeeId: { contains: search, mode: 'insensitive' as const } },
                { department: { contains: search, mode: 'insensitive' as const } },
                { designation: { contains: search, mode: 'insensitive' as const } },
                { phone: { contains: search, mode: 'insensitive' as const } }
              ]
            }
          : {})
      };

      const { skip, take } = getPaginationSkipTake(page, pageSize);
      const [items, total, distinctDepts] = await Promise.all([
        prisma.faculty.findMany({
          where,
          orderBy: [{ isActive: 'desc' }, { role: 'asc' }, { name: 'asc' }],
          skip,
          take,
          include: {
            branch: { select: { id: true, code: true, name: true } },
            reportPermission: true
          }
        }),
        prisma.faculty.count({ where }),
        prisma.faculty.findMany({
          where: { department: { not: null } },
          select: { department: true },
          distinct: ['department'],
          orderBy: { department: 'asc' }
        })
      ]);

      return reply.send({
        ...buildPaginatedResult(items, total, page, pageSize),
        departments: distinctDepts
          .map((d) => d.department)
          .filter((d): d is string => Boolean(d))
      });
    }
  );

  app.post(
    '/api/admin/faculty',
    { preHandler: [authenticate, requireRoles('ADMIN')] },
    async (request, reply) => {
      const body = createFacultySchema.parse(request.body);
      const email = body.email.toLowerCase();
      const employeeId = body.employeeId ? body.employeeId.trim().toUpperCase() : null;

      const phoneCheck = normalizeE164Phone(body.phone);
      if (!phoneCheck.valid) {
        return reply.code(400).send({
          error: 'ValidationError',
          message: phoneCheck.error || 'Invalid phone number'
        });
      }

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
            employeeId,
            name: body.name,
            department: body.department?.trim() || null,
            designation: body.designation?.trim() || null,
            email,
            phone: phoneCheck.normalized,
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
          afterSummary: {
            employeeId: faculty.employeeId,
            name: faculty.name,
            email: faculty.email,
            phone: faculty.phone,
            role: faculty.role
          },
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

      // Block deactivating a faculty member who is assigned in any PUBLISHED seating plan
      if (body.isActive === false && existing.isActive) {
        const [publishedSlot, publishedLegacy] = await Promise.all([
          prisma.examRoomInvigilator.findFirst({
            where: {
              facultyId: id,
              exam: { plans: { some: { status: 'PUBLISHED' } } }
            },
            include: {
              exam: { select: { name: true } },
              examRoom: { include: { room: { select: { name: true } } } }
            }
          }),
          prisma.examRoom.findFirst({
            where: {
              invigilatorId: id,
              exam: { plans: { some: { status: 'PUBLISHED' } } }
            },
            include: {
              exam: { select: { name: true } },
              room: { select: { name: true } }
            }
          })
        ]);
        if (publishedSlot || publishedLegacy) {
          const examName = publishedSlot?.exam.name ?? publishedLegacy!.exam.name;
          const roomName = publishedSlot?.examRoom.room.name ?? publishedLegacy!.room.name;
          return reply.code(409).send({
            error: 'FacultyAssignedInPublishedPlan',
            message: `Cannot deactivate ${existing.name}: currently assigned as invigilator for room ${roomName} in published exam "${examName}". Reassign the room first.`
          });
        }
      }

      let normalizedPhone: string | null | undefined = undefined;
      if (body.phone !== undefined) {
        const phoneCheck = normalizeE164Phone(body.phone);
        if (!phoneCheck.valid) {
          return reply.code(400).send({
            error: 'ValidationError',
            message: phoneCheck.error || 'Invalid phone number'
          });
        }
        normalizedPhone = phoneCheck.normalized;
      }

      const employeeId =
        body.employeeId === undefined
          ? undefined
          : body.employeeId
          ? body.employeeId.trim().toUpperCase()
          : null;

      const updated = await prisma.$transaction(async (tx) => {
        const faculty = await tx.faculty.update({
          where: { id },
          data: {
            employeeId,
            name: body.name,
            department:
              body.department === undefined ? undefined : body.department?.trim() || null,
            designation:
              body.designation === undefined ? undefined : body.designation?.trim() || null,
            email: body.email ? body.email.toLowerCase() : undefined,
            phone: normalizedPhone,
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
          beforeSummary: {
            employeeId: existing.employeeId,
            name: existing.name,
            email: existing.email,
            phone: existing.phone,
            role: existing.role,
            isActive: existing.isActive
          },
          afterSummary: {
            employeeId: faculty.employeeId,
            name: faculty.name,
            email: faculty.email,
            phone: faculty.phone,
            role: faculty.role,
            isActive: faculty.isActive
          },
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

      // Block deletion if this faculty member is assigned as invigilator in any published exam plan
      const [publishedSlot, publishedAssignment] = await Promise.all([
        prisma.examRoomInvigilator.findFirst({
          where: {
            facultyId: id,
            exam: { plans: { some: { status: 'PUBLISHED' } } }
          },
          include: {
            exam: { select: { name: true } },
            examRoom: { include: { room: { select: { name: true } } } }
          }
        }),
        prisma.examRoom.findFirst({
          where: {
            invigilatorId: id,
            exam: { plans: { some: { status: 'PUBLISHED' } } }
          },
          include: {
            exam: { select: { name: true } },
            room: { select: { name: true } }
          }
        })
      ]);

      if (publishedSlot || publishedAssignment) {
        const examName = publishedSlot?.exam.name ?? publishedAssignment!.exam.name;
        const roomName = publishedSlot?.examRoom.room.name ?? publishedAssignment!.room.name;
        return reply.code(409).send({
          error: 'FacultyAssignedInPublishedPlan',
          message: `Cannot delete ${existing.name}: currently assigned as invigilator for room ${roomName} in published exam "${examName}". Reassign the room first.`
        });
      }

      await prisma.$transaction(async (tx) => {
        await tx.faculty.delete({ where: { id } });
        await writeAuditLog(tx, {
          actorUserId: request.authUser!.sub,
          actorRole: request.authUser!.role,
          action: 'FACULTY_DELETE',
          entityType: 'faculty',
          entityId: id,
          beforeSummary: {
            employeeId: existing.employeeId,
            name: existing.name,
            email: existing.email
          },
          ipAddress: request.ip
        });
      });

      return reply.code(204).send();
    }
  );

  app.post(
    '/api/admin/faculty/import/preview',
    { preHandler: [authenticate, requireRoles('ADMIN')] },
    async (request, reply) => {
      const body = facultyImportPreviewSchema.parse(request.body);
      const prisma = getPrisma();

      const existingFaculty = await prisma.faculty.findMany({
        select: { id: true, employeeId: true, email: true, name: true }
      });

      try {
        const preview = parseAndValidateFacultyImport({
          csvText: body.csvText,
          fileBase64: body.fileBase64,
          fileName: body.fileName,
          existingFaculty
        });
        return reply.send(preview);
      } catch (err) {
        return reply.code(400).send({
          error: 'ImportParseError',
          message: err instanceof Error ? err.message : 'Unable to parse uploaded file'
        });
      }
    }
  );

  app.post(
    '/api/admin/faculty/import/commit',
    { preHandler: [authenticate, requireRoles('ADMIN')] },
    async (request, reply) => {
      const body = facultyImportCommitSchema.parse(request.body);
      const prisma = getPrisma();

      const existingFaculty = await prisma.faculty.findMany({
        select: { id: true, employeeId: true, email: true, name: true }
      });

      let preview;
      try {
        preview = parseAndValidateFacultyImport({
          csvText: body.csvText,
          fileBase64: body.fileBase64,
          fileName: body.fileName,
          existingFaculty
        });
      } catch (err) {
        return reply.code(400).send({
          error: 'ImportParseError',
          message: err instanceof Error ? err.message : 'Unable to parse uploaded file'
        });
      }

      const toCreate = preview.rows.filter((r) => r.action === 'CREATE');
      const toUpdate = body.confirmUpsert
        ? preview.rows.filter((r) => r.action === 'UPDATE' && r.existingFacultyId)
        : [];
      const skipped = preview.rows.filter(
        (r) => r.action === 'ERROR' || (!body.confirmUpsert && r.action === 'UPDATE')
      );

      let addedCount = 0;
      let updatedCount = 0;

      await prisma.$transaction(async (tx) => {
        for (const row of toCreate) {
          const isHod = row.role === 'HOD';
          await tx.faculty.create({
            data: {
              employeeId: row.employeeId,
              name: row.name,
              department: row.department,
              designation: row.designation,
              email: row.email,
              phone: row.phone,
              role: row.role,
              reportPermission: {
                create: {
                  canViewMaster: isHod,
                  canViewRoomPdf: true,
                  canViewAttendance: isHod,
                  canViewStudentList: isHod,
                  branchOnly: true
                }
              }
            }
          });
          addedCount += 1;
        }

        for (const row of toUpdate) {
          await tx.faculty.update({
            where: { id: row.existingFacultyId! },
            data: {
              name: row.name,
              department: row.department,
              designation: row.designation,
              email: row.email,
              phone: row.phone,
              role: row.role
            }
          });
          updatedCount += 1;
        }

        await writeAuditLog(tx, {
          actorUserId: request.authUser!.sub,
          actorRole: request.authUser!.role,
          action: 'FACULTY_BULK_IMPORT',
          entityType: 'faculty',
          entityId: 'bulk',
          afterSummary: {
            fileName: body.fileName ?? 'csv',
            addedCount,
            updatedCount,
            skippedCount: skipped.length
          },
          ipAddress: request.ip
        });
      });

      return reply.send({
        totalRows: preview.totalRows,
        addedCount,
        updatedCount,
        skippedCount: skipped.length,
        failedRows: preview.rows.filter((r) => r.action === 'ERROR')
      });
    }
  );
}
