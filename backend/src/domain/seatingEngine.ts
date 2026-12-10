import type { ClassroomTypeValue, SubjectModeValue } from './capacity.js';
import type { PriorityConfig } from './examRules.js';

export interface EngineStudent {
  studentId: string;
  regNo: string;
  examGroupId: string;
  subjectCode: string;
}

export interface EngineGroup {
  groupId: string;
  subjectCode: string;
  students: EngineStudent[];
}

export interface EngineRoom {
  roomId: string;
  name: string;
  building: string;
  floor: number;
  type: ClassroomTypeValue;
  benchesPerColumn: number[];
  studentsPerBench: number;
  priorityOrder: number;
}

export interface BlockedBenchCoord {
  roomId: string;
  columnNo: number;
  benchNo: number;
}

export interface EngineAllocation {
  studentId: string;
  regNo: string;
  examGroupId: string;
  subjectCode: string;
  roomId: string;
  columnNo: number;
  benchNo: number;
  seatNo: number;
}

export interface SeatingEngineInput {
  subjectMode: SubjectModeValue;
  groups: EngineGroup[];
  rooms: EngineRoom[];
  priority: PriorityConfig;
  blockedBenches?: BlockedBenchCoord[];
}

export interface SeatingEngineOutput {
  allocations: EngineAllocation[];
  unseatedStudents: EngineStudent[];
}

function benchKey(roomId: string, columnNo: number, benchNo: number): string {
  return `${roomId}:${columnNo}:${benchNo}`;
}

interface GroupQueue {
  groupId: string;
  subjectCode: string;
  orderIndex: number;
  students: EngineStudent[];
  cursor: number;
}

/**
 * Pure in-memory seating engine — ZERO database calls.
 *
 * Rules:
 * - DRAWING_HALL: strictly 1 student per bench.
 * - SAME_SUBJECT: 2 students per bench (capped by room.studentsPerBench).
 * - DIFFERENT_SUBJECTS: up to 3 students per bench in an alternating pattern
 *   (at most 1 student per distinct subjectCode / group per bench).
 *   If fewer than 3 distinct subject groups remain, the bench takes fewer students;
 *   never breaks alternating or capacity rules.
 * - Students within every group are placed in strictly ascending register order
 *   by actual room, column, and bench traversal order.
 * - Blocked benches receive nobody.
 */
export function generateSeatingInMemory(
  input: SeatingEngineInput
): SeatingEngineOutput {
  const blockedSet = new Set(
    (input.blockedBenches ?? []).map((b) => benchKey(b.roomId, b.columnNo, b.benchNo))
  );

  // Sort each group's students strictly ascending by regNo
  const queues: GroupQueue[] = input.groups.map((g, idx) => ({
    groupId: g.groupId,
    subjectCode: g.subjectCode.trim().toUpperCase(),
    orderIndex: idx,
    students: [...g.students].sort((a, b) => a.regNo.localeCompare(b.regNo)),
    cursor: 0
  }));

  const remainingOf = (q: GroupQueue): number => q.students.length - q.cursor;
  const hasAnyRemaining = (): boolean => queues.some((q) => q.cursor < q.students.length);

  // Order rooms by priorityOrder ascending
  const orderedRooms = [...input.rooms].sort((a, b) => a.priorityOrder - b.priorityOrder);

  const allocations: EngineAllocation[] = [];
  let sequentialGroupIdx = 0;

  for (const room of orderedRooms) {
    if (!hasAnyRemaining()) break;

    const numColumns = room.benchesPerColumn.length;
    const colIndices: number[] = [];
    if (input.priority.columnOrder === 'RIGHT_TO_LEFT') {
      for (let c = numColumns; c >= 1; c--) colIndices.push(c);
    } else {
      for (let c = 1; c <= numColumns; c++) colIndices.push(c);
    }

    const maxSeatsForBench =
      room.type === 'DRAWING_HALL'
        ? 1
        : input.subjectMode === 'SAME_SUBJECT'
        ? Math.min(room.studentsPerBench, 2)
        : Math.min(room.studentsPerBench, 3);

    for (const columnNo of colIndices) {
      if (!hasAnyRemaining()) break;

      const benchesInCol = room.benchesPerColumn[columnNo - 1] ?? 0;
      const benchIndices: number[] = [];
      if (input.priority.benchDirection === 'BACK_TO_FRONT') {
        for (let b = benchesInCol; b >= 1; b--) benchIndices.push(b);
      } else {
        for (let b = 1; b <= benchesInCol; b++) benchIndices.push(b);
      }

      for (const benchNo of benchIndices) {
        if (!hasAnyRemaining()) break;
        if (blockedSet.has(benchKey(room.roomId, columnNo, benchNo))) {
          continue;
        }

        if (input.subjectMode === 'SAME_SUBJECT') {
          // Fill sequentially group-by-group in ascending regNo order, up to maxSeatsForBench
          let seatNo = 1;
          while (seatNo <= maxSeatsForBench) {
            while (
              sequentialGroupIdx < queues.length &&
              remainingOf(queues[sequentialGroupIdx]) === 0
            ) {
              sequentialGroupIdx++;
            }
            if (sequentialGroupIdx >= queues.length) break;

            const q = queues[sequentialGroupIdx];
            const student = q.students[q.cursor++];
            allocations.push({
              studentId: student.studentId,
              regNo: student.regNo,
              examGroupId: q.groupId,
              subjectCode: q.subjectCode,
              roomId: room.roomId,
              columnNo,
              benchNo,
              seatNo
            });
            seatNo++;
          }
        } else {
          // DIFFERENT_SUBJECTS: pick up to maxSeatsForBench students from distinct subjectCodes
          // Prioritize largest remaining groups to minimize leftover 1-seat benches
          const candidates = queues
            .filter((q) => remainingOf(q) > 0)
            .sort((a, b) => {
              const diff = remainingOf(b) - remainingOf(a);
              return diff !== 0 ? diff : a.orderIndex - b.orderIndex;
            });

          const chosenQueues: GroupQueue[] = [];
          const usedSubjects = new Set<string>();
          for (const q of candidates) {
            if (chosenQueues.length >= maxSeatsForBench) break;
            if (usedSubjects.has(q.subjectCode)) continue;
            usedSubjects.add(q.subjectCode);
            chosenQueues.push(q);
          }

          // Order seats on the bench deterministically by group orderIndex
          chosenQueues.sort((a, b) => a.orderIndex - b.orderIndex);

          chosenQueues.forEach((q, idx) => {
            const student = q.students[q.cursor++];
            allocations.push({
              studentId: student.studentId,
              regNo: student.regNo,
              examGroupId: q.groupId,
              subjectCode: q.subjectCode,
              roomId: room.roomId,
              columnNo,
              benchNo,
              seatNo: idx + 1
            });
          });
        }
      }
    }
  }

  const unseatedStudents: EngineStudent[] = [];
  for (const q of queues) {
    while (q.cursor < q.students.length) {
      unseatedStudents.push(q.students[q.cursor++]);
    }
  }

  return { allocations, unseatedStudents };
}
