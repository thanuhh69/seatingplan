import type { ClassroomTypeValue, SubjectModeValue } from './capacity.js';
import type { BlockedBenchCoord } from './seatingEngine.js';

export interface ValidatorRoom {
  roomId: string;
  name: string;
  type: ClassroomTypeValue;
  benchesPerColumn: number[];
  studentsPerBench: number;
  capacity: number;
}

export interface ValidatorAllocation {
  studentId: string;
  regNo?: string;
  examGroupId: string | null;
  subjectCode?: string;
  roomId: string;
  columnNo: number;
  benchNo: number;
  seatNo: number;
}

export interface RoomConflictInfo {
  roomId: string;
  roomName: string;
  conflictingExamName: string;
}

export interface ValidationCheckResult {
  id: number;
  name: string;
  passed: boolean;
  message: string;
}

export interface SeatingValidationReport {
  valid: boolean;
  checks: ValidationCheckResult[];
}

export interface SeatingValidatorInput {
  subjectMode: SubjectModeValue;
  eligibleStudentIds: string[];
  detainedStudentIds: string[];
  rooms: ValidatorRoom[];
  blockedBenches: BlockedBenchCoord[];
  roomConflicts: RoomConflictInfo[];
  allocations: ValidatorAllocation[];
}

/**
 * Mandatory 6-rule validator executed after every generation and after every manual edit:
 * 1. Every eligible student is seated exactly once (no duplicates, none missing).
 * 2. No detained student is seated.
 * 3. No bench or room exceeds capacity.
 * 4. Blocked or disabled benches receive nobody.
 * 5. No room conflict with another exam in the same date and session.
 * 6. The correct pattern is used for the subject combination.
 */
