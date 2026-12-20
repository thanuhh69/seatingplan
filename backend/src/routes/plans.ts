import type { FastifyInstance } from 'fastify';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { getPrisma } from '../db/prisma.js';
import { authenticate, requireRoles } from '../auth/middleware.js';
import { writeAuditLog } from '../lib/audit.js';
import {
  DEFAULT_PRIORITY_CONFIG,
  priorityConfigSchema,
  type PriorityConfig
} from '../domain/examRules.js';
import {
  generateSeatingInMemory,
  type EngineGroup,
  type EngineRoom
} from '../domain/seatingEngine.js';
import {
  checkSeatingConflicts,
  generateWithSeatingPattern,
  getPatternDefinition,
  type ConflictCheckerReport,
  type SeatingPatternId
} from '../domain/seatingPatterns.js';
import {
  validateSeatingPlan,
  type RoomConflictInfo,
  type SeatingValidationReport,
  type ValidatorRoom
} from '../domain/seatingValidator.js';

import {
  calculateRequiredInvigilators,
  computeActualRoomDensities,
  getInvigilatorSlotRole,
  type InvigilatorRoleType
} from '../config/invigilatorConfig.js';

export interface RoomInvigilatorSnapshot {
  facultyId: string;
  name: string;
  email: string | null;
  phone: string | null;
  slotNo: number;
  role: InvigilatorRoleType;
}

export interface RoomSnapshotEntry {
  roomId: string;
  name: string;
  building: string;
  floor: number;
  type: 'NORMAL' | 'DRAWING_HALL' | 'SEMINAR_HALL';
  numColumns: number;
  benchesPerColumn: number[];
  studentsPerBench: number;
  totalBenches: number;
  capacity: number;
  priorityOrder: number;
  invigilatorId: string | null;
  invigilatorName: string | null;
  invigilatorEmail: string | null;
  invigilators?: RoomInvigilatorSnapshot[];
  seatedCount?: number;
  actualMaxPerBench?: number;
  requiredInvigilators?: number;
}

const generatePlanBodySchema = z.object({
  priority: priorityConfigSchema.optional(),
  patternId: z
    .enum([
      'CHECKERBOARD',
      'ALTERNATE_BENCH',
      'DIAGONAL',
      'REVERSE_DIAGONAL',
      'RANDOMIZED_CONSTRAINED',
      'MIXED_YEAR_DIAGONAL'
    ])
    .optional(),
  seed: z.string().trim().max(80).optional(),
  alternateColumnBlocks: z.boolean().optional().default(false),
  regNoGapEnabled: z.boolean().optional().default(false),
  regNoGapThreshold: z.coerce.number().int().min(1).max(200).optional().default(10),
  regNoMinSeatDistance: z.coerce.number().int().min(1).max(20).optional().default(3),
  blockedBenches: z
    .array(
      z.object({
        roomId: z.string().min(1),
        columnNo: z.coerce.number().int().positive(),
        benchNo: z.coerce.number().int().positive(),
        reason: z.string().trim().max(200).optional()
      })
    )
    .optional()
    .default([])
});

/**
 * Loads plan data in minimal batched queries and runs the full 6-rule validator.
 * Used after generation, manual edits, and prior to approval/publishing.
 */
