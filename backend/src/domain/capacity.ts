import { z } from 'zod';

export type ClassroomTypeValue = 'NORMAL' | 'DRAWING_HALL' | 'SEMINAR_HALL';
export type SubjectModeValue = 'SAME_SUBJECT' | 'DIFFERENT_SUBJECTS';

export const classroomConfigSchema = z
  .object({
    type: z.enum(['NORMAL', 'DRAWING_HALL', 'SEMINAR_HALL']),
    benchesPerColumn: z
      .array(z.number().int().positive('Each column must have at least 1 bench').max(100, 'At most 100 benches per column are allowed'))
      .min(1, 'At least 1 bench column is required')
      .max(40, 'At most 40 bench columns are allowed'),
    studentsPerBench: z.number().int().min(1).max(6)
  })
  .superRefine((val, ctx) => {
    if (val.type === 'DRAWING_HALL' && val.studentsPerBench !== 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['studentsPerBench'],
        message: 'DRAWING_HALL classrooms must always have exactly 1 student per bench'
      });
    }
    if (val.type === 'NORMAL' && val.studentsPerBench !== 2 && val.studentsPerBench !== 3) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['studentsPerBench'],
        message: 'NORMAL classrooms must have 2 or 3 students per bench'
      });
    }
  });

export interface ClassroomCapacityInput {
  type: ClassroomTypeValue;
  benchesPerColumn: number[];
  studentsPerBench: number;
}

export interface ClassroomCapacityResult {
  numColumns: number;
  totalBenches: number;
  studentsPerBench: number;
  physicalCapacity: number;
}

/**
 * Pure domain calculation for classroom bench counts and physical seat capacity.
 * - Normal rooms allow 2 or 3 students per bench.
 * - Drawing halls always enforce 1 student per bench.
 * - Unequal columns are summed directly (e.g., [6, 5, 7] => 18 benches).
 */
export function calculateClassroomCapacity(
  input: ClassroomCapacityInput
): ClassroomCapacityResult {
  const parsed = classroomConfigSchema.parse(input);
  const totalBenches = parsed.benchesPerColumn.reduce((sum, count) => sum + count, 0);
  const effectiveStudentsPerBench =
    parsed.type === 'DRAWING_HALL' ? 1 : parsed.studentsPerBench;

  return {
    numColumns: parsed.benchesPerColumn.length,
    totalBenches,
    studentsPerBench: effectiveStudentsPerBench,
    physicalCapacity: totalBenches * effectiveStudentsPerBench
  };
}

export interface EffectiveRoomCapacityInput extends ClassroomCapacityInput {
  subjectMode: SubjectModeValue;
  blockedBenchesCount?: number;
}

export interface EffectiveRoomCapacityResult extends ClassroomCapacityResult {
  blockedBenches: number;
  usableBenches: number;
  effectivePerBench: number;
  effectiveCapacity: number;
}

/**
 * Computes effective exam capacity for a classroom under a given subject mode
 * and optional blocked benches count:
 * - DRAWING_HALL: always 1 per bench regardless of subject mode.
 * - SAME_SUBJECT: min(room.studentsPerBench, 2) per bench (rule: 2 per bench).
 * - DIFFERENT_SUBJECTS: min(room.studentsPerBench, 3) per bench (rule: up to 3 per bench).
 */
export function calculateEffectiveRoomCapacity(
  input: EffectiveRoomCapacityInput
): EffectiveRoomCapacityResult {
  const base = calculateClassroomCapacity(input);
  const blockedBenches = input.blockedBenchesCount ?? 0;

  if (!Number.isInteger(blockedBenches) || blockedBenches < 0) {
    throw new Error('blockedBenchesCount must be a non-negative integer');
  }
  if (blockedBenches > base.totalBenches) {
    throw new Error('blockedBenchesCount cannot exceed totalBenches');
  }

  const usableBenches = base.totalBenches - blockedBenches;
  let effectivePerBench: number;
  if (input.type === 'DRAWING_HALL') {
    effectivePerBench = 1;
  } else if (input.subjectMode === 'SAME_SUBJECT') {
    effectivePerBench = Math.min(base.studentsPerBench, 2);
  } else {
    effectivePerBench = Math.min(base.studentsPerBench, 3);
  }

  return {
    ...base,
    blockedBenches,
    usableBenches,
    effectivePerBench,
    effectiveCapacity: usableBenches * effectivePerBench
  };
}