export function validateSeatingPlan(
  input: SeatingValidatorInput
): SeatingValidationReport {
  const eligibleSet = new Set(input.eligibleStudentIds);
  const detainedSet = new Set(input.detainedStudentIds);
  const roomById = new Map(input.rooms.map((r) => [r.roomId, r]));
  const blockedSet = new Set(
    input.blockedBenches.map((b) => `${b.roomId}:${b.columnNo}:${b.benchNo}`)
  );

  // Check 1: Every eligible student is seated exactly once
  const studentCounts = new Map<string, number>();
  for (const a of input.allocations) {
    studentCounts.set(a.studentId, (studentCounts.get(a.studentId) ?? 0) + 1);
  }

  const duplicates: string[] = [];
  for (const [sid, count] of studentCounts.entries()) {
    if (count > 1) duplicates.push(sid);
  }
  const missing: string[] = [];
  for (const sid of eligibleSet) {
    if (!studentCounts.has(sid)) missing.push(sid);
  }
  const unknownSeated: string[] = [];
  for (const sid of studentCounts.keys()) {
    if (!eligibleSet.has(sid) && !detainedSet.has(sid)) unknownSeated.push(sid);
  }

  const check1Passed =
    duplicates.length === 0 && missing.length === 0 && unknownSeated.length === 0;
  const check1Msg = check1Passed
    ? `All ${eligibleSet.size} eligible student(s) are seated exactly once.`
    : [
        missing.length > 0 ? `${missing.length} eligible student(s) unseated` : null,
        duplicates.length > 0 ? `${duplicates.length} duplicate student allocation(s)` : null,
        unknownSeated.length > 0 ? `${unknownSeated.length} ineligible/outside student(s) seated` : null
      ]
        .filter(Boolean)
        .join('; ');

  // Check 2: No detained student is seated
  const seatedDetained = input.allocations.filter((a) => detainedSet.has(a.studentId));
  const check2Passed = seatedDetained.length === 0;
  const check2Msg = check2Passed
    ? 'Zero detained students are seated.'
    : `${seatedDetained.length} detained student(s) found in seating allocations.`;

  // Check 3, 4, 6 grouping by room & bench
  const roomAllocationCount = new Map<string, number>();
  const benchMap = new Map<string, ValidatorAllocation[]>();
  const capacityViolations: string[] = [];
  const blockedViolations: string[] = [];
  const patternViolations: string[] = [];

  for (const a of input.allocations) {
    const room = roomById.get(a.roomId);
    if (!room) {
      capacityViolations.push(`Allocation references unknown room ${a.roomId}`);
      continue;
    }

    if (
      a.columnNo < 1 ||
      a.columnNo > room.benchesPerColumn.length ||
      a.benchNo < 1 ||
      a.benchNo > (room.benchesPerColumn[a.columnNo - 1] ?? 0)
    ) {
      capacityViolations.push(
        `Out-of-bounds bench in ${room.name} (Col ${a.columnNo}, Bench ${a.benchNo})`
      );
    }

    const bKey = `${a.roomId}:${a.columnNo}:${a.benchNo}`;
    if (blockedSet.has(bKey)) {
      blockedViolations.push(`${room.name} Col ${a.columnNo} Bench ${a.benchNo}`);
    }

    roomAllocationCount.set(a.roomId, (roomAllocationCount.get(a.roomId) ?? 0) + 1);
    const list = benchMap.get(bKey) ?? [];
    list.push(a);
    benchMap.set(bKey, list);
  }

  for (const [roomId, count] of roomAllocationCount.entries()) {
    const room = roomById.get(roomId);
    if (room && count > room.capacity) {
      capacityViolations.push(
        `${room.name} exceeds physical capacity (${count} > ${room.capacity})`
      );
    }
  }

  for (const [bKey, list] of benchMap.entries()) {
    const [roomId, colStr, benchStr] = bKey.split(':');
    const room = roomById.get(roomId)!;

    // Duplicate seatNo on same bench
    const seats = new Set<number>();
    for (const a of list) {
      if (seats.has(a.seatNo)) {
        capacityViolations.push(
          `${room.name} C${colStr}-B${benchStr} has duplicate seat #${a.seatNo}`
        );
      }
      seats.add(a.seatNo);
    }

    if (list.length > room.studentsPerBench) {
      capacityViolations.push(
        `${room.name} C${colStr}-B${benchStr} exceeds bench capacity (${list.length} > ${room.studentsPerBench})`
      );
    }

    // Check 6: Pattern compliance
    if (room.type === 'DRAWING_HALL') {
      if (list.length > 1) {
        patternViolations.push(
          `Drawing Hall ${room.name} C${colStr}-B${benchStr} has ${list.length} students (max 1)`
        );
      }
    } else if (input.subjectMode === 'SAME_SUBJECT') {
      if (list.length > 2) {
        patternViolations.push(
          `${room.name} C${colStr}-B${benchStr} has ${list.length} students under SAME_SUBJECT (max 2)`
        );
      }
    } else {
      // DIFFERENT_SUBJECTS: max 3 per bench, distinct group & subjectCode on the same bench
      if (list.length > 3) {
        patternViolations.push(
          `${room.name} C${colStr}-B${benchStr} has ${list.length} students (max 3)`
        );
      }
      const seenSubjects = new Set<string>();
      const seenGroups = new Set<string>();
      for (const a of list) {
        if (a.examGroupId) {
          if (seenGroups.has(a.examGroupId)) {
            patternViolations.push(
              `${room.name} C${colStr}-B${benchStr} places two students from the same group under DIFFERENT_SUBJECTS`
            );
            break;
          }
          seenGroups.add(a.examGroupId);
        }
        if (a.subjectCode) {
          const normSub = a.subjectCode.trim().toUpperCase();
          if (seenSubjects.has(normSub)) {
            patternViolations.push(
              `${room.name} C${colStr}-B${benchStr} places two students with subject ${normSub} under DIFFERENT_SUBJECTS`
            );
            break;
          }
          seenSubjects.add(normSub);
        }
      }
    }
  }

  const check3Passed = capacityViolations.length === 0;
  const check3Msg = check3Passed
    ? 'All benches and rooms are within physical capacity.'
    : capacityViolations.slice(0, 5).join('; ');

  const check4Passed = blockedViolations.length === 0;
  const check4Msg = check4Passed
    ? 'No blocked benches have students assigned.'
    : `Students found on blocked bench(es): ${Array.from(new Set(blockedViolations)).slice(0, 5).join(', ')}`;

  // Check 5: No room conflict with another exam in same date & session
  const check5Passed = input.roomConflicts.length === 0;
  const check5Msg = check5Passed
    ? 'Zero room conflicts in this date and session.'
    : input.roomConflicts
        .map((c) => `${c.roomName} conflicts with "${c.conflictingExamName}"`)
        .join('; ');

  const check6Passed = patternViolations.length === 0;
  const check6Msg = check6Passed
    ? `Seating pattern matches ${input.subjectMode} and room type rules.`
    : patternViolations.slice(0, 5).join('; ');

  const checks: ValidationCheckResult[] = [
    { id: 1, name: 'Every eligible student seated exactly once', passed: check1Passed, message: check1Msg },
    { id: 2, name: 'No detained student seated', passed: check2Passed, message: check2Msg },
    { id: 3, name: 'Bench and room capacity respected', passed: check3Passed, message: check3Msg },
    { id: 4, name: 'Blocked benches remain empty', passed: check4Passed, message: check4Msg },
    { id: 5, name: 'No same-session room conflict', passed: check5Passed, message: check5Msg },
    { id: 6, name: 'Subject seating pattern followed', passed: check6Passed, message: check6Msg }
  ];

  return {
    valid: checks.every((c) => c.passed),
    checks
  };
}