export async function revalidatePlanById(
  tx: Prisma.TransactionClient,
  planId: string
): Promise<SeatingValidationReport> {
  const plan = await tx.seatingPlan.findUniqueOrThrow({
    where: { id: planId },
    include: {
      exam: {
        include: {
          groups: {
            include: {
              sections: { select: { sectionId: true } }
            }
          }
        }
      },
      allocations: {
        select: {
          studentId: true,
          roomId: true,
          examGroupId: true,
          columnNo: true,
          benchNo: true,
          seatNo: true,
          examGroup: { select: { subjectCode: true } }
        }
      },
      benchBlocks: {
        select: { roomId: true, columnNo: true, benchNo: true }
      }
    }
  });

  const roomSnapshot = (plan.roomSnapshotJson as unknown as RoomSnapshotEntry[]) ?? [];
  const roomIds = roomSnapshot.map((r) => r.roomId);
  const allSectionIds = Array.from(
    new Set(plan.exam.groups.flatMap((g) => g.sections.map((s) => s.sectionId)))
  );

  const [students, sameSlotBookings] = await Promise.all([
    allSectionIds.length > 0
      ? tx.student.findMany({
          where: {
            academicYearId: plan.exam.academicYearId,
            sectionId: { in: allSectionIds }
          },
          select: {
            id: true,
            isActive: true,
            detentions: { where: { active: true }, select: { id: true } }
          }
        })
      : Promise.resolve([]),
    roomIds.length > 0
      ? tx.examRoom.findMany({
          where: {
            roomId: { in: roomIds },
            examId: { not: plan.examId },
            exam: { date: plan.exam.date, session: plan.exam.session }
          },
          select: {
            roomId: true,
            room: { select: { name: true } },
            exam: { select: { name: true } }
          }
        })
      : Promise.resolve([])
  ]);

  const eligibleStudentIds: string[] = [];
  const detainedStudentIds: string[] = [];
  for (const st of students) {
    if (!st.isActive || st.detentions.length > 0) {
      detainedStudentIds.push(st.id);
    } else {
      eligibleStudentIds.push(st.id);
    }
  }

  const validatorRooms: ValidatorRoom[] = roomSnapshot.map((r) => ({
    roomId: r.roomId,
    name: r.name,
    type: r.type,
    benchesPerColumn: r.benchesPerColumn,
    studentsPerBench: r.studentsPerBench,
    capacity: r.capacity
  }));

  const roomConflicts: RoomConflictInfo[] = sameSlotBookings.map((b) => ({
    roomId: b.roomId,
    roomName: b.room.name,
    conflictingExamName: b.exam.name
  }));

  const report = validateSeatingPlan({
    subjectMode: plan.exam.subjectMode,
    eligibleStudentIds,
    detainedStudentIds,
    rooms: validatorRooms,
    blockedBenches: plan.benchBlocks,
    roomConflicts,
    allocations: plan.allocations.map((a) => ({
      studentId: a.studentId,
      examGroupId: a.examGroupId,
      subjectCode: a.examGroup?.subjectCode,
      roomId: a.roomId,
      columnNo: a.columnNo,
      benchNo: a.benchNo,
      seatNo: a.seatNo
    }))
  });

  await tx.seatingPlan.update({
    where: { id: planId },
    data: { validationJson: report as unknown as Prisma.InputJsonValue }
  });

  return report;
}

