import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { disconnectPrisma, getPrisma } from '../src/db/prisma.js';
import {
  compareAllPatterns,
  computePatternCapacity,
  generateWithSeatingPattern,
  type PatternEngineGroup,
  type PatternRoomInput
} from '../src/domain/seatingPatterns.js';
import type { EngineRoom } from '../src/domain/seatingEngine.js';

const DEFAULT_PRIORITY = {
  floorOrder: 'GROUND_UP' as const,
  benchDirection: 'FRONT_TO_BACK' as const,
  columnOrder: 'LEFT_TO_RIGHT' as const,
  customRoomOrder: []
};

describe('computePatternCapacity unit tests (all 6 patterns, 2-seat, 3-seat, Drawing Hall, empty, shortage)', () => {
  const room2Seat: PatternRoomInput = {
    roomId: 'r2',
    name: 'A-101',
    type: 'NORMAL',
    benchesPerColumn: [6, 6, 6], // 18 benches, 36 physical seats
    studentsPerBench: 2
  };
  const room3Seat: PatternRoomInput = {
    roomId: 'r3',
    name: 'A-102',
    type: 'NORMAL',
    benchesPerColumn: [6, 6, 6], // 18 benches, 54 physical seats
    studentsPerBench: 3
  };
  const drawingHall: PatternRoomInput = {
    roomId: 'dh',
    name: 'DH-01',
    type: 'DRAWING_HALL',
    benchesPerColumn: [6, 6], // 12 benches, 12 physical seats (1/bench)
    studentsPerBench: 1
  };

  it('computes Checkerboard usable seats: 2-seat -> 1/bench (18 seats, 1 invig), 3-seat -> 27 seats, Drawing Hall -> 6 seats', () => {
    const cap2 = computePatternCapacity('CHECKERBOARD', [room2Seat], 18, {
      subjectMode: 'DIFFERENT_SUBJECTS'
    });
    expect(cap2.totalUsableSeats).toBe(18);
    expect(cap2.maxStudentsPerBench).toBe(1);
    expect(cap2.estimatedInvigilators).toBe(1);
    expect(cap2.fitStatus).toBe('TIGHT'); // 0 spare seats (<5%)

    const cap3 = computePatternCapacity('CHECKERBOARD', [room3Seat], 20, {
      subjectMode: 'DIFFERENT_SUBJECTS'
    });
    // Per column of 6 benches: rows 0,2,4 have 2 seats (6) + rows 1,3,5 have 1 seat (3) = 9/col * 3 cols = 27
    expect(cap3.totalUsableSeats).toBe(27);
    expect(cap3.maxStudentsPerBench).toBe(2);
    expect(cap3.estimatedInvigilators).toBe(2);
    expect(cap3.fitStatus).toBe('FITS');

    const capDh = computePatternCapacity('CHECKERBOARD', [drawingHall], 6, {
      subjectMode: 'DIFFERENT_SUBJECTS'
    });
    expect(capDh.totalUsableSeats).toBe(6);
    expect(capDh.maxStudentsPerBench).toBe(1);
    expect(capDh.estimatedInvigilators).toBe(1);
  });

  it('computes Alternate Bench usable seats = ceil(benches/2) * seatsPerBench', () => {
    const oddColRoom: PatternRoomInput = {
      roomId: 'rodd',
      name: 'B-101',
      type: 'NORMAL',
      benchesPerColumn: [5, 7], // ceil(5/2)=3 + ceil(7/2)=4 = 7 usable benches
      studentsPerBench: 3
    };
    const cap = computePatternCapacity('ALTERNATE_BENCH', [oddColRoom], 15, {
      subjectMode: 'DIFFERENT_SUBJECTS'
    });
    expect(cap.totalUsableSeats).toBe(21);
    expect(cap.spareSeats).toBe(6);
    expect(cap.fitStatus).toBe('FITS');
  });

  it('computes 100% usable seats for Diagonal, Reverse Diagonal, Randomized, and Mixed Year + Diagonal', () => {
    for (const pid of [
      'DIAGONAL',
      'REVERSE_DIAGONAL',
      'RANDOMIZED_CONSTRAINED',
      'MIXED_YEAR_DIAGONAL'
    ] as const) {
      const cap = computePatternCapacity(pid, [room3Seat], 40, {
        subjectMode: 'DIFFERENT_SUBJECTS',
        distinctYearsCount: 2
      });
      expect(cap.totalUsableSeats).toBe(54);
      expect(cap.spareSeats).toBe(14);
      expect(cap.fitStatus).toBe('FITS');
      expect(cap.available).toBe(true);
    }

    // Mixed Year + Diagonal unavailable when only 1 academic year exists
    const singleYear = computePatternCapacity('MIXED_YEAR_DIAGONAL', [room3Seat], 40, {
      subjectMode: 'DIFFERENT_SUBJECTS',
      distinctYearsCount: 1
    });
    expect(singleYear.available).toBe(false);
  });

  it('handles empty room (0 students) and shortage cases accurately', () => {
    const empty = computePatternCapacity('DIAGONAL', [room2Seat], 0);
    expect(empty.seatsUsed).toBe(0);
    expect(empty.benchesUsed).toBe(0);
    expect(empty.roomsNeeded).toBe(0);
    expect(empty.estimatedInvigilators).toBe(0);

    const short = computePatternCapacity('CHECKERBOARD', [room2Seat], 30);
    expect(short.fitStatus).toBe('SHORT');
    expect(short.shortageSeats).toBe(12);
    expect(short.extraRoomsNeeded).toBe(1);
    expect(short.fitMessage).toContain('Short by 12 seats');

    const cmp = compareAllPatterns([room2Seat], 30, {
      subjectMode: 'DIFFERENT_SUBJECTS',
      distinctYearsCount: 1,
      distinctSubjectsCount: 3
    });
    expect(cmp.anyFits).toBe(true);
    expect(cmp.recommendedPatternId).toBe('DIAGONAL');
  });
});

