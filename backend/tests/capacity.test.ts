import { describe, it, expect } from 'vitest';
import {
  calculateClassroomCapacity,
  calculateEffectiveRoomCapacity
} from '../src/domain/capacity.js';

describe('Classroom capacity calculation', () => {
  it('calculates unequal columns for NORMAL room with 2 per bench (6, 5, 7 => 18 benches, 36 seats)', () => {
    const result = calculateClassroomCapacity({
      type: 'NORMAL',
      benchesPerColumn: [6, 5, 7],
      studentsPerBench: 2
    });

    expect(result).toEqual({
      numColumns: 3,
      totalBenches: 18,
      studentsPerBench: 2,
      physicalCapacity: 36
    });
  });

  it('calculates unequal columns for NORMAL room with 3 per bench', () => {
    const result = calculateClassroomCapacity({
      type: 'NORMAL',
      benchesPerColumn: [8, 7, 8, 6],
      studentsPerBench: 3
    });

    expect(result).toEqual({
      numColumns: 4,
      totalBenches: 29,
      studentsPerBench: 3,
      physicalCapacity: 87
    });
  });

  it('calculates DRAWING_HALL capacity with 1 student per bench', () => {
    const result = calculateClassroomCapacity({
      type: 'DRAWING_HALL',
      benchesPerColumn: [10, 8, 10, 8],
      studentsPerBench: 1
    });

    expect(result).toEqual({
      numColumns: 4,
      totalBenches: 36,
      studentsPerBench: 1,
      physicalCapacity: 36
    });
  });

  it('calculates large SEMINAR_HALL capacity with higher columns, rows, and configurable students per bench', () => {
    const result = calculateClassroomCapacity({
      type: 'SEMINAR_HALL',
      benchesPerColumn: [12, 12, 12, 12, 12, 12],
      studentsPerBench: 4
    });

    expect(result).toEqual({
      numColumns: 6,
      totalBenches: 72,
      studentsPerBench: 4,
      physicalCapacity: 288
    });
  });

  it('rejects DRAWING_HALL with studentsPerBench > 1', () => {
    expect(() =>
      calculateClassroomCapacity({
        type: 'DRAWING_HALL',
        benchesPerColumn: [6, 6],
        studentsPerBench: 2
      })
    ).toThrow(/DRAWING_HALL/);
  });

  it('rejects NORMAL room with studentsPerBench = 1 or > 3', () => {
    expect(() =>
      calculateClassroomCapacity({
        type: 'NORMAL',
        benchesPerColumn: [6, 6],
        studentsPerBench: 1
      })
    ).toThrow(/NORMAL/);

    expect(() =>
      calculateClassroomCapacity({
        type: 'NORMAL',
        benchesPerColumn: [6, 6],
        studentsPerBench: 4
      })
    ).toThrow();
  });

  it('rejects empty columns or zero/negative benches in a column', () => {
    expect(() =>
      calculateClassroomCapacity({
        type: 'NORMAL',
        benchesPerColumn: [],
        studentsPerBench: 2
      })
    ).toThrow();

    expect(() =>
      calculateClassroomCapacity({
        type: 'NORMAL',
        benchesPerColumn: [5, 0, 5],
        studentsPerBench: 2
      })
    ).toThrow();

    expect(() =>
      calculateClassroomCapacity({
        type: 'NORMAL',
        benchesPerColumn: [5, -2],
        studentsPerBench: 2
      })
    ).toThrow();
  });
});

describe('Effective room capacity calculation', () => {
  it('caps a 3-per-bench NORMAL room to 2 per bench under SAME_SUBJECT', () => {
    const result = calculateEffectiveRoomCapacity({
      type: 'NORMAL',
      benchesPerColumn: [6, 5, 7],
      studentsPerBench: 3,
      subjectMode: 'SAME_SUBJECT',
      blockedBenchesCount: 2
    });

    expect(result.totalBenches).toBe(18);
    expect(result.physicalCapacity).toBe(54);
    expect(result.usableBenches).toBe(16);
    expect(result.effectivePerBench).toBe(2);
    expect(result.effectiveCapacity).toBe(32);
  });

  it('uses full 3 per bench for 3-per-bench NORMAL room under DIFFERENT_SUBJECTS', () => {
    const result = calculateEffectiveRoomCapacity({
      type: 'NORMAL',
      benchesPerColumn: [6, 5, 7],
      studentsPerBench: 3,
      subjectMode: 'DIFFERENT_SUBJECTS',
      blockedBenchesCount: 1
    });

    expect(result.usableBenches).toBe(17);
    expect(result.effectivePerBench).toBe(3);
    expect(result.effectiveCapacity).toBe(51);
  });

  it('respects physical 2-per-bench limit even under DIFFERENT_SUBJECTS', () => {
    const result = calculateEffectiveRoomCapacity({
      type: 'NORMAL',
      benchesPerColumn: [6, 5, 7],
      studentsPerBench: 2,
      subjectMode: 'DIFFERENT_SUBJECTS'
    });

    expect(result.effectivePerBench).toBe(2);
    expect(result.effectiveCapacity).toBe(36);
  });

  it('always keeps DRAWING_HALL at 1 per bench regardless of subject mode', () => {
    const same = calculateEffectiveRoomCapacity({
      type: 'DRAWING_HALL',
      benchesPerColumn: [10, 9, 10],
      studentsPerBench: 1,
      subjectMode: 'SAME_SUBJECT',
      blockedBenchesCount: 3
    });
    const diff = calculateEffectiveRoomCapacity({
      type: 'DRAWING_HALL',
      benchesPerColumn: [10, 9, 10],
      studentsPerBench: 1,
      subjectMode: 'DIFFERENT_SUBJECTS',
      blockedBenchesCount: 3
    });

    expect(same.effectivePerBench).toBe(1);
    expect(same.effectiveCapacity).toBe(26);
    expect(diff.effectivePerBench).toBe(1);
    expect(diff.effectiveCapacity).toBe(26);
  });

  it('throws when blockedBenchesCount exceeds totalBenches or is negative', () => {
    expect(() =>
      calculateEffectiveRoomCapacity({
        type: 'NORMAL',
        benchesPerColumn: [4, 4],
        studentsPerBench: 2,
        subjectMode: 'SAME_SUBJECT',
        blockedBenchesCount: 9
      })
    ).toThrow(/exceed/);

    expect(() =>
      calculateEffectiveRoomCapacity({
        type: 'NORMAL',
        benchesPerColumn: [4, 4],
        studentsPerBench: 2,
        subjectMode: 'SAME_SUBJECT',
        blockedBenchesCount: -1
      })
    ).toThrow(/non-negative/);
  });
});
