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
import { calculateClassroomCapacity } from '../../domain/capacity.js';
import { detectPostPublishClassroomImpact } from '../../services/postPublishDetector.js';

const classroomQuerySchema = paginationQuerySchema.extend({
  building: z.string().trim().optional(),
  type: z.enum(['NORMAL', 'DRAWING_HALL', 'SEMINAR_HALL']).optional(),
  isAvailable: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true'))
});

const createClassroomSchema = z.object({
  name: z.string().trim().min(2, 'Classroom name is required').max(40),
  building: z.string().trim().min(2, 'Building is required').max(80),
  floor: z.coerce.number().int().min(-2).max(30),
  type: z.enum(['NORMAL', 'DRAWING_HALL', 'SEMINAR_HALL']),
  benchesPerColumn: z
    .array(z.coerce.number().int().positive('Each column must have at least 1 bench').max(100))
    .min(1, 'At least 1 column is required')
    .max(40),
  studentsPerBench: z.coerce.number().int().min(1).max(6),
  isAvailable: z.boolean().optional().default(true),
  notes: z.string().trim().max(300).optional().nullable()
});

const updateClassroomSchema = z.object({
  name: z.string().trim().min(2).max(40).optional(),
  building: z.string().trim().min(2).max(80).optional(),
  floor: z.coerce.number().int().min(-2).max(30).optional(),
  type: z.enum(['NORMAL', 'DRAWING_HALL', 'SEMINAR_HALL']).optional(),
  benchesPerColumn: z
    .array(z.coerce.number().int().positive().max(100))
    .min(1)
    .max(40)
    .optional(),
  studentsPerBench: z.coerce.number().int().min(1).max(6).optional(),
  isAvailable: z.boolean().optional(),
  notes: z.string().trim().max(300).optional().nullable()
});

