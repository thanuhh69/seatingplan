import type { ClassroomTypeValue, SubjectModeValue } from './capacity.js';
import type { PriorityConfig } from './examRules.js';
import { calculateRequiredInvigilators } from '../config/invigilatorConfig.js';
import type {
  BlockedBenchCoord,
  EngineAllocation,
  EngineGroup,
  EngineRoom,
  EngineStudent
} from './seatingEngine.js';

export type SeatingPatternId =
  | 'CHECKERBOARD'
  | 'ALTERNATE_BENCH'
  | 'DIAGONAL'
  | 'REVERSE_DIAGONAL'
  | 'RANDOMIZED_CONSTRAINED'
  | 'MIXED_YEAR_DIAGONAL';

export interface PatternGenerationOptions {
  patternId: SeatingPatternId;
  seed?: string;
  alternateColumnBlocks?: boolean;
  regNoGapEnabled?: boolean;
  regNoGapThreshold?: number;
  regNoMinSeatDistance?: number;
}

export interface PatternRoomInput {
  roomId: string;
  name: string;
  type: ClassroomTypeValue;
  benchesPerColumn: number[];
  studentsPerBench: number;
  effectivePerBench?: number;
}

export interface PatternRoomCapacityBreakdown {
  roomId: string;
  name: string;
  totalBenches: number;
  usableBenches: number;
  usableSeats: number;
  benchesUsed: number;
  seatsUsed: number;
  maxStudentsPerBench: number;
  estimatedInvigilators: number;
}

export type PatternFitStatus = 'FITS' | 'TIGHT' | 'SHORT';

export interface PatternCapacityResult {
  patternId: SeatingPatternId;
  name: string;
  description: string;
  copyResistance: 1 | 2 | 3 | 4 | 5;
  available: boolean;
  unavailableReason: string | null;
  totalStudents: number;
  totalPhysicalSeats: number;
  totalUsableSeats: number;
  seatsUsed: number;
  benchesUsed: number;
  maxStudentsPerBench: number;
  roomsNeeded: number;
  selectedRoomsCount: number;
  extraRoomsNeeded: number;
  spareSeats: number;
  shortageSeats: number;
  estimatedInvigilators: number;
  fitStatus: PatternFitStatus;
  fitMessage: string;
  warnings: string[];
  roomBreakdown: PatternRoomCapacityBreakdown[];
}

export interface ConflictCheckerReport {
  adjacentSameSubjectPairs: number;
  regNoGapViolations: number;
  unseatedCount: number;
  fellBackToDiagonal: boolean;
  fallbackReason: string | null;
  warnings: string[];
  samples: string[];
}

export interface PatternEngineStudent extends EngineStudent {
  yearOfStudy?: number;
  branchCode?: string;
}

export interface PatternEngineGroup extends EngineGroup {
  yearOfStudy?: number;
  branchCode?: string;
  students: PatternEngineStudent[];
}

export interface PatternGeneratorInput {
  subjectMode: SubjectModeValue;
  groups: PatternEngineGroup[];
  rooms: EngineRoom[];
  priority: PriorityConfig;
  blockedBenches?: BlockedBenchCoord[];
  options: PatternGenerationOptions;
}

export interface PatternGeneratorOutput {
  allocations: EngineAllocation[];
  unseatedStudents: PatternEngineStudent[];
  patternId: SeatingPatternId;
  effectivePatternId: SeatingPatternId;
  seedUsed: string;
  conflictReport: ConflictCheckerReport;
}

export interface SeatingPatternDefinition {
  id: SeatingPatternId;
  name: string;
  description: string;
  copyResistance: 1 | 2 | 3 | 4 | 5;
  requiresMultipleYears?: boolean;
  /** Pure function returning usable seat numbers (1-indexed) for a bench */
  getUsableSeatNumbers: (
    benchRowIndex0: number,
    effectivePerBench: number,
    roomType: ClassroomTypeValue
  ) => number[];
  /** Pure capacity calculator for this pattern */
  capacityFn: (
    rooms: PatternRoomInput[],
    totalStudents: number,
    context?: { subjectMode?: SubjectModeValue; distinctYearsCount?: number; distinctSubjectsCount?: number }
  ) => PatternCapacityResult;
  /** Pure generator function for this pattern */
  generatorFn: (input: PatternGeneratorInput) => PatternGeneratorOutput;
}

function getEffectiveSeatsPerBench(
  room: Pick<PatternRoomInput, 'type' | 'studentsPerBench' | 'effectivePerBench'>,
  subjectMode: SubjectModeValue
): number {
  if (room.type === 'DRAWING_HALL') return 1;
  if (room.effectivePerBench !== undefined) return Math.max(1, room.effectivePerBench);
  return subjectMode === 'SAME_SUBJECT'
    ? Math.min(room.studentsPerBench, 2)
    : Math.min(room.studentsPerBench, 3);
}

/**
 * Pure slot eligibility per bench row (0-indexed) & seat index (0-indexed):
 * - CHECKERBOARD: (benchRowIndex + seatIndex) % 2 === 0
 *   - 3-seat bench: row 0 -> [1, 3] (2 seats), row 1 -> [2] (1 seat)
 *   - 2-seat bench: row 0 -> [1] (1 seat), row 1 -> [2] (1 seat)
 *   - Drawing Hall (1-seat): row 0 -> [1], row 1 -> [] (alternate benches)
 * - ALTERNATE_BENCH: benchRowIndex % 2 === 0 -> all seats [1..k]; odd rows -> []
 * - Others: all seats [1..k]
 */
