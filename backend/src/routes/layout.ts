import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getPrisma } from '../db/prisma.js';
import { authenticate, requireRoles } from '../auth/middleware.js';
import { writeAuditLog } from '../lib/audit.js';
import { revalidatePlanById, type RoomSnapshotEntry } from './plans.js';

const assignSchema = z.object({
  roomId: z.string().min(1),
  columnNo: z.coerce.number().int().positive(),
  benchNo: z.coerce.number().int().positive(),
  regNo: z.string().trim().min(1)
});

const removeSchema = z.object({
  allocationId: z.string().min(1)
});

const replaceSchema = z.object({
  allocationId: z.string().min(1),
  newRegNo: z.string().trim().min(1)
});

const blockBenchSchema = z.object({
  roomId: z.string().min(1),
  columnNo: z.coerce.number().int().positive(),
  benchNo: z.coerce.number().int().positive(),
  reason: z.string().trim().max(200).optional()
});

const unblockBenchSchema = z.object({
  roomId: z.string().min(1),
  columnNo: z.coerce.number().int().positive(),
  benchNo: z.coerce.number().int().positive()
});

function getEffectivePerBench(
  room: RoomSnapshotEntry,
  subjectMode: 'SAME_SUBJECT' | 'DIFFERENT_SUBJECTS'
): number {
  if (room.type === 'DRAWING_HALL') return 1;
  return subjectMode === 'SAME_SUBJECT'
    ? Math.min(room.studentsPerBench, 2)
    : Math.min(room.studentsPerBench, 3);
}