export async function classroomRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    '/api/admin/classrooms',
    { preHandler: [authenticate, requireRoles('ADMIN', 'EXAM_CELL', 'FACULTY')] },
    async (request, reply) => {
      const { page, pageSize, search, building, type, isAvailable } =
        classroomQuerySchema.parse(request.query);
      const prisma = getPrisma();

      const where = {
        ...(building ? { building: { equals: building, mode: 'insensitive' as const } } : {}),
        ...(type ? { type } : {}),
        ...(isAvailable !== undefined ? { isAvailable } : {}),
        ...(search
          ? {
              OR: [
                { name: { contains: search, mode: 'insensitive' as const } },
                { building: { contains: search, mode: 'insensitive' as const } }
              ]
            }
          : {})
      };

      const { skip, take } = getPaginationSkipTake(page, pageSize);
      const [items, total] = await Promise.all([
        prisma.classroom.findMany({
          where,
          orderBy: [{ building: 'asc' }, { floor: 'asc' }, { name: 'asc' }],
          skip,
          take
        }),
        prisma.classroom.count({ where })
      ]);

      return reply.send(buildPaginatedResult(items, total, page, pageSize));
    }
  );

  app.post(
    '/api/admin/classrooms',
    { preHandler: [authenticate, requireRoles('ADMIN')] },
    async (request, reply) => {
      const body = createClassroomSchema.parse(request.body);
      const effectiveStudentsPerBench =
        body.type === 'DRAWING_HALL' ? 1 : body.studentsPerBench;

      const calc = calculateClassroomCapacity({
        type: body.type,
        benchesPerColumn: body.benchesPerColumn,
        studentsPerBench: effectiveStudentsPerBench
      });

      const prisma = getPrisma();
      const created = await prisma.$transaction(async (tx) => {
        const room = await tx.classroom.create({
          data: {
            name: body.name,
            building: body.building,
            floor: body.floor,
            type: body.type,
            numColumns: calc.numColumns,
            benchesPerColumn: body.benchesPerColumn,
            studentsPerBench: calc.studentsPerBench,
            totalBenches: calc.totalBenches,
            capacity: calc.physicalCapacity,
            isAvailable: body.isAvailable,
            notes: body.notes ?? null
          }
        });

        await writeAuditLog(tx, {
          actorUserId: request.authUser!.sub,
          actorRole: request.authUser!.role,
          action: 'CLASSROOM_CREATE',
          entityType: 'classroom',
          entityId: room.id,
          afterSummary: {
            name: room.name,
            type: room.type,
            benchesPerColumn: room.benchesPerColumn,
            totalBenches: room.totalBenches,
            capacity: room.capacity
          },
          ipAddress: request.ip
        });

        return room;
      });

      return reply.code(201).send(created);
    }
  );

  app.patch(
    '/api/admin/classrooms/:id',
    { preHandler: [authenticate, requireRoles('ADMIN')] },
    async (request, reply) => {
      const { id } = z.object({ id: z.string().min(1) }).parse(request.params);
      const body = updateClassroomSchema.parse(request.body);
      const prisma = getPrisma();

      const existing = await prisma.classroom.findUnique({ where: { id } });
      if (!existing) {
        return reply.code(404).send({ error: 'NotFound', message: 'Classroom not found' });
      }

      const nextType = body.type ?? existing.type;
      const nextBenches = body.benchesPerColumn ?? existing.benchesPerColumn;
      const nextSpb =
        nextType === 'DRAWING_HALL'
          ? 1
          : (body.studentsPerBench ?? existing.studentsPerBench);

      const calc = calculateClassroomCapacity({
        type: nextType,
        benchesPerColumn: nextBenches,
        studentsPerBench: nextSpb
      });

      const updated = await prisma.$transaction(async (tx) => {
        const room = await tx.classroom.update({
          where: { id },
          data: {
            name: body.name,
            building: body.building,
            floor: body.floor,
            type: nextType,
            numColumns: calc.numColumns,
            benchesPerColumn: nextBenches,
            studentsPerBench: calc.studentsPerBench,
            totalBenches: calc.totalBenches,
            capacity: calc.physicalCapacity,
            isAvailable: body.isAvailable,
            notes: body.notes === undefined ? undefined : body.notes
          }
        });

        await writeAuditLog(tx, {
          actorUserId: request.authUser!.sub,
          actorRole: request.authUser!.role,
          action: 'CLASSROOM_UPDATE',
          entityType: 'classroom',
          entityId: room.id,
          beforeSummary: {
            name: existing.name,
            benchesPerColumn: existing.benchesPerColumn,
            capacity: existing.capacity,
            isAvailable: existing.isAvailable
          },
          afterSummary: {
            name: room.name,
            benchesPerColumn: room.benchesPerColumn,
            capacity: room.capacity,
            isAvailable: room.isAvailable
          },
          ipAddress: request.ip
        });

        return room;
      });

      await detectPostPublishClassroomImpact({
        roomId: updated.id,
        summary: `Classroom ${updated.name} configuration or availability changed (capacity: ${existing.capacity} -> ${updated.capacity}, available: ${updated.isAvailable}).`
      });

      return reply.send(updated);
    }
  );

  app.delete(
    '/api/admin/classrooms/:id',
    { preHandler: [authenticate, requireRoles('ADMIN')] },
    async (request, reply) => {
      const { id } = z.object({ id: z.string().min(1) }).parse(request.params);
      const prisma = getPrisma();

      const existing = await prisma.classroom.findUnique({ where: { id } });
      if (!existing) {
        return reply.code(404).send({ error: 'NotFound', message: 'Classroom not found' });
      }

      await prisma.$transaction(async (tx) => {
        await tx.allocation.deleteMany({ where: { roomId: id } });
        await tx.examRoom.deleteMany({ where: { roomId: id } });
        await tx.classroom.delete({ where: { id } });
        await writeAuditLog(tx, {
          actorUserId: request.authUser!.sub,
          actorRole: request.authUser!.role,
          action: 'CLASSROOM_DELETE',
          entityType: 'classroom',
          entityId: id,
          beforeSummary: { name: existing.name, capacity: existing.capacity },
          ipAddress: request.ip
        });
      });

      return reply.code(204).send();
    }
  );
}
