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
import { calculateEffectiveRoomCapacity } from '../domain/capacity.js';
import {
  DEFAULT_PRIORITY_CONFIG,
  detectSubjectMode,
  priorityConfigSchema,
  sortRoomsByPriority,
  type PriorityConfig
} from '../domain/examRules.js';
import {
  calculateRequiredInvigilators,
  computeActualRoomDensities,
  getInvigilatorSlotRole,
  INVIGILATORS_BY_BENCH_DENSITY,
  MAX_INVIGILATORS_PER_ROOM
} from '../config/invigilatorConfig.js';
import { compareAllPatterns } from '../domain/seatingPatterns.js';
import type { RoomSnapshotEntry } from './plans.js';

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format');

const timeStr = z
  .string()
  .trim()
  .regex(/^\d{2}:\d{2}(:\d{2})?$/, 'Time must be in HH:MM 24-hour format')
  .transform((v) => v.slice(0, 5));

const examGroupInputSchema = z
  .object({
    branchId: z.string().min(1, 'Branch is required'),
    yearOfStudy: z.coerce.number().int().min(1).max(6),
    allSections: z.boolean().optional().default(false),
    sectionIds: z.array(z.string().min(1)).optional().default([]),
    subjectCode: z.string().trim().min(2, 'Subject code is required (at least 2 characters)').max(32),
    subjectName: z.string().trim().min(2, 'Subject name is required (at least 2 characters)').max(120)
  })
  .superRefine((val, ctx) => {
    if (!val.allSections && val.sectionIds.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['sectionIds'],
        message: 'Select at least one section or enable All Sections'
      });
    }
  });

const createExamSchema = z.object({
  academicYearId: z.string().min(1, 'Academic year is required'),
  name: z.string().trim().min(3, 'Exam name is required').max(150),
  type: z.enum(['MID1', 'MID2', 'SEMESTER', 'SUPPLEMENTARY', 'OTHER']),
  date: isoDate,
  session: z.enum(['FN', 'AN']),
  startTime: timeStr,
  endTime: timeStr,
  groups: z.array(examGroupInputSchema).min(1, 'Add at least one exam group')
});

const roomInvigilatorInputSchema = z.object({
  facultyId: z.string().min(1),
  slotNo: z.coerce.number().int().min(1).optional(),
  role: z.enum(['CHIEF_INVIGILATOR', 'INVIGILATOR']).optional()
});

const updateExamRoomsSchema = z.object({
  rooms: z.array(
    z.object({
      roomId: z.string().min(1),
      invigilatorId: z.string().min(1).optional().nullable(),
      invigilators: z.array(roomInvigilatorInputSchema).optional()
    })
  ),
  priority: priorityConfigSchema.default(DEFAULT_PRIORITY_CONFIG)
});

const examListQuerySchema = paginationQuerySchema.extend({
  academicYearId: z.string().optional(),
  type: z.enum(['MID1', 'MID2', 'SEMESTER', 'SUPPLEMENTARY', 'OTHER']).optional(),
  session: z.enum(['FN', 'AN']).optional()
});