export async function planGenerationRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    '/api/exams/:examId/plans/generate',
    { preHandler: [authenticate, requireRoles('ADMIN', 'EXAM_CELL')] },
    async (request, reply) => {
      const { examId } = z.object({ examId: z.string().min(1) }).parse(request.params);
      const body = generatePlanBodySchema.parse(request.body ?? {});
      const prisma = getPrisma();

      // 1. Load ALL required inputs ONCE (zero N+1 queries)
      const exam = await prisma.exam.findUnique({
        where: { id: examId },
        include: {
          groups: {
            include: {
              branch: { select: { code: true } },
              sections: { select: { sectionId: true } }
            },
            orderBy: [{ branch: { code: 'asc' } }, { yearOfStudy: 'asc' }, { subjectCode: 'asc' }]
          },
          rooms: {
            include: {
              room: true,
              invigilator: { select: { id: true, name: true, email: true, phone: true } },
              invigilators: {
                orderBy: { slotNo: 'asc' },
                include: {
                  faculty: { select: { id: true, name: true, email: true, phone: true } }
                }
              }
            },
            orderBy: { priorityOrder: 'asc' }
          }
        }
      });

      if (!exam) {
        return reply.code(404).send({ error: 'NotFound', message: 'Exam not found' });
      }
      if (exam.rooms.length === 0) {
        return reply.code(400).send({
          error: 'NoRoomsSelected',
          message: 'Select and save classrooms before generating a seating plan'
        });
      }

      const allSectionIds = Array.from(
        new Set(exam.groups.flatMap((g) => g.sections.map((s) => s.sectionId)))
      );
      const selectedRoomIds = exam.rooms.map((er) => er.roomId);

      const [students, sameSlotConflicts, latestPlan] = await Promise.all([
        allSectionIds.length > 0
          ? prisma.student.findMany({
              where: {
                academicYearId: exam.academicYearId,
                sectionId: { in: allSectionIds }
              },
              orderBy: { regNo: 'asc' },
              select: {
                id: true,
                regNo: true,
                sectionId: true,
                isActive: true,
                detentions: { where: { active: true }, select: { id: true } }
              }
            })
          : Promise.resolve([]),
        prisma.examRoom.findMany({
          where: {
            roomId: { in: selectedRoomIds },
            examId: { not: exam.id },
            exam: { date: exam.date, session: exam.session }
          },
          select: {
            roomId: true,
            room: { select: { name: true } },
            exam: { select: { name: true } }
          }
        }),
        prisma.seatingPlan.findFirst({
          where: { examId: exam.id },
          orderBy: { version: 'desc' },
          select: { version: true, priorityJson: true }
        })
      ]);

      // Map sections -> groupId
      const sectionToGroup = new Map<string, { groupId: string; subjectCode: string }>();
      for (const g of exam.groups) {
        for (const s of g.sections) {
          sectionToGroup.set(s.sectionId, { groupId: g.id, subjectCode: g.subjectCode });
        }
      }

      const eligibleByGroup = new Map<
        string,
        Array<{ studentId: string; regNo: string; examGroupId: string; subjectCode: string }>
      >();
      const eligibleStudentIds: string[] = [];
      const detainedStudentIds: string[] = [];

      for (const st of students) {
        const grp = sectionToGroup.get(st.sectionId);
        if (!grp) continue;
        if (!st.isActive || st.detentions.length > 0) {
          detainedStudentIds.push(st.id);
        } else {
          eligibleStudentIds.push(st.id);
          const list = eligibleByGroup.get(grp.groupId) ?? [];
          list.push({
            studentId: st.id,
            regNo: st.regNo,
            examGroupId: grp.groupId,
            subjectCode: grp.subjectCode
          });
          eligibleByGroup.set(grp.groupId, list);
        }
      }

      if (eligibleStudentIds.length === 0) {
        return reply.code(400).send({
          error: 'NoEligibleStudents',
          message: 'There are no eligible students to seat for this exam'
        });
      }

      const engineGroups = exam.groups.map((g) => ({
        groupId: g.id,
        subjectCode: g.subjectCode,
        yearOfStudy: g.yearOfStudy,
        students: eligibleByGroup.get(g.id) ?? []
      }));

      const engineRooms: EngineRoom[] = exam.rooms.map((er) => ({
        roomId: er.room.id,
        name: er.room.name,
        building: er.room.building,
        floor: er.room.floor,
        type: er.room.type,
        benchesPerColumn: er.room.benchesPerColumn,
        studentsPerBench: er.room.studentsPerBench,
        priorityOrder: er.priorityOrder
      }));

      const priority: PriorityConfig =
        body.priority ??
        (latestPlan?.priorityJson as PriorityConfig | undefined) ??
        DEFAULT_PRIORITY_CONFIG;

      // 2. Pure in-memory generation (selected anti-copy pattern OR default engine) + mandatory 6-rule validation
      let engineResult: {
        allocations: ReturnType<typeof generateSeatingInMemory>['allocations'];
        unseatedStudents: ReturnType<typeof generateSeatingInMemory>['unseatedStudents'];
      };
      let conflictReport: ConflictCheckerReport;
      let patternConfigPayload: Record<string, unknown> | null = null;

      if (body.patternId) {
        const patternOut = generateWithSeatingPattern({
          subjectMode: exam.subjectMode,
          groups: engineGroups,
          rooms: engineRooms,
          priority,
          blockedBenches: body.blockedBenches,
          options: {
            patternId: body.patternId as SeatingPatternId,
            seed: body.seed,
            alternateColumnBlocks: body.alternateColumnBlocks,
            regNoGapEnabled: body.regNoGapEnabled,
            regNoGapThreshold: body.regNoGapThreshold,
            regNoMinSeatDistance: body.regNoMinSeatDistance
          }
        });
        engineResult = {
          allocations: patternOut.allocations,
          unseatedStudents: patternOut.unseatedStudents
        };
        conflictReport = patternOut.conflictReport;
        const requestedDef = getPatternDefinition(patternOut.patternId);
        const effectiveDef = getPatternDefinition(patternOut.effectivePatternId);
        patternConfigPayload = {
          patternId: patternOut.patternId,
          patternName: requestedDef.name,
          effectivePatternId: patternOut.effectivePatternId,
          effectivePatternName: effectiveDef.name,
          seed: patternOut.seedUsed || null,
          alternateColumnBlocks: body.alternateColumnBlocks,
          regNoGapEnabled: body.regNoGapEnabled,
          regNoGapThreshold: body.regNoGapThreshold,
          regNoMinSeatDistance: body.regNoMinSeatDistance,
          generatedAt: new Date().toISOString()
        };
      } else {
        engineResult = generateSeatingInMemory({
          subjectMode: exam.subjectMode,
          groups: engineGroups as EngineGroup[],
          rooms: engineRooms,
          priority,
          blockedBenches: body.blockedBenches
        });
        conflictReport = checkSeatingConflicts(engineResult.allocations, engineRooms, {
          unseatedCount: engineResult.unseatedStudents.length,
          regNoGapEnabled: body.regNoGapEnabled,
          regNoGapThreshold: body.regNoGapThreshold,
          regNoMinSeatDistance: body.regNoMinSeatDistance
        });
      }

      const validation = validateSeatingPlan({
        subjectMode: exam.subjectMode,
        eligibleStudentIds,
        detainedStudentIds,
        rooms: engineRooms.map((r) => ({
          roomId: r.roomId,
          name: r.name,
          type: r.type,
          benchesPerColumn: r.benchesPerColumn,
          studentsPerBench: r.studentsPerBench,
          capacity:
            r.benchesPerColumn.reduce((a, b) => a + b, 0) * r.studentsPerBench
        })),
        blockedBenches: body.blockedBenches,
        roomConflicts: sameSlotConflicts.map((c) => ({
          roomId: c.roomId,
          roomName: c.room.name,
          conflictingExamName: c.exam.name
        })),
        allocations: engineResult.allocations
      });

      const actualDensities = computeActualRoomDensities(engineResult.allocations);

      const roomSnapshot: RoomSnapshotEntry[] = exam.rooms.map((er) => {
        const density = actualDensities.get(er.room.id) ?? { seatedCount: 0, maxPerBench: 0 };
        const effectivePerBench =
          er.room.type === 'DRAWING_HALL'
            ? 1
            : exam.subjectMode === 'SAME_SUBJECT'
            ? Math.min(er.room.studentsPerBench, 2)
            : Math.min(er.room.studentsPerBench, 3);

        const req = calculateRequiredInvigilators({
          roomType: er.room.type,
          actualMaxPerBench: density.maxPerBench,
          seatedCount: density.seatedCount,
          effectivePerBench
        });

        const invList: RoomInvigilatorSnapshot[] =
          er.invigilators.length > 0
            ? er.invigilators.map((inv) => ({
                facultyId: inv.faculty.id,
                name: inv.faculty.name,
                email: inv.faculty.email,
                phone: inv.faculty.phone,
                slotNo: inv.slotNo,
                role: inv.role
              }))
            : er.invigilator
            ? [
                {
                  facultyId: er.invigilator.id,
                  name: er.invigilator.name,
                  email: er.invigilator.email,
                  phone: er.invigilator.phone,
                  slotNo: 1,
                  role: getInvigilatorSlotRole(1)
                }
              ]
            : [];

        const primary = invList[0] ?? null;

        return {
          roomId: er.room.id,
          name: er.room.name,
          building: er.room.building,
          floor: er.room.floor,
          type: er.room.type,
          numColumns: er.room.numColumns,
          benchesPerColumn: er.room.benchesPerColumn,
          studentsPerBench: er.room.studentsPerBench,
          totalBenches: er.room.totalBenches,
          capacity: er.room.capacity,
          priorityOrder: er.priorityOrder,
          invigilatorId: primary?.facultyId ?? null,
          invigilatorName: primary?.name ?? null,
          invigilatorEmail: primary?.email ?? null,
          invigilators: invList,
          seatedCount: density.seatedCount,
          actualMaxPerBench: density.maxPerBench,
          requiredInvigilators: req.required
        };
      });

      // 3. Single transactional bulk write — never modifies previous versions!
      const nextVersion = (latestPlan?.version ?? 0) + 1;
      const createdPlan = await prisma.$transaction(async (tx) => {
        const plan = await tx.seatingPlan.create({
          data: {
            examId: exam.id,
            version: nextVersion,
            status: 'DRAFT',
            priorityJson: priority as unknown as Prisma.InputJsonValue,
            roomSnapshotJson: roomSnapshot as unknown as Prisma.InputJsonValue,
            validationJson: validation as unknown as Prisma.InputJsonValue,
            patternConfigJson: patternConfigPayload
              ? (patternConfigPayload as unknown as Prisma.InputJsonValue)
              : Prisma.JsonNull,
            conflictReportJson: conflictReport as unknown as Prisma.InputJsonValue,
            createdById: request.authUser!.sub
          }
        });

        if (engineResult.allocations.length > 0) {
          await tx.allocation.createMany({
            data: engineResult.allocations.map((a) => ({
              planId: plan.id,
              studentId: a.studentId,
              roomId: a.roomId,
              examGroupId: a.examGroupId,
              columnNo: a.columnNo,
              benchNo: a.benchNo,
              seatNo: a.seatNo
            }))
          });
        }

        if (body.blockedBenches.length > 0) {
          await tx.benchBlock.createMany({
            data: body.blockedBenches.map((b) => ({
              planId: plan.id,
              roomId: b.roomId,
              columnNo: b.columnNo,
              benchNo: b.benchNo,
              reason: b.reason ?? null,
              createdById: request.authUser!.sub
            }))
          });
        }

        await writeAuditLog(tx, {
          actorUserId: request.authUser!.sub,
          actorRole: request.authUser!.role,
          action: 'SEATING_PLAN_GENERATE',
          entityType: 'seating_plan',
          entityId: plan.id,
          afterSummary: {
            examId: exam.id,
            version: plan.version,
            allocatedCount: engineResult.allocations.length,
            unseatedCount: engineResult.unseatedStudents.length,
            valid: validation.valid
          },
          ipAddress: request.ip
        });

        return plan;
      });

      return reply.code(201).send({
        plan: createdPlan,
        allocatedCount: engineResult.allocations.length,
        unseatedCount: engineResult.unseatedStudents.length,
        validation,
        patternConfig: patternConfigPayload,
        conflictReport
      });
    }
  );
}