export async function layoutRoutes(app: FastifyInstance): Promise<void> {
  // Plan overview: metadata, room list from snapshot with counts, validation report, unseated students
  app.get(
    '/api/plans/:planId/overview',
    { preHandler: [authenticate, requireRoles('ADMIN', 'EXAM_CELL', 'FACULTY')] },
    async (request, reply) => {
      const { planId } = z.object({ planId: z.string().min(1) }).parse(request.params);
      const prisma = getPrisma();

      const plan = await prisma.seatingPlan.findUnique({
        where: { id: planId },
        include: {
          exam: {
            include: {
              academicYear: { select: { id: true, name: true } },
              groups: {
                include: {
                  branch: { select: { code: true } },
                  sections: { select: { sectionId: true } }
                }
              }
            }
          },
          approvedBy: { select: { id: true, name: true, email: true } },
          publishedBy: { select: { id: true, name: true, email: true } },
          allocations: { select: { roomId: true, studentId: true } },
          benchBlocks: { select: { roomId: true } }
        }
      });

      if (!plan) {
        return reply.code(404).send({ error: 'NotFound', message: 'Seating plan not found' });
      }

      const snapshot = (plan.roomSnapshotJson as unknown as RoomSnapshotEntry[]) ?? [];
      const seatedByRoom = new Map<string, number>();
      const seatedStudentIds = new Set<string>();
      for (const a of plan.allocations) {
        seatedByRoom.set(a.roomId, (seatedByRoom.get(a.roomId) ?? 0) + 1);
        seatedStudentIds.add(a.studentId);
      }

      const blockedByRoom = new Map<string, number>();
      for (const b of plan.benchBlocks) {
        blockedByRoom.set(b.roomId, (blockedByRoom.get(b.roomId) ?? 0) + 1);
      }

      // Compute unseated eligible students in 1 query for manual assignment dropdown
      const allSectionIds = Array.from(
        new Set(plan.exam.groups.flatMap((g) => g.sections.map((s) => s.sectionId)))
      );
      const eligibleStudents =
        allSectionIds.length > 0
          ? await prisma.student.findMany({
              where: {
                academicYearId: plan.exam.academicYearId,
                sectionId: { in: allSectionIds },
                isActive: true,
                detentions: { none: { active: true } }
              },
              orderBy: { regNo: 'asc' },
              select: {
                id: true,
                regNo: true,
                name: true,
                yearOfStudy: true,
                branch: { select: { code: true } },
                section: { select: { name: true } }
              }
            })
          : [];

      const unseatedStudents = eligibleStudents.filter((s) => !seatedStudentIds.has(s.id));

      const rooms = snapshot
        .slice()
        .sort((a, b) => a.priorityOrder - b.priorityOrder)
        .map((r) => {
          const effPerBench = getEffectivePerBench(r, plan.exam.subjectMode);
          const blockedCount = blockedByRoom.get(r.roomId) ?? 0;
          const effectiveCapacity = Math.max(0, r.totalBenches - blockedCount) * effPerBench;
          return {
            ...r,
            effectivePerBench: effPerBench,
            effectiveCapacity,
            blockedBenches: blockedCount,
            seatedCount: seatedByRoom.get(r.roomId) ?? 0
          };
        });

      return reply.send({
        plan: {
          id: plan.id,
          examId: plan.examId,
          version: plan.version,
          status: plan.status,
          approvedAt: plan.approvedAt,
          approvedBy: plan.approvedBy,
          publishedAt: plan.publishedAt,
          publishedBy: plan.publishedBy,
          priorityJson: plan.priorityJson,
          validationJson: plan.validationJson,
          patternConfig: plan.patternConfigJson,
          conflictReport: plan.conflictReportJson,
          createdAt: plan.createdAt
        },
        exam: {
          id: plan.exam.id,
          name: plan.exam.name,
          type: plan.exam.type,
          date: plan.exam.date,
          session: plan.exam.session,
          startTime: plan.exam.startTime,
          endTime: plan.exam.endTime,
          subjectMode: plan.exam.subjectMode,
          academicYear: plan.exam.academicYear
        },
        rooms,
        totalAllocated: plan.allocations.length,
        unseatedStudents
      });
    }
  );

  // PERFORMANCE RULE: Returns one room's benches in a SINGLE database query!
  app.get(
    '/api/plans/:planId/rooms/:roomId/layout',
    { preHandler: [authenticate, requireRoles('ADMIN', 'EXAM_CELL', 'FACULTY')] },
    async (request, reply) => {
      const { planId, roomId } = z
        .object({ planId: z.string().min(1), roomId: z.string().min(1) })
        .parse(request.params);
      const prisma = getPrisma();

      const plan = await prisma.seatingPlan.findUnique({
        where: { id: planId },
        include: {
          exam: {
            select: {
              id: true,
              name: true,
              date: true,
              session: true,
              subjectMode: true
            }
          },
          allocations: {
            where: { roomId },
            orderBy: [{ columnNo: 'asc' }, { benchNo: 'asc' }, { seatNo: 'asc' }],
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
              },
              examGroup: { select: { id: true, subjectCode: true, subjectName: true } }
            }
          },
          benchBlocks: {
            where: { roomId },
            select: { id: true, columnNo: true, benchNo: true, reason: true }
          }
        }
      });

      if (!plan) {
        return reply.code(404).send({ error: 'NotFound', message: 'Seating plan not found' });
      }

      const snapshot = (plan.roomSnapshotJson as unknown as RoomSnapshotEntry[]) ?? [];
      const room = snapshot.find((r) => r.roomId === roomId);
      if (!room) {
        return reply.code(404).send({
          error: 'NotFound',
          message: 'Room is not part of this seating plan snapshot'
        });
      }

      const effectivePerBench = getEffectivePerBench(room, plan.exam.subjectMode);

      const allocByBench = new Map<string, typeof plan.allocations>();
      for (const a of plan.allocations) {
        const key = `${a.columnNo}:${a.benchNo}`;
        const list = allocByBench.get(key) ?? [];
        list.push(a);
        allocByBench.set(key, list);
      }

      const blockByBench = new Map<string, { id: string; reason: string | null }>();
      for (const b of plan.benchBlocks) {
        blockByBench.set(`${b.columnNo}:${b.benchNo}`, { id: b.id, reason: b.reason });
      }

      let allocatedBenches = 0;
      let notAllocatedBenches = 0;
      let blockedBenches = 0;
      let totalEffectiveSeats = 0;
      let occupiedSeats = 0;

      const columns = room.benchesPerColumn.map((benchCount, colIdx) => {
        const columnNo = colIdx + 1;
        const benches = Array.from({ length: benchCount }, (_, bIdx) => {
          const benchNo = bIdx + 1;
          const key = `${columnNo}:${benchNo}`;
          const block = blockByBench.get(key);
          const benchAllocs = allocByBench.get(key) ?? [];

          const isAllocated = benchAllocs.length > 0;
          if (block) {
            blockedBenches++;
            notAllocatedBenches++;
          } else {
            totalEffectiveSeats += effectivePerBench;
            occupiedSeats += benchAllocs.length;
            if (isAllocated) allocatedBenches++;
            else notAllocatedBenches++;
          }

          return {
            columnNo,
            benchNo,
            blocked: Boolean(block),
            blockReason: block?.reason ?? null,
            // STRICT TWO-COLOUR RULE: GREEN if allocated, RED if empty OR blocked
            color: isAllocated ? ('GREEN' as const) : ('RED' as const),
            capacity: block ? 0 : effectivePerBench,
            physicalCapacity: room.studentsPerBench,
            freeSeats: block ? 0 : Math.max(0, effectivePerBench - benchAllocs.length),
            students: benchAllocs.map((a) => ({
              allocationId: a.id,
              studentId: a.student.id,
              regNo: a.student.regNo,
              name: a.student.name,
              branchCode: a.student.branch.code,
              sectionName: a.student.section.name,
              yearOfStudy: a.student.yearOfStudy,
              subjectCode: a.examGroup?.subjectCode ?? null,
              subjectName: a.examGroup?.subjectName ?? null,
              seatNo: a.seatNo
            }))
          };
        });

        return { columnNo, benchCount, benches };
      });

      return reply.send({
        planId: plan.id,
        planVersion: plan.version,
        planStatus: plan.status,
        exam: plan.exam,
        validation: plan.validationJson,
        patternConfig: plan.patternConfigJson,
        conflictReport: plan.conflictReportJson,
        room: {
          ...room,
          effectivePerBench
        },
        counters: {
          totalBenches: room.totalBenches,
          allocatedBenches,
          notAllocatedBenches,
          blockedBenches,
          totalEffectiveSeats,
          occupiedSeats,
          emptySeats: Math.max(0, totalEffectiveSeats - occupiedSeats)
        },
        columns
      });
    }
  );

  // Roll number search across the entire plan
  app.get(
    '/api/plans/:planId/search',
    { preHandler: [authenticate, requireRoles('ADMIN', 'EXAM_CELL', 'FACULTY')] },
    async (request, reply) => {
      const { planId } = z.object({ planId: z.string().min(1) }).parse(request.params);
      const { regNo } = z.object({ regNo: z.string().trim().min(1) }).parse(request.query);
      const prisma = getPrisma();

      const match = await prisma.allocation.findFirst({
        where: {
          planId,
          student: { regNo: { equals: regNo, mode: 'insensitive' } }
        },
        include: {
          student: { select: { id: true, regNo: true, name: true } },
          room: { select: { id: true, name: true, building: true, floor: true } }
        }
      });

      if (!match) {
        return reply.code(404).send({
          error: 'NotFound',
          message: `Register number "${regNo}" is not seated in this plan`
        });
      }

      return reply.send({
        allocationId: match.id,
        student: match.student,
        room: match.room,
        columnNo: match.columnNo,
        benchNo: match.benchNo,
        seatNo: match.seatNo
      });
    }
  );

  // MANUAL ACTION 1: Assign student to a bench
  app.post(
    '/api/plans/:planId/actions/assign',
    { preHandler: [authenticate, requireRoles('ADMIN', 'EXAM_CELL')] },
    async (request, reply) => {
      const { planId } = z.object({ planId: z.string().min(1) }).parse(request.params);
      const body = assignSchema.parse(request.body);
      const prisma = getPrisma();

      const result = await prisma.$transaction(async (tx) => {
        const plan = await tx.seatingPlan.findUnique({
          where: { id: planId },
          include: {
            exam: {
              include: {
                groups: { include: { sections: { select: { sectionId: true } } } }
              }
            }
          }
        });
        if (!plan) throw Object.assign(new Error('Seating plan not found'), { statusCode: 404 });
        if (plan.status !== 'DRAFT') {
          throw Object.assign(
            new Error('Only DRAFT plans can be manually edited. Generate a new version to modify a published plan.'),
            { statusCode: 409 }
          );
        }

        const snapshot = (plan.roomSnapshotJson as unknown as RoomSnapshotEntry[]) ?? [];
        const room = snapshot.find((r) => r.roomId === body.roomId);
        if (!room) throw Object.assign(new Error('Room not in plan'), { statusCode: 404 });
        if (
          body.columnNo > room.benchesPerColumn.length ||
          body.benchNo > (room.benchesPerColumn[body.columnNo - 1] ?? 0)
        ) {
          throw Object.assign(new Error('Bench coordinates are out of range for this room'), {
            statusCode: 400
          });
        }

        const block = await tx.benchBlock.findUnique({
          where: {
            planId_roomId_columnNo_benchNo: {
              planId,
              roomId: body.roomId,
              columnNo: body.columnNo,
              benchNo: body.benchNo
            }
          }
        });
        if (block) {
          throw Object.assign(new Error('Cannot assign a student to a blocked bench'), {
            statusCode: 409
          });
        }

        const student = await tx.student.findUnique({
          where: {
            academicYearId_regNo: {
              academicYearId: plan.exam.academicYearId,
              regNo: body.regNo.toUpperCase()
            }
          },
          include: { detentions: { where: { active: true }, select: { id: true } } }
        });
        if (!student) {
          throw Object.assign(new Error(`Student "${body.regNo}" not found in this academic year`), {
            statusCode: 404
          });
        }
        if (!student.isActive || student.detentions.length > 0) {
          throw Object.assign(
            new Error(`Student "${student.regNo}" is detained/ineligible and cannot be seated`),
            { statusCode: 400 }
          );
        }

        const matchingGroup = plan.exam.groups.find((g) =>
          g.sections.some((s) => s.sectionId === student.sectionId)
        );
        if (!matchingGroup) {
          throw Object.assign(
            new Error(`Student "${student.regNo}" does not belong to any group in this exam`),
            { statusCode: 400 }
          );
        }

        const existingAlloc = await tx.allocation.findUnique({
          where: { planId_studentId: { planId, studentId: student.id } }
        });
        if (existingAlloc) {
          throw Object.assign(
            new Error(`Duplicate prevented: "${student.regNo}" is already seated in this plan`),
            { statusCode: 409 }
          );
        }

        const benchAllocs = await tx.allocation.findMany({
          where: {
            planId,
            roomId: body.roomId,
            columnNo: body.columnNo,
            benchNo: body.benchNo
          },
          orderBy: { seatNo: 'asc' }
        });

        const maxSeats = getEffectivePerBench(room, plan.exam.subjectMode);
        if (benchAllocs.length >= maxSeats) {
          throw Object.assign(
            new Error(`Bench capacity reached (${maxSeats} student(s) max for this room/exam)`),
            { statusCode: 409 }
          );
        }

        const usedSeats = new Set(benchAllocs.map((a) => a.seatNo));
        let nextSeatNo = 1;
        while (usedSeats.has(nextSeatNo)) nextSeatNo++;

        const created = await tx.allocation.create({
          data: {
            planId,
            studentId: student.id,
            roomId: body.roomId,
            examGroupId: matchingGroup.id,
            columnNo: body.columnNo,
            benchNo: body.benchNo,
            seatNo: nextSeatNo
          }
        });

        const validation = await revalidatePlanById(tx, planId);

        await writeAuditLog(tx, {
          actorUserId: request.authUser!.sub,
          actorRole: request.authUser!.role,
          action: 'LAYOUT_MANUAL_ASSIGN',
          entityType: 'seating_plan',
          entityId: planId,
          afterSummary: {
            regNo: student.regNo,
            room: room.name,
            columnNo: body.columnNo,
            benchNo: body.benchNo,
            seatNo: nextSeatNo,
            valid: validation.valid
          },
          ipAddress: request.ip
        });

        return { allocation: created, validation };
      });

      return reply.code(201).send(result);
    }
  );

  // MANUAL ACTION 2: Remove student from seat
  app.post(
    '/api/plans/:planId/actions/remove',
    { preHandler: [authenticate, requireRoles('ADMIN', 'EXAM_CELL')] },
    async (request, reply) => {
      const { planId } = z.object({ planId: z.string().min(1) }).parse(request.params);
      const body = removeSchema.parse(request.body);
      const prisma = getPrisma();

      const result = await prisma.$transaction(async (tx) => {
        const plan = await tx.seatingPlan.findUnique({ where: { id: planId } });
        if (!plan) throw Object.assign(new Error('Seating plan not found'), { statusCode: 404 });
        if (plan.status !== 'DRAFT') {
          throw Object.assign(new Error('Only DRAFT plans can be manually edited'), {
            statusCode: 409
          });
        }

        const alloc = await tx.allocation.findFirst({
          where: { id: body.allocationId, planId },
          include: { student: { select: { regNo: true } } }
        });
        if (!alloc) {
          throw Object.assign(new Error('Allocation not found in this plan'), { statusCode: 404 });
        }

        await tx.allocation.delete({ where: { id: alloc.id } });
        const validation = await revalidatePlanById(tx, planId);

        await writeAuditLog(tx, {
          actorUserId: request.authUser!.sub,
          actorRole: request.authUser!.role,
          action: 'LAYOUT_MANUAL_REMOVE',
          entityType: 'seating_plan',
          entityId: planId,
          beforeSummary: {
            regNo: alloc.student.regNo,
            roomId: alloc.roomId,
            columnNo: alloc.columnNo,
            benchNo: alloc.benchNo,
            seatNo: alloc.seatNo
          },
          afterSummary: { valid: validation.valid },
          ipAddress: request.ip
        });

        return { removedAllocationId: alloc.id, validation };
      });

      return reply.send(result);
    }
  );

  // MANUAL ACTION 3: Replace student in a seat
  app.post(
    '/api/plans/:planId/actions/replace',
    { preHandler: [authenticate, requireRoles('ADMIN', 'EXAM_CELL')] },
    async (request, reply) => {
      const { planId } = z.object({ planId: z.string().min(1) }).parse(request.params);
      const body = replaceSchema.parse(request.body);
      const prisma = getPrisma();

      const result = await prisma.$transaction(async (tx) => {
        const plan = await tx.seatingPlan.findUnique({
          where: { id: planId },
          include: {
            exam: {
              include: {
                groups: { include: { sections: { select: { sectionId: true } } } }
              }
            }
          }
        });
        if (!plan) throw Object.assign(new Error('Seating plan not found'), { statusCode: 404 });
        if (plan.status !== 'DRAFT') {
          throw Object.assign(new Error('Only DRAFT plans can be manually edited'), {
            statusCode: 409
          });
        }

        const currentAlloc = await tx.allocation.findFirst({
          where: { id: body.allocationId, planId },
          include: { student: { select: { regNo: true } } }
        });
        if (!currentAlloc) {
          throw Object.assign(new Error('Allocation not found'), { statusCode: 404 });
        }

        const newStudent = await tx.student.findUnique({
          where: {
            academicYearId_regNo: {
              academicYearId: plan.exam.academicYearId,
              regNo: body.newRegNo.toUpperCase()
            }
          },
          include: { detentions: { where: { active: true }, select: { id: true } } }
        });
        if (!newStudent) {
          throw Object.assign(new Error(`Student "${body.newRegNo}" not found`), {
            statusCode: 404
          });
        }
        if (!newStudent.isActive || newStudent.detentions.length > 0) {
          throw Object.assign(
            new Error(`Student "${newStudent.regNo}" is detained/ineligible`),
            { statusCode: 400 }
          );
        }

        const matchingGroup = plan.exam.groups.find((g) =>
          g.sections.some((s) => s.sectionId === newStudent.sectionId)
        );
        if (!matchingGroup) {
          throw Object.assign(
            new Error(`Student "${newStudent.regNo}" is not in any group of this exam`),
            { statusCode: 400 }
          );
        }

        const dup = await tx.allocation.findUnique({
          where: { planId_studentId: { planId, studentId: newStudent.id } }
        });
        if (dup) {
          throw Object.assign(
            new Error(`Duplicate prevented: "${newStudent.regNo}" is already seated in this plan`),
            { statusCode: 409 }
          );
        }

        const updated = await tx.allocation.update({
          where: { id: currentAlloc.id },
          data: {
            studentId: newStudent.id,
            examGroupId: matchingGroup.id
          }
        });

        const validation = await revalidatePlanById(tx, planId);

        await writeAuditLog(tx, {
          actorUserId: request.authUser!.sub,
          actorRole: request.authUser!.role,
          action: 'LAYOUT_MANUAL_REPLACE',
          entityType: 'seating_plan',
          entityId: planId,
          beforeSummary: { regNo: currentAlloc.student.regNo },
          afterSummary: { regNo: newStudent.regNo, valid: validation.valid },
          ipAddress: request.ip
        });

        return { allocation: updated, validation };
      });

      return reply.send(result);
    }
  );

  // MANUAL ACTION 4: Block bench
  app.post(
    '/api/plans/:planId/actions/block',
    { preHandler: [authenticate, requireRoles('ADMIN', 'EXAM_CELL')] },
    async (request, reply) => {
      const { planId } = z.object({ planId: z.string().min(1) }).parse(request.params);
      const body = blockBenchSchema.parse(request.body);
      const prisma = getPrisma();

      const result = await prisma.$transaction(async (tx) => {
        const plan = await tx.seatingPlan.findUnique({ where: { id: planId } });
        if (!plan) throw Object.assign(new Error('Seating plan not found'), { statusCode: 404 });
        if (plan.status !== 'DRAFT') {
          throw Object.assign(new Error('Only DRAFT plans can be manually edited'), {
            statusCode: 409
          });
        }

        const occupants = await tx.allocation.count({
          where: {
            planId,
            roomId: body.roomId,
            columnNo: body.columnNo,
            benchNo: body.benchNo
          }
        });
        if (occupants > 0) {
          throw Object.assign(
            new Error('Remove all students from this bench before blocking it'),
            { statusCode: 409 }
          );
        }

        const block = await tx.benchBlock.upsert({
          where: {
            planId_roomId_columnNo_benchNo: {
              planId,
              roomId: body.roomId,
              columnNo: body.columnNo,
              benchNo: body.benchNo
            }
          },
          update: { reason: body.reason ?? 'Blocked by Exam Cell' },
          create: {
            planId,
            roomId: body.roomId,
            columnNo: body.columnNo,
            benchNo: body.benchNo,
            reason: body.reason ?? 'Blocked by Exam Cell',
            createdById: request.authUser!.sub
          }
        });

        const validation = await revalidatePlanById(tx, planId);

        await writeAuditLog(tx, {
          actorUserId: request.authUser!.sub,
          actorRole: request.authUser!.role,
          action: 'LAYOUT_BENCH_BLOCK',
          entityType: 'seating_plan',
          entityId: planId,
          afterSummary: {
            roomId: body.roomId,
            columnNo: body.columnNo,
            benchNo: body.benchNo,
            reason: block.reason
          },
          ipAddress: request.ip
        });

        return { block, validation };
      });

      return reply.code(201).send(result);
    }
  );

  // MANUAL ACTION 5: Unblock bench
  app.post(
    '/api/plans/:planId/actions/unblock',
    { preHandler: [authenticate, requireRoles('ADMIN', 'EXAM_CELL')] },
    async (request, reply) => {
      const { planId } = z.object({ planId: z.string().min(1) }).parse(request.params);
      const body = unblockBenchSchema.parse(request.body);
      const prisma = getPrisma();

      const result = await prisma.$transaction(async (tx) => {
        const plan = await tx.seatingPlan.findUnique({ where: { id: planId } });
        if (!plan) throw Object.assign(new Error('Seating plan not found'), { statusCode: 404 });
        if (plan.status !== 'DRAFT') {
          throw Object.assign(new Error('Only DRAFT plans can be manually edited'), {
            statusCode: 409
          });
        }

        await tx.benchBlock.deleteMany({
          where: {
            planId,
            roomId: body.roomId,
            columnNo: body.columnNo,
            benchNo: body.benchNo
          }
        });

        const validation = await revalidatePlanById(tx, planId);

        await writeAuditLog(tx, {
          actorUserId: request.authUser!.sub,
          actorRole: request.authUser!.role,
          action: 'LAYOUT_BENCH_UNBLOCK',
          entityType: 'seating_plan',
          entityId: planId,
          afterSummary: {
            roomId: body.roomId,
            columnNo: body.columnNo,
            benchNo: body.benchNo
          },
          ipAddress: request.ip
        });

        return { unblocked: true, validation };
      });

      return reply.send(result);
    }
  );
}