export async function computeExamDetailPayload(examId: string) {
  const prisma = getPrisma();

  const exam = await prisma.exam.findUnique({
    where: { id: examId },
    include: {
      academicYear: { select: { id: true, name: true } },
      groups: {
        include: {
          branch: { select: { id: true, code: true, name: true } },
          sections: {
            include: { section: { select: { id: true, name: true, yearOfStudy: true } } }
          }
        },
        orderBy: [{ branch: { code: 'asc' } }, { yearOfStudy: 'asc' }, { subjectCode: 'asc' }]
      },
      rooms: {
        include: {
          room: true,
          invigilator: {
            select: { id: true, name: true, email: true, phone: true, department: true, role: true }
          },
          invigilators: {
            orderBy: { slotNo: 'asc' },
            include: {
              faculty: {
                select: {
                  id: true,
                  name: true,
                  email: true,
                  phone: true,
                  department: true,
                  role: true
                }
              }
            }
          }
        },
        orderBy: { priorityOrder: 'asc' }
      },
      plans: {
        orderBy: { version: 'desc' },
        select: {
          id: true,
          version: true,
          status: true,
          approvedAt: true,
          publishedAt: true,
          priorityJson: true,
          validationJson: true,
          createdAt: true,
          approvedBy: { select: { id: true, name: true, email: true } },
          publishedBy: { select: { id: true, name: true, email: true } },
          _count: { select: { allocations: true, benchBlocks: true } }
        }
      }
    }
  });

  if (!exam) return null;

  // Collect all section IDs across all groups for a single batched student query (zero N+1)
  const allSectionIds = Array.from(
    new Set(exam.groups.flatMap((g) => g.sections.map((gs) => gs.sectionId)))
  );

  const latestPlanId = exam.plans[0]?.id ?? null;

  const [students, allClassrooms, sameSlotBookings, sameSlotInvigilators, latestAllocations] =
    await Promise.all([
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
              name: true,
              branchId: true,
              sectionId: true,
              yearOfStudy: true,
              isActive: true,
              detentions: {
                where: { active: true },
                select: { id: true, reason: true }
              }
            }
          })
        : Promise.resolve([]),
      prisma.classroom.findMany({
        orderBy: [{ floor: 'asc' }, { building: 'asc' }, { name: 'asc' }]
      }),
      prisma.examRoom.findMany({
        where: {
          examId: { not: exam.id },
          exam: {
            date: exam.date,
            session: exam.session
          }
        },
        select: {
          roomId: true,
          invigilatorId: true,
          room: { select: { name: true } },
          exam: { select: { id: true, name: true, type: true } }
        }
      }),
      prisma.examRoomInvigilator.findMany({
        where: {
          examId: { not: exam.id },
          exam: {
            date: exam.date,
            session: exam.session
          }
        },
        select: {
          facultyId: true,
          exam: { select: { id: true, name: true } },
          examRoom: { select: { room: { select: { name: true } } } }
        }
      }),
      latestPlanId
        ? prisma.allocation.findMany({
            where: { planId: latestPlanId },
            select: { roomId: true, columnNo: true, benchNo: true }
          })
        : Promise.resolve([])
    ]);

  const actualDensities = latestPlanId ? computeActualRoomDensities(latestAllocations) : null;

  // Map student -> group breakdown & deduplicated totals
  const studentsBySection = new Map<string, typeof students>();
  for (const st of students) {
    const arr = studentsBySection.get(st.sectionId) ?? [];
    arr.push(st);
    studentsBySection.set(st.sectionId, arr);
  }

  const seenStudentIds = new Set<string>();
  const allEligibleRegNos: string[] = [];
  const allDetainedRegNos: string[] = [];

  const groupSummaries = exam.groups.map((g) => {
    const groupEligible: string[] = [];
    const groupDetained: string[] = [];
    const groupSeen = new Set<string>();

    for (const gs of g.sections) {
      const list = studentsBySection.get(gs.sectionId) ?? [];
      for (const st of list) {
        if (groupSeen.has(st.id)) continue;
        groupSeen.add(st.id);

        const ineligible = !st.isActive || st.detentions.length > 0;
        if (ineligible) {
          groupDetained.push(st.regNo);
        } else {
          groupEligible.push(st.regNo);
        }

        if (!seenStudentIds.has(st.id)) {
          seenStudentIds.add(st.id);
          if (ineligible) {
            allDetainedRegNos.push(st.regNo);
          } else {
            allEligibleRegNos.push(st.regNo);
          }
        }
      }
    }

    groupEligible.sort();
    groupDetained.sort();

    return {
      id: g.id,
      branchId: g.branchId,
      branchCode: g.branch.code,
      branchName: g.branch.name,
      yearOfStudy: g.yearOfStudy,
      sections: g.sections.map((gs) => gs.section),
      subjectCode: g.subjectCode,
      subjectName: g.subjectName,
      totalCount: groupEligible.length + groupDetained.length,
      detainedCount: groupDetained.length,
      eligibleCount: groupEligible.length,
      eligibleRegNos: groupEligible,
      detainedRegNos: groupDetained
    };
  });

  allEligibleRegNos.sort();
  allDetainedRegNos.sort();

  // Conflict lookup per classroom & per invigilator across same date + session
  const bookingConflictsByRoom = new Map<string, Array<{ examId: string; examName: string }>>();
  const busyInvigilators: Record<
    string,
    { examId: string; examName: string; roomName: string }
  > = {};
  for (const b of sameSlotBookings) {
    const arr = bookingConflictsByRoom.get(b.roomId) ?? [];
    arr.push({ examId: b.exam.id, examName: b.exam.name });
    bookingConflictsByRoom.set(b.roomId, arr);

    if (b.invigilatorId && !busyInvigilators[b.invigilatorId]) {
      busyInvigilators[b.invigilatorId] = {
        examId: b.exam.id,
        examName: b.exam.name,
        roomName: b.room.name
      };
    }
  }
  for (const inv of sameSlotInvigilators) {
    if (!busyInvigilators[inv.facultyId]) {
      busyInvigilators[inv.facultyId] = {
        examId: inv.exam.id,
        examName: inv.exam.name,
        roomName: inv.examRoom.room.name
      };
    }
  }

  const selectedRoomMap = new Map(exam.rooms.map((er) => [er.roomId, er]));
  const intraExamInvigilatorRooms = new Map<string, string[]>();
  for (const er of exam.rooms) {
    const invIds =
      er.invigilators.length > 0
        ? er.invigilators.map((i) => i.facultyId)
        : er.invigilatorId
        ? [er.invigilatorId]
        : [];
    for (const invId of invIds) {
      const list = intraExamInvigilatorRooms.get(invId) ?? [];
      list.push(er.room.name);
      intraExamInvigilatorRooms.set(invId, list);
    }
  }

  const roomCatalog = allClassrooms.map((room) => {
    const eff = calculateEffectiveRoomCapacity({
      type: room.type,
      benchesPerColumn: room.benchesPerColumn,
      studentsPerBench: room.studentsPerBench,
      subjectMode: exam.subjectMode
    });

    const conflicts: string[] = [];
    const warnings: string[] = [];

    if (!room.isAvailable) {
      conflicts.push('Classroom is currently marked unavailable');
    }
    const bookings = bookingConflictsByRoom.get(room.id) ?? [];
    for (const bk of bookings) {
      conflicts.push(`Booked by "${bk.examName}" in the same date & session`);
    }
    if (room.type === 'DRAWING_HALL') {
      warnings.push('Drawing Hall: strictly 1 student per bench');
    }
    if (room.notes) {
      warnings.push(room.notes);
    }

    const selectedEntry = selectedRoomMap.get(room.id);
    const densityInfo =
      actualDensities && selectedEntry
        ? actualDensities.get(room.id) ?? { seatedCount: 0, maxPerBench: 0 }
        : null;

    const reqInv = calculateRequiredInvigilators({
      roomType: room.type,
      actualMaxPerBench: densityInfo ? densityInfo.maxPerBench : null,
      seatedCount: densityInfo ? densityInfo.seatedCount : null,
      effectivePerBench: eff.effectivePerBench
    });

    const roomInvigilators = selectedEntry
      ? selectedEntry.invigilators.length > 0
        ? selectedEntry.invigilators.map((i) => ({
            facultyId: i.facultyId,
            slotNo: i.slotNo,
            role: i.role,
            faculty: i.faculty
          }))
        : selectedEntry.invigilator
        ? [
            {
              facultyId: selectedEntry.invigilator.id,
              slotNo: 1,
              role: 'CHIEF_INVIGILATOR' as const,
              faculty: selectedEntry.invigilator
            }
          ]
        : []
      : [];

    for (const inv of roomInvigilators) {
      const assignedRooms = intraExamInvigilatorRooms.get(inv.facultyId) ?? [];
      if (assignedRooms.length > 1) {
        const others = assignedRooms.filter((n) => n !== room.name).join(', ');
        conflicts.push(
          `Invigilator conflict: ${inv.faculty.name} is also assigned to ${others || room.name}`
        );
      }
      const externalClash = busyInvigilators[inv.facultyId];
      if (externalClash) {
        conflicts.push(
          `Invigilator conflict: ${inv.faculty.name} is booked in "${externalClash.examName}" (${externalClash.roomName})`
        );
      }
    }

    return {
      ...room,
      physicalCapacity: eff.physicalCapacity,
      effectivePerBench: eff.effectivePerBench,
      effectiveCapacity: eff.effectiveCapacity,
      actualMaxPerBench: densityInfo ? densityInfo.maxPerBench : null,
      seatedCount: densityInfo ? densityInfo.seatedCount : null,
      requiredInvigilators: reqInv.required,
      requiredReason: reqInv.reason,
      maxInvigilators: reqInv.maxAllowed,
      conflicts,
      warnings,
      hasBlockingConflict: conflicts.length > 0,
      selected: Boolean(selectedEntry),
      priorityOrder: selectedEntry?.priorityOrder ?? null,
      invigilatorId: roomInvigilators[0]?.facultyId ?? null,
      invigilator: roomInvigilators[0]?.faculty ?? null,
      invigilators: roomInvigilators
    };
  });

  const selectedRoomsOrdered = roomCatalog
    .filter((r) => r.selected)
    .sort((a, b) => (a.priorityOrder ?? 9999) - (b.priorityOrder ?? 9999));

  const selectedPhysicalCapacity = selectedRoomsOrdered.reduce(
    (sum, r) => sum + r.physicalCapacity,
    0
  );
  const selectedEffectiveCapacity = selectedRoomsOrdered.reduce(
    (sum, r) => sum + r.effectiveCapacity,
    0
  );
  const eligibleCount = allEligibleRegNos.length;
  const shortage = Math.max(0, eligibleCount - selectedEffectiveCapacity);
  const selectedConflicts = selectedRoomsOrdered.flatMap((r) =>
    r.conflicts.map((c) => `${r.name}: ${c}`)
  );

  const canGenerate =
    eligibleCount > 0 &&
    selectedRoomsOrdered.length > 0 &&
    shortage === 0 &&
    selectedConflicts.length === 0;

  return {
    exam: {
      id: exam.id,
      academicYearId: exam.academicYearId,
      academicYear: exam.academicYear,
      name: exam.name,
      type: exam.type,
      date: exam.date,
      session: exam.session,
      startTime: exam.startTime,
      endTime: exam.endTime,
      subjectMode: exam.subjectMode,
      createdAt: exam.createdAt
    },
    groups: groupSummaries,
    eligibility: {
      totalCount: eligibleCount + allDetainedRegNos.length,
      detainedCount: allDetainedRegNos.length,
      eligibleCount,
      detainedRegNos: allDetainedRegNos,
      eligibleRegNos: allEligibleRegNos
    },
    rooms: roomCatalog,
    selectedRooms: selectedRoomsOrdered,
    busyInvigilators,
    invigilatorPolicy: {
      thresholds: INVIGILATORS_BY_BENCH_DENSITY,
      maxPerRoom: MAX_INVIGILATORS_PER_ROOM
    },
    capacitySummary: {
      eligibleCount,
      selectedRoomCount: selectedRoomsOrdered.length,
      selectedPhysicalCapacity,
      selectedEffectiveCapacity,
      shortage,
      selectedConflicts,
      canGenerate
    },
    plans: exam.plans
  };
}

