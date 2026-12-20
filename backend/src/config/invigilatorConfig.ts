/**
 * Centralized configuration for required invigilators per room based on
 * seating density (actual max students seated on a bench in that room).
 *
 * Update INVIGILATORS_BY_BENCH_DENSITY or MAX_INVIGILATORS_PER_ROOM here
 * to adjust policy across the entire backend.
 */
export const INVIGILATORS_BY_BENCH_DENSITY: Record<number, number> = {
  1: 1,
  2: 2,
  3: 2
};

export const MAX_INVIGILATORS_PER_ROOM = 4;

export type InvigilatorRoleType = 'CHIEF_INVIGILATOR' | 'INVIGILATOR';

export function getInvigilatorSlotRole(slotNo: number): InvigilatorRoleType {
  return slotNo === 1 ? 'CHIEF_INVIGILATOR' : 'INVIGILATOR';
}

export function formatInvigilatorRole(role: string): string {
  return role === 'CHIEF_INVIGILATOR' ? 'Chief Invigilator' : 'Invigilator';
}

export interface RequiredInvigilatorsInput {
  roomType: 'NORMAL' | 'DRAWING_HALL' | 'SEMINAR_HALL';
  /**
   * Actual maximum number of students seated on any single bench in this room
   * from the generated seating plan. Pass null/undefined before a plan exists.
   */
  actualMaxPerBench?: number | null;
  /**
   * Total students seated in this room in the generated plan.
   * When explicitly 0 (empty room in a generated plan), 0 invigilators are required.
   */
  seatedCount?: number | null;
  /**
   * Fallback effective students/bench (used before a plan is generated).
   */
  effectivePerBench: number;
}

export interface RequiredInvigilatorsResult {
  required: number;
  maxAllowed: number;
  densityUsed: number;
  reason: string;
}

export function calculateRequiredInvigilators(
  input: RequiredInvigilatorsInput
): RequiredInvigilatorsResult {
  // Edge case: a room with 0 students seated in a generated plan needs 0 invigilators
  if (input.seatedCount !== null && input.seatedCount !== undefined && input.seatedCount === 0) {
    return {
      required: 0,
      maxAllowed: MAX_INVIGILATORS_PER_ROOM,
      densityUsed: 0,
      reason: '0 required (empty room — 0 students seated)'
    };
  }

  // Drawing Hall is always 1 student/bench -> 1 invigilator
  if (input.roomType === 'DRAWING_HALL') {
    const req = INVIGILATORS_BY_BENCH_DENSITY[1] ?? 1;
    return {
      required: req,
      maxAllowed: MAX_INVIGILATORS_PER_ROOM,
      densityUsed: 1,
      reason: `${req} required (1 student/bench – Drawing Hall)`
    };
  }

  // Prefer actual max seated per bench from the generated plan; otherwise fall back to effectivePerBench
  const density =
    input.actualMaxPerBench !== null &&
    input.actualMaxPerBench !== undefined &&
    input.actualMaxPerBench > 0
      ? input.actualMaxPerBench
      : Math.max(1, input.effectivePerBench);

  const mapped =
    INVIGILATORS_BY_BENCH_DENSITY[density] ??
    (density <= 1 ? 1 : INVIGILATORS_BY_BENCH_DENSITY[3] ?? 2);

  const required = Math.min(mapped, MAX_INVIGILATORS_PER_ROOM);
  const unit = density === 1 ? '1 student/bench' : `${density} students/bench`;

  return {
    required,
    maxAllowed: MAX_INVIGILATORS_PER_ROOM,
    densityUsed: density,
    reason: `${required} required (${unit})`
  };
}

/**
 * Computes actual max students per bench and total seated students per roomId
 * from a list of allocations.
 */
export function computeActualRoomDensities(
  allocations: Array<{ roomId: string; columnNo: number; benchNo: number }>
): Map<string, { seatedCount: number; maxPerBench: number }> {
  const benchCounts = new Map<string, Map<string, number>>();
  const roomTotals = new Map<string, number>();

  for (const a of allocations) {
    roomTotals.set(a.roomId, (roomTotals.get(a.roomId) ?? 0) + 1);
    let benches = benchCounts.get(a.roomId);
    if (!benches) {
      benches = new Map<string, number>();
      benchCounts.set(a.roomId, benches);
    }
    const key = `${a.columnNo}:${a.benchNo}`;
    benches.set(key, (benches.get(key) ?? 0) + 1);
  }

  const result = new Map<string, { seatedCount: number; maxPerBench: number }>();
  for (const [roomId, seatedCount] of roomTotals.entries()) {
    const benches = benchCounts.get(roomId);
    let maxPerBench = 0;
    if (benches) {
      for (const cnt of benches.values()) {
        if (cnt > maxPerBench) maxPerBench = cnt;
      }
    }
    result.set(roomId, { seatedCount, maxPerBench });
  }
  return result;
}