describe('Anti-copy pattern generators produce zero adjacent same-subject pairs & deterministic seeded shuffle', () => {
  function makeSampleGroups(): PatternEngineGroup[] {
    const makeStudents = (prefix: string, groupId: string, subjectCode: string, year: number, count: number) =>
      Array.from({ length: count }, (_, i) => ({
        studentId: `${prefix}-${i + 1}`,
        regNo: `${prefix}${String(i + 1).padStart(3, '0')}`,
        examGroupId: groupId,
        subjectCode,
        yearOfStudy: year
      }));

    return [
      {
        groupId: 'g-cs',
        subjectCode: 'CS201',
        yearOfStudy: 2,
        students: makeStudents('24CSE', 'g-cs', 'CS201', 2, 12)
      },
      {
        groupId: 'g-ec',
        subjectCode: 'EC301',
        yearOfStudy: 3,
        students: makeStudents('23ECE', 'g-ec', 'EC301', 3, 12)
      },
      {
        groupId: 'g-me',
        subjectCode: 'ME401',
        yearOfStudy: 4,
        students: makeStudents('22MECH', 'g-me', 'ME401', 4, 12)
      }
    ];
  }

  const sampleRooms: EngineRoom[] = [
    {
      roomId: 'r1',
      name: 'A-102',
      building: 'Main',
      floor: 0,
      type: 'NORMAL',
      benchesPerColumn: [6, 6, 6],
      studentsPerBench: 3,
      priorityOrder: 1
    },
    {
      roomId: 'r2',
      name: 'A-202',
      building: 'Main',
      floor: 1,
      type: 'NORMAL',
      benchesPerColumn: [6, 6, 6],
      studentsPerBench: 3,
      priorityOrder: 2
    }
  ];

  it('produces 0 adjacent same-subject pairs across Diagonal, Reverse Diagonal, Checkerboard, Alternate Bench, and Mixed Year + Diagonal', () => {
    for (const patternId of [
      'CHECKERBOARD',
      'ALTERNATE_BENCH',
      'DIAGONAL',
      'REVERSE_DIAGONAL',
      'MIXED_YEAR_DIAGONAL'
    ] as const) {
      const res = generateWithSeatingPattern({
        subjectMode: 'DIFFERENT_SUBJECTS',
        groups: makeSampleGroups(),
        rooms: sampleRooms,
        priority: DEFAULT_PRIORITY,
        options: { patternId }
      });

      expect(res.unseatedStudents).toHaveLength(0);
      expect(res.allocations).toHaveLength(36);
      expect(res.conflictReport.adjacentSameSubjectPairs).toBe(0);
    }
  });

  it('Randomized (Constrained) with the same seed twice produces the exact same plan and 0 adjacent conflicts', () => {
    const run1 = generateWithSeatingPattern({
      subjectMode: 'DIFFERENT_SUBJECTS',
      groups: makeSampleGroups(),
      rooms: sampleRooms,
      priority: DEFAULT_PRIORITY,
      options: { patternId: 'RANDOMIZED_CONSTRAINED', seed: 'audit-seed-2026' }
    });
    const run2 = generateWithSeatingPattern({
      subjectMode: 'DIFFERENT_SUBJECTS',
      groups: makeSampleGroups(),
      rooms: sampleRooms,
      priority: DEFAULT_PRIORITY,
      options: { patternId: 'RANDOMIZED_CONSTRAINED', seed: 'audit-seed-2026' }
    });

    expect(run1.unseatedStudents).toHaveLength(0);
    expect(run1.conflictReport.adjacentSameSubjectPairs).toBe(0);
    expect(run1.allocations).toEqual(run2.allocations);
  });
});

