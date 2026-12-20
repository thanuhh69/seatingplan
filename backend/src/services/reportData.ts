import { getPrisma } from '../db/prisma.js';
import type { RoomSnapshotEntry } from '../routes/plans.js';

export interface ReportStudentAllocation {
  regNo: string;
  name: string;
  branchId: string;
  branchCode: string;
  branchName: string;
  sectionName: string;
  yearOfStudy: number;
  subjectCode: string;
  subjectName: string;
  roomId: string;
  roomName: string;
  building: string;
  floor: number;
  columnNo: number;
  benchNo: number;
  seatNo: number;
}

export interface MasterReportRow {
  roomId: string;
  roomName: string;
  building: string;
  floor: number;
  branchCode: string;
  yearOfStudy: number;
  subjectCode: string;
  registerRange: string;
  count: number;
}

export interface PlanReportBundle {
  planId: string;
  version: number;
  status: string;
  exam: {
    id: string;
    name: string;
    type: string;
    date: string;
    session: string;
    startTime: string;
    endTime: string;
    subjectMode: string;
    academicYearName: string;
  };
  rooms: RoomSnapshotEntry[];
  allocations: ReportStudentAllocation[];
  masterRows: MasterReportRow[];
  branchFilterCode: string | null;
  patternName: string | null;
}

/**
 * Loads all data needed for reports in a SINGLE joined Prisma query (zero N+1).
 * Optional `branchId` restricts rows to a single branch (for HOD emails & branch-only faculty).
 */
export async function loadPlanReportBundle(
  planId: string,
  options: { branchId?: string | null; roomId?: string | null } = {}
): Promise<PlanReportBundle | null> {
  const prisma = getPrisma();

  const plan = await prisma.seatingPlan.findUnique({
    where: { id: planId },
    include: {
      exam: {
        include: {
          academicYear: { select: { name: true } }
        }
      },
      allocations: {
        where: {
          ...(options.roomId ? { roomId: options.roomId } : {}),
          ...(options.branchId ? { student: { branchId: options.branchId } } : {})
        },
        orderBy: [{ student: { regNo: 'asc' } }],
        include: {
          student: {
            select: {
              regNo: true,
              name: true,
              branchId: true,
              yearOfStudy: true,
              branch: { select: { code: true, name: true } },
              section: { select: { name: true } }
            }
          },
          examGroup: { select: { subjectCode: true, subjectName: true } }
        }
      }
    }
  });

  if (!plan) return null;

  const allRooms = ((plan.roomSnapshotJson as unknown as RoomSnapshotEntry[]) ?? [])
    .slice()
    .sort((a, b) => a.priorityOrder - b.priorityOrder);

  const roomById = new Map(allRooms.map((r) => [r.roomId, r]));

  const allocations: ReportStudentAllocation[] = plan.allocations
    .map((a) => {
      const room = roomById.get(a.roomId);
      if (!room) return null;
      return {
        regNo: a.student.regNo,
        name: a.student.name,
        branchId: a.student.branchId,
        branchCode: a.student.branch.code,
        branchName: a.student.branch.name,
        sectionName: a.student.section.name,
        yearOfStudy: a.student.yearOfStudy,
        subjectCode: a.examGroup?.subjectCode ?? '—',
        subjectName: a.examGroup?.subjectName ?? '—',
        roomId: a.roomId,
        roomName: room.name,
        building: room.building,
        floor: room.floor,
        columnNo: a.columnNo,
        benchNo: a.benchNo,
        seatNo: a.seatNo
      };
    })
    .filter((x): x is ReportStudentAllocation => x !== null);

  // Build Master Report rows grouped by (room, branch, year, subject)
  const masterMap = new Map<
    string,
    {
      room: RoomSnapshotEntry;
      branchCode: string;
      yearOfStudy: number;
      subjectCode: string;
      regNos: string[];
    }
  >();

  for (const a of allocations) {
    const key = `${a.roomId}|${a.branchCode}|${a.yearOfStudy}|${a.subjectCode}`;
    const existing = masterMap.get(key);
    if (existing) {
      existing.regNos.push(a.regNo);
    } else {
      masterMap.set(key, {
        room: roomById.get(a.roomId)!,
        branchCode: a.branchCode,
        yearOfStudy: a.yearOfStudy,
        subjectCode: a.subjectCode,
        regNos: [a.regNo]
      });
    }
  }

  const masterRows: MasterReportRow[] = Array.from(masterMap.values())
    .sort((a, b) => {
      if (a.room.priorityOrder !== b.room.priorityOrder) {
        return a.room.priorityOrder - b.room.priorityOrder;
      }
      if (a.branchCode !== b.branchCode) return a.branchCode.localeCompare(b.branchCode);
      return a.yearOfStudy - b.yearOfStudy;
    })
    .map((entry) => {
      const sorted = entry.regNos.sort();
      const range =
        sorted.length === 1 ? sorted[0] : `${sorted[0]} – ${sorted[sorted.length - 1]}`;
      return {
        roomId: entry.room.roomId,
        roomName: entry.room.name,
        building: entry.room.building,
        floor: entry.room.floor,
        branchCode: entry.branchCode,
        yearOfStudy: entry.yearOfStudy,
        subjectCode: entry.subjectCode,
        registerRange: range,
        count: sorted.length
      };
    });

  const usedRoomIds = new Set(allocations.map((a) => a.roomId));
  const rooms = options.roomId
    ? allRooms.filter((r) => r.roomId === options.roomId)
    : options.branchId
    ? allRooms.filter((r) => usedRoomIds.has(r.roomId))
    : allRooms;

  const branchFilterCode =
    options.branchId && allocations.length > 0 ? allocations[0].branchCode : null;

  const patternCfg = plan.patternConfigJson as {
    patternName?: string;
    effectivePatternName?: string;
  } | null;
  const patternName = patternCfg?.effectivePatternName || patternCfg?.patternName || null;

  return {
    planId: plan.id,
    version: plan.version,
    status: plan.status,
    exam: {
      id: plan.exam.id,
      name: plan.exam.name,
      type: plan.exam.type,
      date: plan.exam.date.toISOString().slice(0, 10),
      session: plan.exam.session,
      startTime: plan.exam.startTime,
      endTime: plan.exam.endTime,
      subjectMode: plan.exam.subjectMode,
      academicYearName: plan.exam.academicYear.name
    },
    rooms,
    allocations,
    masterRows,
    branchFilterCode,
    patternName
  };
}