export async function examRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    '/api/exams',
    { preHandler: [authenticate, requireRoles('ADMIN', 'EXAM_CELL', 'FACULTY')] },
    async (request, reply) => {
      const { page, pageSize, search, academicYearId, type, session } =
        examListQuerySchema.parse(request.query);
      const prisma = getPrisma();

      const where = {
        ...(academicYearId ? { academicYearId } : {}),
        ...(type ? { type } : {}),
        ...(session ? { session } : {}),
        ...(search
          ? { name: { contains: search, mode: 'insensitive' as const } }
          : {})
      };

      const { skip, take } = getPaginationSkipTake(page, pageSize);
      const [items, total] = await Promise.all([
        prisma.exam.findMany({
          where,
          orderBy: [{ date: 'desc' }, { session: 'asc' }, { createdAt: 'desc' }],
          skip,
          take,
          include: {
            academicYear: { select: { id: true, name: true } },
            groups: {
              include: {
                branch: { select: { code: true } },
                sections: { include: { section: { select: { name: true } } } }
              }
            },
            _count: { select: { rooms: true, plans: true } },
            plans: {
              orderBy: { version: 'desc' },
              take: 1,
              select: { id: true, version: true, status: true, publishedAt: true }
            }
          }
        }),
        prisma.exam.count({ where })
      ]);

      return reply.send(buildPaginatedResult(items, total, page, pageSize));
    }
  );

  app.post(
    '/api/exams',
    { preHandler: [authenticate, requireRoles('ADMIN', 'EXAM_CELL')] },
    async (request, reply) => {
      const body = createExamSchema.parse(request.body);
      const prisma = getPrisma();

      if (body.endTime <= body.startTime) {
        return reply.code(400).send({
          error: 'ValidationError',
          message: 'End time must be after start time'
        });
      }

      // Resolve `allSections: true` groups to every section of that branch, yearOfStudy, and academicYear
      const resolvedGroups = await Promise.all(
        body.groups.map(async (g) => {
          if (g.allSections) {
            const matching = await prisma.section.findMany({
              where: {
                branchId: g.branchId,
                yearOfStudy: g.yearOfStudy,
                branch: { academicYearId: body.academicYearId }
              },
              select: { id: true },
              orderBy: { name: 'asc' }
            });
            return { ...g, sectionIds: matching.map((s) => s.id) };
          }
          return { ...g, sectionIds: Array.from(new Set(g.sectionIds)) };
        })
      );

      for (const g of resolvedGroups) {
        if (g.sectionIds.length === 0) {
          return reply.code(400).send({
            error: 'ValidationError',
            message: 'No sections exist for one of the selected branch and year combinations'
          });
        }
      }

      // Check for duplicate section across groups in the same exam
      const seenSections = new Set<string>();
      for (const g of resolvedGroups) {
        for (const sid of g.sectionIds) {
          if (seenSections.has(sid)) {
            return reply.code(400).send({
              error: 'ValidationError',
              message: 'A section cannot be assigned to multiple groups in the same exam'
            });
          }
          seenSections.add(sid);
        }
      }

      // Verify all sections belong to their declared branch, yearOfStudy, and academicYear in 1 query
      const allSecIds = Array.from(seenSections);
      const dbSections = await prisma.section.findMany({
        where: { id: { in: allSecIds } },
        include: { branch: { select: { id: true, academicYearId: true } } }
      });
      const secById = new Map(dbSections.map((s) => [s.id, s]));

      for (const g of resolvedGroups) {
        for (const sid of g.sectionIds) {
          const sec = secById.get(sid);
          if (
            !sec ||
            sec.branchId !== g.branchId ||
            sec.yearOfStudy !== g.yearOfStudy ||
            sec.branch.academicYearId !== body.academicYearId
          ) {
            return reply.code(400).send({
              error: 'ValidationError',
              message: 'One or more sections do not match the declared branch, year of study, or academic year'
            });
          }
        }
      }

      const subjectMode = detectSubjectMode(resolvedGroups);

      const created = await prisma.$transaction(async (tx) => {
        const exam = await tx.exam.create({
          data: {
            academicYearId: body.academicYearId,
            name: body.name,
            type: body.type,
            date: new Date(`${body.date}T00:00:00.000Z`),
            session: body.session,
            startTime: body.startTime,
            endTime: body.endTime,
            subjectMode,
            createdById: request.authUser!.sub,
            groups: {
              create: resolvedGroups.map((g) => ({
                branchId: g.branchId,
                yearOfStudy: g.yearOfStudy,
                subjectCode: g.subjectCode.toUpperCase(),
                subjectName: g.subjectName,
                sections: {
                  create: g.sectionIds.map((sectionId) => ({ sectionId }))
                }
              }))
            }
          }
        });

        await writeAuditLog(tx, {
          actorUserId: request.authUser!.sub,
          actorRole: request.authUser!.role,
          action: 'EXAM_CREATE',
          entityType: 'exam',
          entityId: exam.id,
          afterSummary: {
            name: exam.name,
            date: body.date,
            session: exam.session,
            subjectMode,
            groupCount: body.groups.length
          },
          ipAddress: request.ip
        });

        return exam;
      });

      const detail = await computeExamDetailPayload(created.id);
      return reply.code(201).send(detail);
    }
  );

  app.get(
    '/api/exams/:id',
    { preHandler: [authenticate, requireRoles('ADMIN', 'EXAM_CELL', 'FACULTY')] },
    async (request, reply) => {
      const { id } = z.object({ id: z.string().min(1) }).parse(request.params);
      const detail = await computeExamDetailPayload(id);
      if (!detail) {
        return reply.code(404).send({ error: 'NotFound', message: 'Exam not found' });
      }
      return reply.send(detail);
    }
  );

  app.put(
    '/api/exams/:id/rooms',
    { preHandler: [authenticate, requireRoles('ADMIN', 'EXAM_CELL')] },
    async (request, reply) => {
      const { id } = z.object({ id: z.string().min(1) }).parse(request.params);
      const body = updateExamRoomsSchema.parse(request.body);
      const prisma = getPrisma();

      const exam = await prisma.exam.findUnique({ where: { id } });
      if (!exam) {
        return reply.code(404).send({ error: 'NotFound', message: 'Exam not found' });
      }

      const uniqueRoomIds = Array.from(new Set(body.rooms.map((r) => r.roomId)));

      // Normalize per-room invigilator lists (supports both new `invigilators[]` and legacy `invigilatorId`)
      const invigilatorsByRoom = new Map<
        string,
        Array<{ facultyId: string; slotNo: number; role: 'CHIEF_INVIGILATOR' | 'INVIGILATOR' }>
      >();
      const withinRoomDuplicates: Array<{ roomId: string; facultyId: string }> = [];

      for (const r of body.rooms) {
        const rawList =
          r.invigilators !== undefined
            ? r.invigilators
            : r.invigilatorId && r.invigilatorId.trim()
            ? [{ facultyId: r.invigilatorId.trim(), slotNo: 1, role: 'CHIEF_INVIGILATOR' as const }]
            : [];

        if (rawList.length > MAX_INVIGILATORS_PER_ROOM) {
          return reply.code(422).send({
            error: 'InvigilatorLimitExceeded',
            message: `Maximum ${MAX_INVIGILATORS_PER_ROOM} invigilators allowed per room`
          });
        }

        const seenInRoom = new Set<string>();
        const normalized: Array<{
          facultyId: string;
          slotNo: number;
          role: 'CHIEF_INVIGILATOR' | 'INVIGILATOR';
        }> = [];
        rawList.forEach((item, idx) => {
          const fid = item.facultyId.trim();
          if (!fid) return;
          if (seenInRoom.has(fid)) {
            withinRoomDuplicates.push({ roomId: r.roomId, facultyId: fid });
            return;
          }
          seenInRoom.add(fid);
          const slotNo = idx + 1;
          normalized.push({
            facultyId: fid,
            slotNo,
            role: item.role ?? getInvigilatorSlotRole(slotNo)
          });
        });

        invigilatorsByRoom.set(r.roomId, normalized);
      }

      // 1. Enforce one invigilator = one room across all slots within the same exam
      const roomsByInvigilator = new Map<string, string[]>();
      for (const [roomId, list] of invigilatorsByRoom.entries()) {
        for (const item of list) {
          const rList = roomsByInvigilator.get(item.facultyId) ?? [];
          rList.push(roomId);
          roomsByInvigilator.set(item.facultyId, rList);
        }
      }
      const duplicateInvIds = Array.from(roomsByInvigilator.entries()).filter(
        ([, rIds]) => rIds.length > 1
      );

      const assignedInvigilatorIds = Array.from(roomsByInvigilator.keys());
      const allConflictFacultyIds = Array.from(
        new Set([
          ...duplicateInvIds.map(([id]) => id),
          ...withinRoomDuplicates.map((d) => d.facultyId)
        ])
      );

      // Load chosen classrooms, same-slot room conflicts, and same-slot invigilator conflicts (join table + legacy)
      const [
        classrooms,
        conflictingBookings,
        conflictingInvigilators,
        conflictingLegacyInvigilators,
        conflictFacultyRows
      ] = await Promise.all([
        uniqueRoomIds.length > 0
          ? prisma.classroom.findMany({ where: { id: { in: uniqueRoomIds } } })
          : Promise.resolve([]),
        uniqueRoomIds.length > 0
          ? prisma.examRoom.findMany({
              where: {
                roomId: { in: uniqueRoomIds },
                examId: { not: exam.id },
                exam: { date: exam.date, session: exam.session }
              },
              include: {
                room: { select: { name: true } },
                exam: { select: { name: true } }
              }
            })
          : Promise.resolve([]),
        assignedInvigilatorIds.length > 0
          ? prisma.examRoomInvigilator.findMany({
              where: {
                facultyId: { in: assignedInvigilatorIds },
                examId: { not: exam.id },
                exam: { date: exam.date, session: exam.session }
              },
              include: {
                faculty: { select: { id: true, name: true } },
                examRoom: { include: { room: { select: { name: true } } } },
                exam: { select: { name: true } }
              }
            })
          : Promise.resolve([]),
        assignedInvigilatorIds.length > 0
          ? prisma.examRoom.findMany({
              where: {
                invigilatorId: { in: assignedInvigilatorIds },
                examId: { not: exam.id },
                exam: { date: exam.date, session: exam.session }
              },
              include: {
                invigilator: { select: { id: true, name: true } },
                room: { select: { name: true } },
                exam: { select: { name: true } }
              }
            })
          : Promise.resolve([]),
        allConflictFacultyIds.length > 0
          ? prisma.faculty.findMany({
              where: { id: { in: allConflictFacultyIds } },
              select: { id: true, name: true }
            })
          : Promise.resolve([])
      ]);

      const roomNameById = new Map(classrooms.map((c) => [c.id, c.name]));
      const facultyNameById = new Map(conflictFacultyRows.map((f) => [f.id, f.name]));

      if (withinRoomDuplicates.length > 0) {
        const details = withinRoomDuplicates
          .map(
            (d) =>
              `${facultyNameById.get(d.facultyId) ?? d.facultyId} assigned to multiple slots in room ${roomNameById.get(d.roomId) ?? d.roomId}`
          )
          .join('; ');
        return reply.code(409).send({
          error: 'InvigilatorConflict',
          message: `The same faculty member cannot occupy two invigilator slots in the same room: ${details}`
        });
      }

      if (duplicateInvIds.length > 0) {
        const details = duplicateInvIds
          .map(([invId, rIds]) => {
            const fname = facultyNameById.get(invId) ?? invId;
            const rNames = rIds.map((rid) => roomNameById.get(rid) ?? rid).join(', ');
            return `${fname} assigned to multiple rooms (${rNames})`;
          })
          .join('; ');
        return reply.code(409).send({
          error: 'InvigilatorConflict',
          message: `One invigilator can only supervise one room per exam session: ${details}`
        });
      }

      const crossMessages: string[] = [];
      const seenCrossKey = new Set<string>();
      for (const c of conflictingInvigilators) {
        const k = `${c.facultyId}:${c.exam.name}:${c.examRoom.room.name}`;
        if (seenCrossKey.has(k)) continue;
        seenCrossKey.add(k);
        crossMessages.push(
          `${c.faculty.name} is already assigned to room ${c.examRoom.room.name} in "${c.exam.name}"`
        );
      }
      for (const c of conflictingLegacyInvigilators) {
        if (!c.invigilatorId) continue;
        const k = `${c.invigilatorId}:${c.exam.name}:${c.room.name}`;
        if (seenCrossKey.has(k)) continue;
        seenCrossKey.add(k);
        crossMessages.push(
          `${c.invigilator?.name ?? c.invigilatorId} is already assigned to room ${c.room.name} in "${c.exam.name}"`
        );
      }
      if (crossMessages.length > 0) {
        return reply.code(409).send({
          error: 'InvigilatorConflict',
          message: `Invigilator conflict on ${exam.date.toISOString().slice(0, 10)} ${exam.session}: ${crossMessages.join('; ')}`
        });
      }

      if (classrooms.length !== uniqueRoomIds.length) {
        return reply.code(400).send({
          error: 'ValidationError',
          message: 'One or more selected classrooms do not exist'
        });
      }

      const unavailable = classrooms.filter((c) => !c.isAvailable);
      if (unavailable.length > 0) {
        return reply.code(409).send({
          error: 'RoomUnavailable',
          message: `Unavailable classroom(s): ${unavailable.map((u) => u.name).join(', ')}`
        });
      }

      if (conflictingBookings.length > 0) {
        const msg = conflictingBookings
          .map((c) => `${c.room.name} (booked by "${c.exam.name}")`)
          .join('; ');
        return reply.code(409).send({
          error: 'RoomConflict',
          message: `Room conflict on ${exam.date.toISOString().slice(0, 10)} ${exam.session}: ${msg}`
        });
      }

      const priority: PriorityConfig = body.priority;
      const sortedRooms = sortRoomsByPriority(classrooms, priority);

      await prisma.$transaction(async (tx) => {
        await tx.examRoomInvigilator.deleteMany({ where: { examId: exam.id } });
        await tx.examRoom.deleteMany({ where: { examId: exam.id } });

        const facultyDetails =
          assignedInvigilatorIds.length > 0
            ? await tx.faculty.findMany({
                where: { id: { in: assignedInvigilatorIds } },
                select: { id: true, name: true, email: true, phone: true }
              })
            : [];
        const facultyDetailMap = new Map(facultyDetails.map((f) => [f.id, f]));

        for (let idx = 0; idx < sortedRooms.length; idx += 1) {
          const room = sortedRooms[idx];
          const roomInvList = invigilatorsByRoom.get(room.id) ?? [];
          const primaryId = roomInvList[0]?.facultyId ?? null;

          const createdRoom = await tx.examRoom.create({
            data: {
              examId: exam.id,
              roomId: room.id,
              priorityOrder: idx + 1,
              invigilatorId: primaryId
            }
          });

          if (roomInvList.length > 0) {
            await tx.examRoomInvigilator.createMany({
              data: roomInvList.map((inv) => ({
                examId: exam.id,
                examRoomId: createdRoom.id,
                facultyId: inv.facultyId,
                slotNo: inv.slotNo,
                role: inv.role
              }))
            });
          }
        }

        // Sync any existing DRAFT or APPROVED (unpublished) plan snapshot's invigilators
        const unpublishedPlans = await tx.seatingPlan.findMany({
          where: { examId: exam.id, status: { in: ['DRAFT', 'APPROVED'] } },
          select: { id: true, roomSnapshotJson: true }
        });
        for (const up of unpublishedPlans) {
          const snap = (up.roomSnapshotJson as unknown as RoomSnapshotEntry[]) ?? [];
          const updatedSnap = snap.map((entry) => {
            const roomInvList = invigilatorsByRoom.get(entry.roomId);
            if (!roomInvList) return entry;
            const enriched = roomInvList
              .map((inv) => {
                const f = facultyDetailMap.get(inv.facultyId);
                if (!f) return null;
                return {
                  facultyId: f.id,
                  name: f.name,
                  email: f.email,
                  phone: f.phone,
                  slotNo: inv.slotNo,
                  role: inv.role
                };
              })
              .filter((x): x is NonNullable<typeof x> => x !== null);
            const primary = enriched[0] ?? null;
            return {
              ...entry,
              invigilatorId: primary?.facultyId ?? null,
              invigilatorName: primary?.name ?? null,
              invigilatorEmail: primary?.email ?? null,
              invigilators: enriched
            };
          });
          await tx.seatingPlan.update({
            where: { id: up.id },
            data: { roomSnapshotJson: updatedSnap as unknown as object }
          });
        }

        await writeAuditLog(tx, {
          actorUserId: request.authUser!.sub,
          actorRole: request.authUser!.role,
          action: 'EXAM_ROOMS_UPDATE',
          entityType: 'exam',
          entityId: exam.id,
          afterSummary: {
            roomOrder: sortedRooms.map((r) => r.name),
            invigilatorCount: assignedInvigilatorIds.length,
            priority
          },
          ipAddress: request.ip
        });
      });

      const detail = await computeExamDetailPayload(exam.id);
      return reply.send(detail);
    }
  );

  // Live pre-generation comparison across all anti-copy seating patterns for selected rooms
  app.post(
    '/api/exams/:id/pattern-preview',
    { preHandler: [authenticate, requireRoles('ADMIN', 'EXAM_CELL', 'FACULTY')] },
    async (request, reply) => {
      const { id } = z.object({ id: z.string().min(1) }).parse(request.params);
      const body = z
        .object({
          roomIds: z.array(z.string().min(1)).default([]),
          priority: priorityConfigSchema.optional()
        })
        .parse(request.body ?? {});
      const prisma = getPrisma();

      const exam = await prisma.exam.findUnique({
        where: { id },
        include: {
          groups: {
            include: { sections: { select: { sectionId: true } } }
          },
          rooms: {
            include: { room: true },
            orderBy: { priorityOrder: 'asc' }
          }
        }
      });
      if (!exam) {
        return reply.code(404).send({ error: 'NotFound', message: 'Exam not found' });
      }

      const allSectionIds = Array.from(
        new Set(exam.groups.flatMap((g) => g.sections.map((s) => s.sectionId)))
      );

      const requestedIds = body.roomIds.length > 0 ? body.roomIds : exam.rooms.map((r) => r.roomId);
      const uniqueRequestedIds = Array.from(new Set(requestedIds));

      const [eligibleCount, classrooms] = await Promise.all([
        allSectionIds.length > 0
          ? prisma.student.count({
              where: {
                academicYearId: exam.academicYearId,
                sectionId: { in: allSectionIds },
                isActive: true,
                detentions: { none: { active: true } }
              }
            })
          : Promise.resolve(0),
        uniqueRequestedIds.length > 0
          ? prisma.classroom.findMany({ where: { id: { in: uniqueRequestedIds } } })
          : Promise.resolve([])
      ]);

      const sortedClassrooms = body.priority
        ? sortRoomsByPriority(classrooms, body.priority)
        : uniqueRequestedIds
            .map((rid) => classrooms.find((c) => c.id === rid))
            .filter((c): c is NonNullable<typeof c> => Boolean(c));

      const distinctYearsCount = new Set(exam.groups.map((g) => g.yearOfStudy)).size;
      const distinctSubjectsCount = new Set(
        exam.groups.map((g) => g.subjectCode.trim().toUpperCase())
      ).size;

      const comparison = compareAllPatterns(
        sortedClassrooms.map((c) => ({
          roomId: c.id,
          name: c.name,
          type: c.type,
          benchesPerColumn: c.benchesPerColumn,
          studentsPerBench: c.studentsPerBench
        })),
        eligibleCount,
        {
          subjectMode: exam.subjectMode,
          distinctYearsCount,
          distinctSubjectsCount
        }
      );

      return reply.send({
        examId: exam.id,
        totalStudents: eligibleCount,
        distinctYearsCount,
        distinctSubjectsCount,
        ...comparison
      });
    }
  );

  app.delete(
    '/api/exams/:id',
    { preHandler: [authenticate, requireRoles('ADMIN', 'EXAM_CELL')] },
    async (request, reply) => {
      const { id } = z.object({ id: z.string().min(1) }).parse(request.params);
      const prisma = getPrisma();

      const exam = await prisma.exam.findUnique({
        where: { id },
        include: { plans: { where: { status: 'PUBLISHED' }, select: { id: true } } }
      });
      if (!exam) {
        return reply.code(404).send({ error: 'NotFound', message: 'Exam not found' });
      }
      if (exam.plans.length > 0) {
        return reply.code(409).send({
          error: 'CannotDeletePublished',
          message: 'Cannot delete an exam that already has a published seating plan'
        });
      }

      await prisma.$transaction(async (tx) => {
        await tx.exam.delete({ where: { id } });
        await writeAuditLog(tx, {
          actorUserId: request.authUser!.sub,
          actorRole: request.authUser!.role,
          action: 'EXAM_DELETE',
          entityType: 'exam',
          entityId: id,
          beforeSummary: { name: exam.name },
          ipAddress: request.ip
        });
      });

      return reply.code(204).send();
    }
  );
}