describe('Seating Pattern API integration (/pattern-preview and /plans/generate)', () => {
  let app: FastifyInstance;
  let examCellToken: string;
  let examId: string | null = null;

  beforeAll(async () => {
    app = buildApp();
    await app.ready();
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: {
        email: 'examcell@smartseat.edu',
        password: process.env.SEED_DEMO_PASSWORD || 'SmartSeat@123'
      }
    });
    examCellToken = res.json().token as string;
  });

  afterAll(async () => {
    const prisma = getPrisma();
    if (examId) {
      await prisma.exam.delete({ where: { id: examId } }).catch(() => {});
    }
    await app.close();
    await disconnectPrisma();
  });

  it('returns live pattern comparison and stores patternConfig + conflictReport on generated plan', async () => {
    const prisma = getPrisma();
    const year = await prisma.academicYear.findFirstOrThrow({ where: { isActive: true } });
    const branches = await prisma.branch.findMany({
      where: { academicYearId: year.id },
      include: { sections: true }
    });
    const cse = branches.find((b) => b.code === 'CSE')!;
    const ece = branches.find((b) => b.code === 'ECE')!;
    const rooms = await prisma.classroom.findMany({
      where: { name: { in: ['A-101', 'A-102', 'B-101'] } }
    });

    const examRes = await app.inject({
      method: 'POST',
      url: '/api/exams',
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: {
        academicYearId: year.id,
        name: 'Pattern API Integration Test',
        type: 'MID2',
        date: '2027-01-20',
        session: 'AN',
        startTime: '14:00',
        endTime: '16:00',
        groups: [
          {
            branchId: cse.id,
            yearOfStudy: 2,
            sectionIds: cse.sections.filter((s) => s.yearOfStudy === 2).map((s) => s.id),
            subjectCode: 'CS210',
            subjectName: 'Algorithms'
          },
          {
            branchId: ece.id,
            yearOfStudy: 3,
            sectionIds: ece.sections.filter((s) => s.yearOfStudy === 3).map((s) => s.id),
            subjectCode: 'EC310',
            subjectName: 'Microprocessors'
          }
        ]
      }
    });
    expect(examRes.statusCode).toBe(201);
    examId = examRes.json().exam.id as string;

    const previewRes = await app.inject({
      method: 'POST',
      url: `/api/exams/${examId}/pattern-preview`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: { roomIds: rooms.map((r) => r.id) }
    });
    expect(previewRes.statusCode).toBe(200);
    expect(previewRes.json().patterns).toHaveLength(6);
    expect(previewRes.json().anyFits).toBe(true);

    await app.inject({
      method: 'PUT',
      url: `/api/exams/${examId}/rooms`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: {
        rooms: rooms.map((r) => ({ roomId: r.id })),
        priority: DEFAULT_PRIORITY
      }
    });

    const genRes = await app.inject({
      method: 'POST',
      url: `/api/exams/${examId}/plans/generate`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: {
        patternId: 'DIAGONAL',
        regNoGapEnabled: true,
        regNoGapThreshold: 10,
        regNoMinSeatDistance: 3
      }
    });
    expect(genRes.statusCode).toBe(201);
    expect(genRes.json().patternConfig.patternId).toBe('DIAGONAL');
    expect(genRes.json().conflictReport).toBeTruthy();

    const planId = genRes.json().plan.id as string;
    const overviewRes = await app.inject({
      method: 'GET',
      url: `/api/plans/${planId}/overview`,
      headers: { authorization: `Bearer ${examCellToken}` }
    });
    expect(overviewRes.statusCode).toBe(200);
    expect(overviewRes.json().plan.patternConfig.patternName).toBe('Diagonal');
  });
});
