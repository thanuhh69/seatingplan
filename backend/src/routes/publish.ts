import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getPrisma } from '../db/prisma.js';
import { authenticate, requireRoles } from '../auth/middleware.js';
import {
  buildPaginatedResult,
  getPaginationSkipTake,
  paginationQuerySchema
} from '../lib/pagination.js';
import { writeAuditLog } from '../lib/audit.js';
import { revalidatePlanById } from './plans.js';
import {
  calculateRequiredInvigilators,
  computeActualRoomDensities
} from '../config/invigilatorConfig.js';

export type PostPublishHook = (params: {
  examId: string;
  planId: string;
  version: number;
  replacesVersion: number | null;
}) => Promise<void>;

const postPublishHooks: PostPublishHook[] = [];

export function registerPostPublishHook(hook: PostPublishHook): void {
  if (!postPublishHooks.includes(hook)) {
    postPublishHooks.push(hook);
  }
}

const confirmSchema = z.object({
  confirmed: z.literal(true, {
    errorMap: () => ({ message: 'Explicit confirmation (confirmed: true) is required' })
  })
});

const auditQuerySchema = paginationQuerySchema.extend({
  action: z.string().trim().optional(),
  entityType: z.string().trim().optional()
});

export async function publishRoutes(app: FastifyInstance): Promise<void> {
  // Approve a DRAFT seating plan after re-running all 6 mandatory validations
  app.post(
    '/api/plans/:planId/approve',
    { preHandler: [authenticate, requireRoles('ADMIN', 'EXAM_CELL')] },
    async (request, reply) => {
      const { planId } = z.object({ planId: z.string().min(1) }).parse(request.params);
      confirmSchema.parse(request.body);
      const prisma = getPrisma();

      const result = await prisma.$transaction(async (tx) => {
        const plan = await tx.seatingPlan.findUnique({ where: { id: planId } });
        if (!plan) {
          throw Object.assign(new Error('Seating plan not found'), { statusCode: 404 });
        }
        if (plan.status !== 'DRAFT') {
          throw Object.assign(
            new Error(`Only DRAFT plans can be approved (current status: ${plan.status})`),
            { statusCode: 409 }
          );
        }

        const validation = await revalidatePlanById(tx, planId);
        if (!validation.valid) {
          const failedMsgs = validation.checks
            .filter((c) => !c.passed)
            .map((c) => `[Rule ${c.id}] ${c.message}`)
            .join('; ');
          throw Object.assign(
            new Error(`Approval blocked by mandatory validation: ${failedMsgs}`),
            { statusCode: 400 }
          );
        }

        const updated = await tx.seatingPlan.update({
          where: { id: planId },
          data: {
            status: 'APPROVED',
            approvedById: request.authUser!.sub,
            approvedAt: new Date()
          },
          include: {
            approvedBy: { select: { id: true, name: true, email: true } }
          }
        });

        await writeAuditLog(tx, {
          actorUserId: request.authUser!.sub,
          actorRole: request.authUser!.role,
          action: 'SEATING_PLAN_APPROVE',
          entityType: 'seating_plan',
          entityId: planId,
          beforeSummary: { status: 'DRAFT', version: plan.version },
          afterSummary: { status: 'APPROVED', version: plan.version },
          ipAddress: request.ip
        });

        return { plan: updated, validation };
      });

      return reply.send(result);
    }
  );

  // Publish an APPROVED seating plan (supersedes any previous PUBLISHED version cleanly)
  app.post(
    '/api/plans/:planId/publish',
    { preHandler: [authenticate, requireRoles('ADMIN', 'EXAM_CELL')] },
    async (request, reply) => {
      const { planId } = z.object({ planId: z.string().min(1) }).parse(request.params);
      confirmSchema.parse(request.body);
      const prisma = getPrisma();

      const result = await prisma.$transaction(async (tx) => {
        const plan = await tx.seatingPlan.findUnique({ where: { id: planId } });
        if (!plan) {
          throw Object.assign(new Error('Seating plan not found'), { statusCode: 404 });
        }
        if (plan.status !== 'APPROVED') {
          throw Object.assign(
            new Error(
              `Plan must be APPROVED before publishing (current status: ${plan.status})`
            ),
            { statusCode: 409 }
          );
        }

        const validation = await revalidatePlanById(tx, planId);
        if (!validation.valid) {
          const failedMsgs = validation.checks
            .filter((c) => !c.passed)
            .map((c) => `[Rule ${c.id}] ${c.message}`)
            .join('; ');
          throw Object.assign(
            new Error(`Publishing blocked by mandatory validation: ${failedMsgs}`),
            { statusCode: 400 }
          );
        }

        // Enforce one invigilator = one room per exam date + session AND minimum required invigilators on publish
        const [examWithRooms, planAllocations] = await Promise.all([
          tx.exam.findUnique({
            where: { id: plan.examId },
            include: {
              rooms: {
                include: {
                  room: {
                    select: {
                      id: true,
                      name: true,
                      type: true,
                      studentsPerBench: true
                    }
                  },
                  invigilator: { select: { id: true, name: true } },
                  invigilators: {
                    orderBy: { slotNo: 'asc' },
                    include: { faculty: { select: { id: true, name: true } } }
                  }
                }
              }
            }
          }),
          tx.allocation.findMany({
            where: { planId },
            select: { roomId: true, columnNo: true, benchNo: true }
          })
        ]);

        if (examWithRooms) {
          const actualDensities = computeActualRoomDensities(planAllocations);
          const seenInv = new Map<string, string>();
          const assignedInvIds: string[] = [];
          const shortRooms: string[] = [];

          for (const er of examWithRooms.rooms) {
            const roomInvList =
              er.invigilators.length > 0
                ? er.invigilators.map((i) => ({ id: i.faculty.id, name: i.faculty.name }))
                : er.invigilator
                ? [{ id: er.invigilator.id, name: er.invigilator.name }]
                : [];

            // Check duplicate faculty within same room or across rooms
            const seenInRoom = new Set<string>();
            for (const inv of roomInvList) {
              if (seenInRoom.has(inv.id)) {
                throw Object.assign(
                  new Error(
                    `Publishing blocked: Invigilator conflict — ${inv.name} is assigned twice in room ${er.room.name}`
                  ),
                  { statusCode: 409 }
                );
              }
              seenInRoom.add(inv.id);

              const prevRoom = seenInv.get(inv.id);
              if (prevRoom) {
                throw Object.assign(
                  new Error(
                    `Publishing blocked: Invigilator conflict — ${inv.name} is assigned to both ${prevRoom} and ${er.room.name}`
                  ),
                  { statusCode: 409 }
                );
              }
              seenInv.set(inv.id, er.room.name);
              assignedInvIds.push(inv.id);
            }

            // Check minimum required invigilators based on ACTUAL max seated per bench in the plan
            const density = actualDensities.get(er.room.id) ?? { seatedCount: 0, maxPerBench: 0 };
            const effectivePerBench =
              er.room.type === 'DRAWING_HALL'
                ? 1
                : examWithRooms.subjectMode === 'SAME_SUBJECT'
                ? Math.min(er.room.studentsPerBench, 2)
                : Math.min(er.room.studentsPerBench, 3);

            const req = calculateRequiredInvigilators({
              roomType: er.room.type,
              actualMaxPerBench: density.maxPerBench,
              seatedCount: density.seatedCount,
              effectivePerBench
            });

            if (roomInvList.length < req.required) {
              shortRooms.push(
                `${er.room.name} (${roomInvList.length}/${req.required} assigned — ${req.reason})`
              );
            }
          }

          if (shortRooms.length > 0) {
            throw Object.assign(
              new Error(
                `Publishing blocked: insufficient invigilators assigned for room(s): ${shortRooms.join('; ')}`
              ),
              { statusCode: 409 }
            );
          }

          if (assignedInvIds.length > 0) {
            const [crossJoinClashes, crossLegacyClashes] = await Promise.all([
              tx.examRoomInvigilator.findMany({
                where: {
                  facultyId: { in: assignedInvIds },
                  examId: { not: examWithRooms.id },
                  exam: { date: examWithRooms.date, session: examWithRooms.session }
                },
                include: {
                  faculty: { select: { name: true } },
                  examRoom: { include: { room: { select: { name: true } } } },
                  exam: { select: { name: true } }
                }
              }),
              tx.examRoom.findMany({
                where: {
                  invigilatorId: { in: assignedInvIds },
                  examId: { not: examWithRooms.id },
                  exam: { date: examWithRooms.date, session: examWithRooms.session }
                },
                include: {
                  invigilator: { select: { name: true } },
                  room: { select: { name: true } },
                  exam: { select: { name: true } }
                }
              })
            ]);
            const clashMsgs: string[] = [];
            for (const c of crossJoinClashes) {
              clashMsgs.push(
                `${c.faculty.name} is booked in "${c.exam.name}" (${c.examRoom.room.name})`
              );
            }
            for (const c of crossLegacyClashes) {
              const msg = `${c.invigilator?.name ?? c.invigilatorId} is booked in "${c.exam.name}" (${c.room.name})`;
              if (!clashMsgs.includes(msg)) clashMsgs.push(msg);
            }
            if (clashMsgs.length > 0) {
              throw Object.assign(
                new Error(`Publishing blocked: Invigilator conflict — ${clashMsgs.join('; ')}`),
                { statusCode: 409 }
              );
            }
          }
        }

        // Supersede any existing PUBLISHED version for this exam without deleting it
        const previousPublished = await tx.seatingPlan.findFirst({
          where: { examId: plan.examId, status: 'PUBLISHED', id: { not: planId } },
          orderBy: { version: 'desc' },
          select: { id: true, version: true }
        });

        if (previousPublished) {
          await tx.seatingPlan.updateMany({
            where: { examId: plan.examId, status: 'PUBLISHED', id: { not: planId } },
            data: { status: 'SUPERSEDED' }
          });
        }

        const updated = await tx.seatingPlan.update({
          where: { id: planId },
          data: {
            status: 'PUBLISHED',
            publishedById: request.authUser!.sub,
            publishedAt: new Date()
          },
          include: {
            approvedBy: { select: { id: true, name: true, email: true } },
            publishedBy: { select: { id: true, name: true, email: true } }
          }
        });

        await writeAuditLog(tx, {
          actorUserId: request.authUser!.sub,
          actorRole: request.authUser!.role,
          action: 'SEATING_PLAN_PUBLISH',
          entityType: 'seating_plan',
          entityId: planId,
          beforeSummary: {
            status: 'APPROVED',
            previousPublishedVersion: previousPublished?.version ?? null
          },
          afterSummary: {
            status: 'PUBLISHED',
            version: updated.version,
            replacesVersion: previousPublished?.version ?? null
          },
          ipAddress: request.ip
        });

        return {
          plan: updated,
          validation,
          replacesVersion: previousPublished?.version ?? null
        };
      });

      // Run post-publish hooks (Email + WhatsApp notifications).
      // In production/dev, run asynchronously so Publish responds immediately without hanging.
      // In Vitest (NODE_ENV === 'test'), await synchronously so tests can assert logs deterministically.
      const runHooks = async () => {
        for (const hook of postPublishHooks) {
          try {
            await hook({
              examId: result.plan.examId,
              planId: result.plan.id,
              version: result.plan.version,
              replacesVersion: result.replacesVersion
            });
          } catch (err) {
            app.log.error(err, 'Post-publish hook failed');
          }
        }
      };

      if (process.env.NODE_ENV === 'test' || process.env.VITEST) {
        await runHooks();
      } else {
        setImmediate(() => {
          void runHooks();
        });
      }

      return reply.send({ ...result, notificationsQueued: true });
    }
  );

  // Audit log list (paginated)
  app.get(
    '/api/audit-logs',
    { preHandler: [authenticate, requireRoles('ADMIN', 'EXAM_CELL')] },
    async (request, reply) => {
      const { page, pageSize, search, action, entityType } =
        auditQuerySchema.parse(request.query);
      const prisma = getPrisma();

      const where = {
        ...(action ? { action: { contains: action, mode: 'insensitive' as const } } : {}),
        ...(entityType ? { entityType } : {}),
        ...(search
          ? {
              OR: [
                { action: { contains: search, mode: 'insensitive' as const } },
                { entityType: { contains: search, mode: 'insensitive' as const } },
                { actorUser: { email: { contains: search, mode: 'insensitive' as const } } },
                { actorUser: { name: { contains: search, mode: 'insensitive' as const } } }
              ]
            }
          : {})
      };

      const { skip, take } = getPaginationSkipTake(page, pageSize);
      const [items, total] = await Promise.all([
        prisma.auditLog.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip,
          take,
          include: {
            actorUser: { select: { id: true, name: true, email: true, role: true } }
          }
        }),
        prisma.auditLog.count({ where })
      ]);

      return reply.send(buildPaginatedResult(items, total, page, pageSize));
    }
  );
}