export function getPatternUsableSeatsForBench(
  patternId: SeatingPatternId,
  benchRowIndex0: number,
  effectivePerBench: number,
  roomType: ClassroomTypeValue
): number[] {
  const k = roomType === 'DRAWING_HALL' ? 1 : Math.max(1, effectivePerBench);

  if (patternId === 'CHECKERBOARD') {
    const seats: number[] = [];
    for (let s = 0; s < k; s += 1) {
      if ((benchRowIndex0 + s) % 2 === 0) {
        seats.push(s + 1);
      }
    }
    return seats;
  }

  if (patternId === 'ALTERNATE_BENCH') {
    if (benchRowIndex0 % 2 !== 0) return [];
    return Array.from({ length: k }, (_, i) => i + 1);
  }

  return Array.from({ length: k }, (_, i) => i + 1);
}

/**
 * Pure, unit-testable capacity calculator for any registered pattern.
 * Reused by both the pre-generation comparison preview and the generator itself.
 */
export function computePatternCapacity(
  patternId: SeatingPatternId,
  rooms: PatternRoomInput[],
  totalStudents: number,
  context: {
    subjectMode?: SubjectModeValue;
    distinctYearsCount?: number;
    distinctSubjectsCount?: number;
  } = {}
): PatternCapacityResult {
  const def = SEATING_PATTERNS_MAP.get(patternId);
  if (!def) {
    throw new Error(`Unknown seating pattern: ${patternId}`);
  }

  const subjectMode = context.subjectMode ?? 'DIFFERENT_SUBJECTS';
  const distinctYears = context.distinctYearsCount ?? 1;
  const distinctSubjects = context.distinctSubjectsCount ?? 2;

  let available = true;
  let unavailableReason: string | null = null;
  if (def.requiresMultipleYears && distinctYears < 2) {
    available = false;
    unavailableReason = 'Requires students from 2 or more academic years/semesters';
  }

  const warnings: string[] = [];
  if (
    distinctSubjects <= 1 &&
    (patternId === 'DIAGONAL' ||
      patternId === 'REVERSE_DIAGONAL' ||
      patternId === 'RANDOMIZED_CONSTRAINED')
  ) {
    warnings.push(
      'Single-subject exam: Diagonal/Randomized cannot mix subjects on adjacent seats. Consider Checkerboard or Alternate Bench.'
    );
  }

  let remainingToSeat = Math.max(0, totalStudents);
  let totalPhysicalSeats = 0;
  let totalUsableSeats = 0;
  let totalSeatsUsed = 0;
  let totalBenchesUsed = 0;
  let globalMaxPerBench = 0;
  let roomsNeeded = 0;
  let estimatedInvigilators = 0;

  const roomBreakdown: PatternRoomCapacityBreakdown[] = [];

  for (const room of rooms) {
    const effPerBench = getEffectiveSeatsPerBench(room, subjectMode);
    const totalBenches = room.benchesPerColumn.reduce((a, b) => a + b, 0);
    const physicalSeats = totalBenches * effPerBench;
    totalPhysicalSeats += physicalSeats;

    let roomUsableBenches = 0;
    let roomUsableSeats = 0;
    let roomBenchesUsed = 0;
    let roomSeatsUsed = 0;
    let roomMaxSeatedOnBench = 0;

    for (const benchesInCol of room.benchesPerColumn) {
      for (let row0 = 0; row0 < benchesInCol; row0 += 1) {
        const usableSeatNums = def.getUsableSeatNumbers(row0, effPerBench, room.type);
        if (usableSeatNums.length === 0) continue;

        roomUsableBenches += 1;
        roomUsableSeats += usableSeatNums.length;

        if (remainingToSeat > 0) {
          const placedHere = Math.min(remainingToSeat, usableSeatNums.length);
          remainingToSeat -= placedHere;
          roomSeatsUsed += placedHere;
          roomBenchesUsed += 1;
          if (placedHere > roomMaxSeatedOnBench) {
            roomMaxSeatedOnBench = placedHere;
          }
        }
      }
    }

    totalUsableSeats += roomUsableSeats;
    totalSeatsUsed += roomSeatsUsed;
    totalBenchesUsed += roomBenchesUsed;
    if (roomMaxSeatedOnBench > globalMaxPerBench) {
      globalMaxPerBench = roomMaxSeatedOnBench;
    }
    if (roomSeatsUsed > 0) {
      roomsNeeded += 1;
    }

    const reqInv = calculateRequiredInvigilators({
      roomType: room.type,
      actualMaxPerBench: roomMaxSeatedOnBench,
      seatedCount: roomSeatsUsed,
      effectivePerBench: effPerBench
    });
    estimatedInvigilators += reqInv.required;

    roomBreakdown.push({
      roomId: room.roomId,
      name: room.name,
      totalBenches,
      usableBenches: roomUsableBenches,
      usableSeats: roomUsableSeats,
      benchesUsed: roomBenchesUsed,
      seatsUsed: roomSeatsUsed,
      maxStudentsPerBench: roomMaxSeatedOnBench,
      estimatedInvigilators: reqInv.required
    });
  }

  const spareSeats = totalUsableSeats - totalStudents;
  const shortageSeats = Math.max(0, -spareSeats);

  // Estimate extra rooms needed based on average usable seats per selected room
  let extraRoomsNeeded = 0;
  if (shortageSeats > 0) {
    const avgUsablePerRoom =
      rooms.length > 0 && totalUsableSeats > 0 ? totalUsableSeats / rooms.length : 30;
    extraRoomsNeeded = Math.max(1, Math.ceil(shortageSeats / Math.max(1, avgUsablePerRoom)));
  }

  let fitStatus: PatternFitStatus = 'FITS';
  let fitMessage = 'Fits';
  if (shortageSeats > 0 || (totalStudents > 0 && rooms.length === 0)) {
    fitStatus = 'SHORT';
    fitMessage = `Short by ${shortageSeats} seat${shortageSeats === 1 ? '' : 's'} / needs ${extraRoomsNeeded} more room${extraRoomsNeeded === 1 ? '' : 's'}`;
  } else if (totalUsableSeats > 0 && spareSeats / totalUsableSeats < 0.05) {
    fitStatus = 'TIGHT';
    fitMessage = `Tight (${spareSeats} spare seat${spareSeats === 1 ? '' : 's'})`;
  }

  return {
    patternId: def.id,
    name: def.name,
    description: def.description,
    copyResistance: def.copyResistance,
    available,
    unavailableReason,
    totalStudents,
    totalPhysicalSeats,
    totalUsableSeats,
    seatsUsed: totalSeatsUsed,
    benchesUsed: totalBenchesUsed,
    maxStudentsPerBench: globalMaxPerBench,
    roomsNeeded,
    selectedRoomsCount: rooms.length,
    extraRoomsNeeded,
    spareSeats,
    shortageSeats,
    estimatedInvigilators,
    fitStatus,
    fitMessage,
    warnings,
    roomBreakdown
  };
}

// ============================================================================
// Deterministic Seeded PRNG (mulberry32) & Reg-No Gap Helpers
// ============================================================================

function hashSeedToUint32(seed: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function createSeededRng(seed: string): () => number {
  let a = hashSeedToUint32(seed) || 1;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function parseRegNoParts(regNo: string): { prefix: string; num: number | null } {
  const m = regNo.trim().toUpperCase().match(/^(.*?)(\d+)$/);
  if (!m) return { prefix: regNo.trim().toUpperCase(), num: null };
  return { prefix: m[1], num: Number.parseInt(m[2], 10) };
}

function isRegNoTooClose(regA: string, regB: string, gapThreshold: number): boolean {
  const a = parseRegNoParts(regA);
  const b = parseRegNoParts(regB);
  if (a.num === null || b.num === null) return false;
  if (a.prefix !== b.prefix) return false;
  return Math.abs(a.num - b.num) <= gapThreshold;
}

// ============================================================================
// Conflict Checker (runs after every generation)
// ============================================================================

export function checkSeatingConflicts(
  allocations: EngineAllocation[],
  rooms: Array<Pick<EngineRoom, 'roomId' | 'name' | 'benchesPerColumn' | 'studentsPerBench'>>,
  options: {
    unseatedCount?: number;
    regNoGapEnabled?: boolean;
    regNoGapThreshold?: number;
    regNoMinSeatDistance?: number;
    fellBackToDiagonal?: boolean;
    fallbackReason?: string | null;
    warnings?: string[];
  } = {}
): ConflictCheckerReport {
  const roomNameById = new Map(rooms.map((r) => [r.roomId, r.name]));
  const byRoom = new Map<string, EngineAllocation[]>();
  for (const a of allocations) {
    const list = byRoom.get(a.roomId) ?? [];
    list.push(a);
    byRoom.set(a.roomId, list);
  }

  let adjacentSameSubjectPairs = 0;
  let regNoGapViolations = 0;
  const samples: string[] = [];

  const gapEnabled = Boolean(options.regNoGapEnabled);
  const gapThreshold = options.regNoGapThreshold ?? 10;
  const minSeatDist = options.regNoMinSeatDistance ?? 3;

  for (const [roomId, roomAllocs] of byRoom.entries()) {
    const roomName = roomNameById.get(roomId) ?? roomId;
    const byPos = new Map<string, EngineAllocation>();
    for (const a of roomAllocs) {
      byPos.set(`${a.columnNo}:${a.benchNo}:${a.seatNo}`, a);
    }

    // Check right neighbour (same bench, seatNo + 1) and back neighbour (same col, benchNo + 1, same seatNo)
    for (const a of roomAllocs) {
      const right = byPos.get(`${a.columnNo}:${a.benchNo}:${a.seatNo + 1}`);
      if (right && right.subjectCode.toUpperCase() === a.subjectCode.toUpperCase()) {
        adjacentSameSubjectPairs += 1;
        if (samples.length < 6) {
          samples.push(
            `${roomName} C${a.columnNo}-B${a.benchNo} S${a.seatNo}/S${right.seatNo}: ${a.regNo} & ${right.regNo} (${a.subjectCode})`
          );
        }
      }

      const back = byPos.get(`${a.columnNo}:${a.benchNo + 1}:${a.seatNo}`);
      if (back && back.subjectCode.toUpperCase() === a.subjectCode.toUpperCase()) {
        adjacentSameSubjectPairs += 1;
        if (samples.length < 6) {
          samples.push(
            `${roomName} C${a.columnNo} B${a.benchNo}/B${back.benchNo} S${a.seatNo}: ${a.regNo} & ${back.regNo} (${a.subjectCode})`
          );
        }
      }
    }

    // Check optional reg-no gap rule (Manhattan distance in seat coordinates within same column)
    if (gapEnabled && roomAllocs.length > 1) {
      for (let i = 0; i < roomAllocs.length; i += 1) {
        const a = roomAllocs[i];
        for (let j = i + 1; j < roomAllocs.length; j += 1) {
          const b = roomAllocs[j];
          if (a.columnNo !== b.columnNo) continue;
          const dist = Math.abs(a.benchNo - b.benchNo) + Math.abs(a.seatNo - b.seatNo);
          if (dist < minSeatDist && isRegNoTooClose(a.regNo, b.regNo, gapThreshold)) {
            regNoGapViolations += 1;
            if (samples.length < 6) {
              samples.push(
                `${roomName} Reg-no gap: ${a.regNo} & ${b.regNo} are only ${dist} seat(s) apart`
              );
            }
          }
        }
      }
    }
  }

  return {
    adjacentSameSubjectPairs,
    regNoGapViolations,
    unseatedCount: options.unseatedCount ?? 0,
    fellBackToDiagonal: Boolean(options.fellBackToDiagonal),
    fallbackReason: options.fallbackReason ?? null,
    warnings: options.warnings ?? [],
    samples
  };
}

// ============================================================================
// Pattern Generators
// ============================================================================

interface SlotCoord {
  roomId: string;
  roomType: ClassroomTypeValue;
  columnNo: number;
  columnIdx0: number;
  benchNo: number;
  benchRowIndex0: number;
  seatNo: number;
  seatIdx0: number;
}

interface InternalQueue {
  groupId: string;
  subjectCode: string;
  yearOfStudy: number;
  orderIndex: number;
  students: PatternEngineStudent[];
  cursor: number;
}

function buildOrderedSlots(
  patternId: SeatingPatternId,
  rooms: EngineRoom[],
  subjectMode: SubjectModeValue,
  priority: PriorityConfig,
  blockedBenches: BlockedBenchCoord[]
): SlotCoord[] {
  const blockedSet = new Set(
    blockedBenches.map((b) => `${b.roomId}:${b.columnNo}:${b.benchNo}`)
  );
  const orderedRooms = [...rooms].sort((a, b) => a.priorityOrder - b.priorityOrder);
  const slots: SlotCoord[] = [];

  for (const room of orderedRooms) {
    const numCols = room.benchesPerColumn.length;
    const effPerBench = getEffectiveSeatsPerBench(room, subjectMode);
    const colIndices: number[] = [];
    if (priority.columnOrder === 'RIGHT_TO_LEFT') {
      for (let c = numCols; c >= 1; c -= 1) colIndices.push(c);
    } else {
      for (let c = 1; c <= numCols; c += 1) colIndices.push(c);
    }

    colIndices.forEach((columnNo, colIdx0) => {
      const benchesInCol = room.benchesPerColumn[columnNo - 1] ?? 0;
      const benchIndices: number[] = [];
      if (priority.benchDirection === 'BACK_TO_FRONT') {
        for (let b = benchesInCol; b >= 1; b -= 1) benchIndices.push(b);
      } else {
        for (let b = 1; b <= benchesInCol; b += 1) benchIndices.push(b);
      }

      benchIndices.forEach((benchNo, rowIdx0) => {
        if (blockedSet.has(`${room.roomId}:${columnNo}:${benchNo}`)) return;
        const usableSeats = getPatternUsableSeatsForBench(
          patternId,
          rowIdx0,
          effPerBench,
          room.type
        );
        usableSeats.forEach((seatNo, seatIdx0) => {
          slots.push({
            roomId: room.roomId,
            roomType: room.type,
            columnNo,
            columnIdx0: colIdx0,
            benchNo,
            benchRowIndex0: rowIdx0,
            seatNo,
            seatIdx0
          });
        });
      });
    });
  }

  return slots;
}

function createQueues(groups: PatternEngineGroup[], shuffleRng?: () => number): InternalQueue[] {
  return groups.map((g, idx) => {
    const sorted = [...g.students].sort((a, b) => a.regNo.localeCompare(b.regNo));
    if (shuffleRng) {
      for (let i = sorted.length - 1; i > 0; i -= 1) {
        const j = Math.floor(shuffleRng() * (i + 1));
        [sorted[i], sorted[j]] = [sorted[j], sorted[i]];
      }
    }
    return {
      groupId: g.groupId,
      subjectCode: g.subjectCode.trim().toUpperCase(),
      yearOfStudy: g.yearOfStudy ?? 1,
      orderIndex: idx,
      students: sorted,
      cursor: 0
    };
  });
}

function pickStudentFromQueueRespectingGap(
  queue: InternalQueue,
  slot: SlotCoord,
  placedByRoom: Map<string, EngineAllocation[]>,
  options: PatternGenerationOptions
): PatternEngineStudent | null {
  if (queue.cursor >= queue.students.length) return null;
  if (!options.regNoGapEnabled) {
    return queue.students[queue.cursor++];
  }

  const gapThreshold = options.regNoGapThreshold ?? 10;
  const minDist = options.regNoMinSeatDistance ?? 3;
  const roomAllocs = placedByRoom.get(slot.roomId) ?? [];

  // Look ahead within the queue for the first student that satisfies the reg-no gap rule
  for (let i = queue.cursor; i < queue.students.length; i += 1) {
    const candidate = queue.students[i];
    const violates = roomAllocs.some((a) => {
      if (a.columnNo !== slot.columnNo) return false;
      const dist = Math.abs(a.benchNo - slot.benchNo) + Math.abs(a.seatNo - slot.seatNo);
      return dist < minDist && isRegNoTooClose(candidate.regNo, a.regNo, gapThreshold);
    });
    if (!violates) {
      // Swap chosen student into queue.cursor so remaining order stays clean
      if (i !== queue.cursor) {
        const chosen = queue.students.splice(i, 1)[0];
        queue.students.splice(queue.cursor, 0, chosen);
      }
      return queue.students[queue.cursor++];
    }
  }

  // Fallback: take next in order if every remaining student violates gap
  return queue.students[queue.cursor++];
}

function getNeighbourSubjects(
  slot: SlotCoord,
  placedByPos: Map<string, EngineAllocation>
): Set<string> {
  const subjects = new Set<string>();
  const keys = [
    `${slot.roomId}:${slot.columnNo}:${slot.benchNo}:${slot.seatNo - 1}`,
    `${slot.roomId}:${slot.columnNo}:${slot.benchNo}:${slot.seatNo + 1}`,
    `${slot.roomId}:${slot.columnNo}:${slot.benchNo - 1}:${slot.seatNo}`,
    `${slot.roomId}:${slot.columnNo}:${slot.benchNo + 1}:${slot.seatNo}`
  ];
  for (const k of keys) {
    const adj = placedByPos.get(k);
    if (adj) subjects.add(adj.subjectCode.toUpperCase());
  }
  return subjects;
}

function getBenchSubjects(
  slot: SlotCoord,
  placedByBench: Map<string, Set<string>>
): Set<string> {
  return placedByBench.get(`${slot.roomId}:${slot.columnNo}:${slot.benchNo}`) ?? new Set();
}

function runStructuredPatternGenerator(
  input: PatternGeneratorInput,
  mode: 'CHECKERBOARD' | 'ALTERNATE_BENCH' | 'DIAGONAL' | 'REVERSE_DIAGONAL' | 'MIXED_YEAR_DIAGONAL',
  seedUsed: string
): PatternGeneratorOutput {
  const slots = buildOrderedSlots(
    mode,
    input.rooms,
    input.subjectMode,
    input.priority,
    input.blockedBenches ?? []
  );

  // Order queues: for MIXED_YEAR_DIAGONAL group by year interleaving so different years alternate first
  let orderedGroups = [...input.groups];
  if (mode === 'MIXED_YEAR_DIAGONAL') {
    const byYear = new Map<number, PatternEngineGroup[]>();
    for (const g of orderedGroups) {
      const yr = g.yearOfStudy ?? 1;
      const list = byYear.get(yr) ?? [];
      list.push(g);
      byYear.set(yr, list);
    }
    const years = Array.from(byYear.keys()).sort((a, b) => a - b);
    const interleaved: PatternEngineGroup[] = [];
    let added = true;
    while (added) {
      added = false;
      for (const y of years) {
        const list = byYear.get(y)!;
        if (list.length > 0) {
          interleaved.push(list.shift()!);
          added = true;
        }
      }
    }
    orderedGroups = interleaved;
  }

  const queues = createQueues(orderedGroups);
  const numQueues = Math.max(1, queues.length);

  const allocations: EngineAllocation[] = [];
  const placedByPos = new Map<string, EngineAllocation>();
  const placedByBench = new Map<string, Set<string>>();
  const placedByRoom = new Map<string, EngineAllocation[]>();

  const warnings: string[] = [];
  const distinctSubjects = new Set(queues.map((q) => q.subjectCode)).size;
  if (distinctSubjects <= 1 && (mode === 'DIAGONAL' || mode === 'REVERSE_DIAGONAL')) {
    warnings.push(
      'Single-subject exam detected: Diagonal shift cannot separate identical subjects. Consider Checkerboard or Alternate Bench.'
    );
  }
  const totalStudents = queues.reduce((s, q) => s + q.students.length, 0);
  const largestQueue = queues.reduce((m, q) => Math.max(m, q.students.length), 0);
  if (totalStudents > 0 && distinctSubjects > 1 && largestQueue > Math.ceil(totalStudents / 2)) {
    warnings.push(
      'One branch/subject has more than 50% of students; tail-end benches may have same-subject neighbours.'
    );
  }

  for (const slot of slots) {
    const nonEmpty = queues.filter((q) => q.cursor < q.students.length);
    if (nonEmpty.length === 0) break;

    const adjSubjects = getNeighbourSubjects(slot, placedByPos);
    const benchSubjects = getBenchSubjects(slot, placedByBench);

    // Determine preferred queue index from the diagonal formula
    let preferredIdx = 0;
    if (mode === 'DIAGONAL' || mode === 'MIXED_YEAR_DIAGONAL') {
      // Shift right by 1 per row: A B C / C A B / B C A
      preferredIdx = (((slot.seatNo - 1) - slot.benchRowIndex0) % numQueues + numQueues) % numQueues;
    } else if (mode === 'REVERSE_DIAGONAL') {
      const useForward =
        Boolean(input.options.alternateColumnBlocks) && slot.columnIdx0 % 2 === 1;
      preferredIdx = useForward
        ? (((slot.seatNo - 1) - slot.benchRowIndex0) % numQueues + numQueues) % numQueues
        : ((slot.seatNo - 1) + slot.benchRowIndex0) % numQueues;
    } else {
      // CHECKERBOARD / ALTERNATE_BENCH
      preferredIdx = (slot.benchRowIndex0 + slot.seatNo - 1) % numQueues;
    }

    // Score available queues:
    // 1. Must avoid same-subject on same bench (especially for DIFFERENT_SUBJECTS / ALTERNATE_BENCH)
    // 2. Must avoid adjacent (left/right/front/back) same-subject
    // 3. Prefer the exact diagonal-shifted queue if it has students and is conflict-free
    // 4. Otherwise pick the largest remaining conflict-free queue (handles uneven branch sizes cleanly)
    const ranked = [...nonEmpty].sort((a, b) => {
      const aBenchConflict = benchSubjects.has(a.subjectCode) ? 1 : 0;
      const bBenchConflict = benchSubjects.has(b.subjectCode) ? 1 : 0;
      if (aBenchConflict !== bBenchConflict) return aBenchConflict - bBenchConflict;

      const aAdjConflict = adjSubjects.has(a.subjectCode) ? 1 : 0;
      const bAdjConflict = adjSubjects.has(b.subjectCode) ? 1 : 0;
      if (aAdjConflict !== bAdjConflict) return aAdjConflict - bAdjConflict;

      const aPref = a.orderIndex === preferredIdx ? 0 : 1;
      const bPref = b.orderIndex === preferredIdx ? 0 : 1;
      if (aPref !== bPref) return aPref - bPref;

      const remDiff = (b.students.length - b.cursor) - (a.students.length - a.cursor);
      return remDiff !== 0 ? remDiff : a.orderIndex - b.orderIndex;
    });

    const chosenQueue = ranked[0];
    // For DIFFERENT_SUBJECTS mode (required by mandatory validator Rule 6), never place two same-subject students on the same bench
    if (input.subjectMode === 'DIFFERENT_SUBJECTS' && benchSubjects.has(chosenQueue.subjectCode)) {
      continue;
    }

    const student = pickStudentFromQueueRespectingGap(
      chosenQueue,
      slot,
      placedByRoom,
      input.options
    );
    if (!student) continue;

    const alloc: EngineAllocation = {
      studentId: student.studentId,
      regNo: student.regNo,
      examGroupId: chosenQueue.groupId,
      subjectCode: chosenQueue.subjectCode,
      roomId: slot.roomId,
      columnNo: slot.columnNo,
      benchNo: slot.benchNo,
      seatNo: slot.seatNo
    };

    allocations.push(alloc);
    placedByPos.set(`${slot.roomId}:${slot.columnNo}:${slot.benchNo}:${slot.seatNo}`, alloc);

    const bKey = `${slot.roomId}:${slot.columnNo}:${slot.benchNo}`;
    const bSet = placedByBench.get(bKey) ?? new Set<string>();
    bSet.add(alloc.subjectCode.toUpperCase());
    placedByBench.set(bKey, bSet);

    const rList = placedByRoom.get(slot.roomId) ?? [];
    rList.push(alloc);
    placedByRoom.set(slot.roomId, rList);
  }

  const unseatedStudents: PatternEngineStudent[] = [];
  for (const q of queues) {
    while (q.cursor < q.students.length) {
      unseatedStudents.push(q.students[q.cursor++]);
    }
  }

  const conflictReport = checkSeatingConflicts(allocations, input.rooms, {
    unseatedCount: unseatedStudents.length,
    regNoGapEnabled: input.options.regNoGapEnabled,
    regNoGapThreshold: input.options.regNoGapThreshold,
    regNoMinSeatDistance: input.options.regNoMinSeatDistance,
    warnings
  });

  return {
    allocations,
    unseatedStudents,
    patternId: input.options.patternId,
    effectivePatternId: mode,
    seedUsed,
    conflictReport
  };
}

function runRandomizedConstrainedGenerator(
  input: PatternGeneratorInput
): PatternGeneratorOutput {
  const baseSeed = (input.options.seed && input.options.seed.trim()) || `seed-${Date.now()}`;
  const MAX_RETRIES = 25;
  const slots = buildOrderedSlots(
    'RANDOMIZED_CONSTRAINED',
    input.rooms,
    input.subjectMode,
    input.priority,
    input.blockedBenches ?? []
  );

  for (let attempt = 0; attempt < MAX_RETRIES; attempt += 1) {
    const attemptRng = createSeededRng(`${baseSeed}#${attempt}`);
    const queues = createQueues(input.groups, attemptRng);
    const allocations: EngineAllocation[] = [];
    const placedByPos = new Map<string, EngineAllocation>();
    const placedByBench = new Map<string, Set<string>>();
    const placedByRoom = new Map<string, EngineAllocation[]>();
    let consecutiveConflict = false;

    for (const slot of slots) {
      const nonEmpty = queues.filter((q) => q.cursor < q.students.length);
      if (nonEmpty.length === 0) break;

      const adjSubjects = getNeighbourSubjects(slot, placedByPos);
      const benchSubjects = getBenchSubjects(slot, placedByBench);

      const validQueues = nonEmpty.filter(
        (q) => !benchSubjects.has(q.subjectCode) && !adjSubjects.has(q.subjectCode)
      );
      if (validQueues.length === 0) {
        if (input.subjectMode === 'DIFFERENT_SUBJECTS') {
          consecutiveConflict = true;
          break;
        }
        // Under SAME_SUBJECT, allow if all remaining students are same subject
        validQueues.push(...nonEmpty);
      }

      // Weighted random pick favoring larger queues so we don't starve small branches
      const totalRem = validQueues.reduce((s, q) => s + (q.students.length - q.cursor), 0);
      let roll = attemptRng() * totalRem;
      let chosen = validQueues[0];
      for (const q of validQueues) {
        roll -= q.students.length - q.cursor;
        if (roll <= 0) {
          chosen = q;
          break;
        }
      }

      const student = pickStudentFromQueueRespectingGap(
        chosen,
        slot,
        placedByRoom,
        input.options
      );
      if (!student) continue;

      // Reject consecutive reg numbers adjacent (left/right/front/back)
      const adjKeys = [
        `${slot.roomId}:${slot.columnNo}:${slot.benchNo}:${slot.seatNo - 1}`,
        `${slot.roomId}:${slot.columnNo}:${slot.benchNo}:${slot.seatNo + 1}`,
        `${slot.roomId}:${slot.columnNo}:${slot.benchNo - 1}:${slot.seatNo}`,
        `${slot.roomId}:${slot.columnNo}:${slot.benchNo + 1}:${slot.seatNo}`
      ];
      for (const k of adjKeys) {
        const adj = placedByPos.get(k);
        if (adj && isRegNoTooClose(student.regNo, adj.regNo, 1)) {
          consecutiveConflict = true;
          break;
        }
      }
      if (consecutiveConflict) break;

      const alloc: EngineAllocation = {
        studentId: student.studentId,
        regNo: student.regNo,
        examGroupId: chosen.groupId,
        subjectCode: chosen.subjectCode,
        roomId: slot.roomId,
        columnNo: slot.columnNo,
        benchNo: slot.benchNo,
        seatNo: slot.seatNo
      };
      allocations.push(alloc);
      placedByPos.set(`${slot.roomId}:${slot.columnNo}:${slot.benchNo}:${slot.seatNo}`, alloc);
      const bKey = `${slot.roomId}:${slot.columnNo}:${slot.benchNo}`;
      const bSet = placedByBench.get(bKey) ?? new Set<string>();
      bSet.add(alloc.subjectCode.toUpperCase());
      placedByBench.set(bKey, bSet);
      const rList = placedByRoom.get(slot.roomId) ?? [];
      rList.push(alloc);
      placedByRoom.set(slot.roomId, rList);
    }

    if (consecutiveConflict) continue;

    const unseatedStudents: PatternEngineStudent[] = [];
    for (const q of queues) {
      while (q.cursor < q.students.length) {
        unseatedStudents.push(q.students[q.cursor++]);
      }
    }

    const report = checkSeatingConflicts(allocations, input.rooms, {
      unseatedCount: unseatedStudents.length,
      regNoGapEnabled: input.options.regNoGapEnabled,
      regNoGapThreshold: input.options.regNoGapThreshold,
      regNoMinSeatDistance: input.options.regNoMinSeatDistance
    });

    if (
      report.unseatedCount === 0 &&
      report.adjacentSameSubjectPairs === 0 &&
      report.regNoGapViolations === 0
    ) {
      return {
        allocations,
        unseatedStudents,
        patternId: 'RANDOMIZED_CONSTRAINED',
        effectivePatternId: 'RANDOMIZED_CONSTRAINED',
        seedUsed: baseSeed,
        conflictReport: report
      };
    }
  }

  // Fallback to Diagonal after MAX_RETRIES failed attempts
  const fallback = runStructuredPatternGenerator(input, 'DIAGONAL', baseSeed);
  return {
    ...fallback,
    patternId: 'RANDOMIZED_CONSTRAINED',
    effectivePatternId: 'DIAGONAL',
    seedUsed: baseSeed,
    conflictReport: {
      ...fallback.conflictReport,
      fellBackToDiagonal: true,
      fallbackReason: `Randomized layout could not satisfy all adjacency constraints after ${MAX_RETRIES} retries; fell back to Diagonal pattern.`,
      warnings: [
        ...fallback.conflictReport.warnings,
        `Randomized with constraints fell back to Diagonal after ${MAX_RETRIES} retries.`
      ]
    }
  };
}

// ============================================================================
// Pattern Registry (add new patterns here)
// ============================================================================

export const SEATING_PATTERNS_REGISTRY: SeatingPatternDefinition[] = [
  {
    id: 'CHECKERBOARD',
    name: 'Checkerboard',
    description:
      'Seats used alternately in both directions so no student has an adjacent neighbour left, right, front, or back (~50% seats).',
    copyResistance: 5,
    getUsableSeatNumbers: (row0, eff, type) =>
      getPatternUsableSeatsForBench('CHECKERBOARD', row0, eff, type),
    capacityFn: (rooms, total, ctx) => computePatternCapacity('CHECKERBOARD', rooms, total, ctx),
    generatorFn: (input) =>
      runStructuredPatternGenerator(input, 'CHECKERBOARD', input.options.seed || '')
  },
  {
    id: 'ALTERNATE_BENCH',
    name: 'Alternate Bench',
    description:
      'Every second bench is left empty; students sharing a bench come from different subjects/branches.',
    copyResistance: 4,
    getUsableSeatNumbers: (row0, eff, type) =>
      getPatternUsableSeatsForBench('ALTERNATE_BENCH', row0, eff, type),
    capacityFn: (rooms, total, ctx) =>
      computePatternCapacity('ALTERNATE_BENCH', rooms, total, ctx),
    generatorFn: (input) =>
      runStructuredPatternGenerator(input, 'ALTERNATE_BENCH', input.options.seed || '')
  },
  {
    id: 'DIAGONAL',
    name: 'Diagonal',
    description:
      'Subject sequence shifts by one seat every bench (A B C / C A B / B C A) so identical subjects never sit beside or behind each other.',
    copyResistance: 5,
    getUsableSeatNumbers: (row0, eff, type) =>
      getPatternUsableSeatsForBench('DIAGONAL', row0, eff, type),
    capacityFn: (rooms, total, ctx) => computePatternCapacity('DIAGONAL', rooms, total, ctx),
    generatorFn: (input) =>
      runStructuredPatternGenerator(input, 'DIAGONAL', input.options.seed || '')
  },
  {
    id: 'REVERSE_DIAGONAL',
    name: 'Reverse Diagonal',
    description:
      'Opposite diagonal shift (A B C / B C A / C A B), with optional alternating direction per column block.',
    copyResistance: 5,
    getUsableSeatNumbers: (row0, eff, type) =>
      getPatternUsableSeatsForBench('REVERSE_DIAGONAL', row0, eff, type),
    capacityFn: (rooms, total, ctx) =>
      computePatternCapacity('REVERSE_DIAGONAL', rooms, total, ctx),
    generatorFn: (input) =>
      runStructuredPatternGenerator(input, 'REVERSE_DIAGONAL', input.options.seed || '')
  },
  {
    id: 'RANDOMIZED_CONSTRAINED',
    name: 'Randomized (Constrained)',
    description:
      'Seeded shuffle rejecting same-subject and consecutive reg-no neighbours; saves seed for auditing and falls back to Diagonal if needed.',
    copyResistance: 4,
    getUsableSeatNumbers: (row0, eff, type) =>
      getPatternUsableSeatsForBench('RANDOMIZED_CONSTRAINED', row0, eff, type),
    capacityFn: (rooms, total, ctx) =>
      computePatternCapacity('RANDOMIZED_CONSTRAINED', rooms, total, ctx),
    generatorFn: (input) => runRandomizedConstrainedGenerator(input)
  },
  {
    id: 'MIXED_YEAR_DIAGONAL',
    name: 'Mixed Year + Diagonal',
    description:
      'Interleaves students from different academic years/semesters using the Diagonal shift (requires 2+ years in the exam).',
    copyResistance: 5,
    requiresMultipleYears: true,
    getUsableSeatNumbers: (row0, eff, type) =>
      getPatternUsableSeatsForBench('MIXED_YEAR_DIAGONAL', row0, eff, type),
    capacityFn: (rooms, total, ctx) =>
      computePatternCapacity('MIXED_YEAR_DIAGONAL', rooms, total, ctx),
    generatorFn: (input) =>
      runStructuredPatternGenerator(input, 'MIXED_YEAR_DIAGONAL', input.options.seed || '')
  }
];

export const SEATING_PATTERNS_MAP = new Map<SeatingPatternId, SeatingPatternDefinition>(
  SEATING_PATTERNS_REGISTRY.map((p) => [p.id, p])
);

export function getPatternDefinition(id: SeatingPatternId): SeatingPatternDefinition {
  const def = SEATING_PATTERNS_MAP.get(id);
  if (!def) throw new Error(`Unknown seating pattern: ${id}`);
  return def;
}

export function generateWithSeatingPattern(
  input: PatternGeneratorInput
): PatternGeneratorOutput {
  const def = getPatternDefinition(input.options.patternId);
  return def.generatorFn(input);
}

/**
 * Evaluates all registered patterns for a set of rooms & student count and
 * selects the highest copy-resistance pattern that fits as recommended.
 */
export function compareAllPatterns(
  rooms: PatternRoomInput[],
  totalStudents: number,
  context: {
    subjectMode?: SubjectModeValue;
    distinctYearsCount?: number;
    distinctSubjectsCount?: number;
  } = {}
): {
  patterns: PatternCapacityResult[];
  recommendedPatternId: SeatingPatternId | null;
  anyFits: boolean;
} {
  const patterns = SEATING_PATTERNS_REGISTRY.map((p) =>
    p.capacityFn(rooms, totalStudents, context)
  );

  const fitting = patterns.filter((p) => p.available && p.fitStatus !== 'SHORT');
  // Prefer highest copyResistance; on tie prefer single-subject-friendly Checkerboard if 1 subject, else Diagonal/Mixed Year
  fitting.sort((a, b) => {
    if (b.copyResistance !== a.copyResistance) return b.copyResistance - a.copyResistance;
    if ((context.distinctSubjectsCount ?? 2) <= 1) {
      if (a.patternId === 'CHECKERBOARD') return -1;
      if (b.patternId === 'CHECKERBOARD') return 1;
    }
    // Prefer full-capacity Diagonal over half-capacity Checkerboard when both fit and multi-subject
    return b.spareSeats - a.spareSeats;
  });

  return {
    patterns,
    recommendedPatternId: fitting[0]?.patternId ?? null,
    anyFits: fitting.length > 0
  };
}
