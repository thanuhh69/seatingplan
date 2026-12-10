import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  generateSeatingInMemory,
  type EngineGroup,
  type EngineRoom
} from '../src/domain/seatingEngine.js';
import { validateSeatingPlan } from '../src/domain/seatingValidator.js';
import { buildApp } from '../src/app.js';
import { disconnectPrisma, getPrisma } from '../src/db/prisma.js';

function makeStudents(groupId: string, subjectCode: string, prefix: string, count: number) {
  return Array.from({ length: count }, (_, i) => {
    const regNo = `${prefix}${String(i + 1).padStart(4, '0')}`;
    return {
      studentId: `${groupId}-${regNo}`,
      regNo,
      examGroupId: groupId,
      subjectCode
    };
  });
}

describe('Seating engine pure unit tests (Phase 4)', () => {
  it('seats SAME_SUBJECT at 2 per bench across unequal columns and respects BACK_TO_FRONT + RIGHT_TO_LEFT', () => {
    const students = makeStudents('g1', 'CS301', '23CSE', 30);
    const room: EngineRoom = {
      roomId: 'r1',
      name: 'A-101',
      building: 'Main',
      floor: 0,
      type: 'NORMAL',
      benchesPerColumn: [6, 5, 7], // 18 benches, 3/bench physical -> capped to 2/bench for SAME_SUBJECT = 36 seats
      studentsPerBench: 3,
      priorityOrder: 1
    };

    const result = generateSeatingInMemory({
      subjectMode: 'SAME_SUBJECT',
      groups: [{ groupId: 'g1', subjectCode: 'CS301', students }],
      rooms: [room],
      priority: {
        floorOrder: 'GROUND_UP',
        benchDirection: 'BACK_TO_FRONT',
        columnOrder: 'RIGHT_TO_LEFT',
        customRoomOrder: []
      }
    });

    expect(result.unseatedStudents).toHaveLength(0);
    expect(result.allocations).toHaveLength(30);

    // First student should be placed at rightmost column (3), back bench (7), seat 1
    expect(result.allocations[0]).toMatchObject({
      regNo: '23CSE0001',
      columnNo: 3,
      benchNo: 7,
      seatNo: 1
    });
    expect(result.allocations[1]).toMatchObject({
      regNo: '23CSE0002',
      columnNo: 3,
      benchNo: 7,
      seatNo: 2
    });
    // Next bench is column 3, bench 6 (never 3 per bench in SAME_SUBJECT)
    expect(result.allocations[2]).toMatchObject({
      regNo: '23CSE0003',
      columnNo: 3,
      benchNo: 6,
      seatNo: 1
    });

    const validation = validateSeatingPlan({
      subjectMode: 'SAME_SUBJECT',
      eligibleStudentIds: students.map((s) => s.studentId),
      detainedStudentIds: [],
      rooms: [{ ...room, capacity: 18 * 3 }],
      blockedBenches: [],
      roomConflicts: [],
      allocations: result.allocations
    });
    expect(validation.valid).toBe(true);
  });

  it('seats mixed-year DIFFERENT_SUBJECTS at 3 per bench alternating and gracefully handles short groups', () => {
    // 3 unequal groups: 20, 12, 5 students => total 37 students
    // First 5 benches get 3 students (1 from each), next 7 benches get 2 students, last 8 benches get 1 student => 20 benches needed
    const g1 = makeStudents('g-cse2', 'CS201', '24CSE', 20);
    const g2 = makeStudents('g-ece3', 'EC301', '23ECE', 12);
    const g3 = makeStudents('g-mech4', 'ME401', '22MECH', 5);

    const room: EngineRoom = {
      roomId: 'r1',
      name: 'A-102',
      building: 'Main',
      floor: 0,
      type: 'NORMAL',
      benchesPerColumn: [8, 7, 7], // 22 benches >= 20 needed
      studentsPerBench: 3,
      priorityOrder: 1
    };

    const result = generateSeatingInMemory({
      subjectMode: 'DIFFERENT_SUBJECTS',
      groups: [
        { groupId: 'g-cse2', subjectCode: 'CS201', students: g1 },
        { groupId: 'g-ece3', subjectCode: 'EC301', students: g2 },
        { groupId: 'g-mech4', subjectCode: 'ME401', students: g3 }
      ],
      rooms: [room],
      priority: {
        floorOrder: 'GROUND_UP',
        benchDirection: 'FRONT_TO_BACK',
        columnOrder: 'LEFT_TO_RIGHT',
        customRoomOrder: []
      }
    });

    expect(result.unseatedStudents).toHaveLength(0);
    expect(result.allocations).toHaveLength(37);

    // Ascending regNo within each group
    for (const grpId of ['g-cse2', 'g-ece3', 'g-mech4']) {
      const regNos = result.allocations
        .filter((a) => a.examGroupId === grpId)
        .map((a) => a.regNo);
      expect(regNos).toEqual([...regNos].sort());
    }

    // Validator passes all 6 checks (including alternating distinct subjects on every bench!)
    const validation = validateSeatingPlan({
      subjectMode: 'DIFFERENT_SUBJECTS',
      eligibleStudentIds: [...g1, ...g2, ...g3].map((s) => s.studentId),
      detainedStudentIds: [],
      rooms: [{ ...room, capacity: 22 * 3 }],
      blockedBenches: [],
      roomConflicts: [],
      allocations: result.allocations
    });
    expect(validation.valid).toBe(true);
  });

  it('enforces DRAWING_HALL = 1 per bench and skips blocked benches', () => {
    const g1 = makeStudents('g1', 'CS201', '24CSE', 8);
    const g2 = makeStudents('g2', 'EC301', '23ECE', 6);
    const dh: EngineRoom = {
      roomId: 'dh1',
      name: 'DH-01',
      building: 'Workshop',
      floor: 0,
      type: 'DRAWING_HALL',
      benchesPerColumn: [8, 8], // 16 benches, 2 blocked -> 14 usable = exact match
      studentsPerBench: 1,
      priorityOrder: 1
    };
    const blocked = [
      { roomId: 'dh1', columnNo: 1, benchNo: 1 },
      { roomId: 'dh1', columnNo: 2, benchNo: 4 }
    ];

    const result = generateSeatingInMemory({
      subjectMode: 'DIFFERENT_SUBJECTS',
      groups: [
        { groupId: 'g1', subjectCode: 'CS201', students: g1 },
        { groupId: 'g2', subjectCode: 'EC301', students: g2 }
      ],
      rooms: [dh],
      priority: {
        floorOrder: 'GROUND_UP',
        benchDirection: 'FRONT_TO_BACK',
        columnOrder: 'LEFT_TO_RIGHT',
        customRoomOrder: []
      },
      blockedBenches: blocked
    });

    expect(result.unseatedStudents).toHaveLength(0);
    expect(result.allocations).toHaveLength(14);
    // Every bench has seatNo === 1 and neither blocked bench appears
    expect(result.allocations.every((a) => a.seatNo === 1)).toBe(true);
    expect(
      result.allocations.some((a) => a.columnNo === 1 && a.benchNo === 1)
    ).toBe(false);
    expect(
      result.allocations.some((a) => a.columnNo === 2 && a.benchNo === 4)
    ).toBe(false);

    const validation = validateSeatingPlan({
      subjectMode: 'DIFFERENT_SUBJECTS',
      eligibleStudentIds: [...g1, ...g2].map((s) => s.studentId),
      detainedStudentIds: ['detained-1'],
      rooms: [{ ...dh, capacity: 16 }],
      blockedBenches: blocked,
      roomConflicts: [],
      allocations: result.allocations
    });
    expect(validation.valid).toBe(true);
  });

  it('validator catches all 6 mandatory rule violations', () => {
    const report = validateSeatingPlan({
      subjectMode: 'DIFFERENT_SUBJECTS',
      eligibleStudentIds: ['s1', 's2', 's3'],
      detainedStudentIds: ['det1'],
      rooms: [
        {
          roomId: 'r1',
          name: 'A-101',
          type: 'NORMAL',
          benchesPerColumn: [2, 2],
          studentsPerBench: 2,
          capacity: 4
        }
      ],
      blockedBenches: [{ roomId: 'r1', columnNo: 1, benchNo: 2 }],
      roomConflicts: [{ roomId: 'r1', roomName: 'A-101', conflictingExamName: 'Other Exam' }],
      allocations: [
        // s1 duplicated + same subject on bench C1-B1 + exceeds capacity (3 > 2)
        { studentId: 's1', examGroupId: 'g1', subjectCode: 'CS101', roomId: 'r1', columnNo: 1, benchNo: 1, seatNo: 1 },
        { studentId: 's1', examGroupId: 'g1', subjectCode: 'CS101', roomId: 'r1', columnNo: 1, benchNo: 1, seatNo: 2 },
        { studentId: 's2', examGroupId: 'g2', subjectCode: 'EC101', roomId: 'r1', columnNo: 1, benchNo: 1, seatNo: 3 },
        // detained student on blocked bench C1-B2
        { studentId: 'det1', examGroupId: 'g1', subjectCode: 'CS101', roomId: 'r1', columnNo: 1, benchNo: 2, seatNo: 1 }
      ]
    });

    expect(report.valid).toBe(false);
    expect(report.checks.every((c) => !c.passed)).toBe(true);
  });

  it('PERFORMANCE: generates and validates 1,000 students across 25 rooms in well under 3 seconds', () => {
    const groups: EngineGroup[] = [
      { groupId: 'g1', subjectCode: 'CS301', students: makeStudents('g1', 'CS301', '23CSE', 340) },
      { groupId: 'g2', subjectCode: 'EC301', students: makeStudents('g2', 'EC301', '23ECE', 330) },
      { groupId: 'g3', subjectCode: 'ME301', students: makeStudents('g3', 'ME301', '23MECH', 330) }
    ];

    const rooms: EngineRoom[] = Array.from({ length: 25 }, (_, i) => ({
      roomId: `room-${i + 1}`,
      name: `R-${101 + i}`,
      building: i < 12 ? 'Main Block' : 'Science Block',
      floor: i % 4,
      type: i === 24 ? 'DRAWING_HALL' : 'NORMAL',
      benchesPerColumn: i === 24 ? [10, 8, 10] : [6, 5, 7], // 18 benches * 3 = 54 seats each
      studentsPerBench: i === 24 ? 1 : 3,
      priorityOrder: i + 1
    }));

    const start = performance.now();
    const result = generateSeatingInMemory({
      subjectMode: 'DIFFERENT_SUBJECTS',
      groups,
      rooms,
      priority: {
        floorOrder: 'GROUND_UP',
        benchDirection: 'FRONT_TO_BACK',
        columnOrder: 'LEFT_TO_RIGHT',
        customRoomOrder: []
      }
    });

    const validation = validateSeatingPlan({
      subjectMode: 'DIFFERENT_SUBJECTS',
      eligibleStudentIds: groups.flatMap((g) => g.students.map((s) => s.studentId)),
      detainedStudentIds: [],
      rooms: rooms.map((r) => ({
        ...r,
        capacity: r.benchesPerColumn.reduce((a, b) => a + b, 0) * r.studentsPerBench
      })),
      blockedBenches: [],
      roomConflicts: [],
      allocations: result.allocations
    });
    const elapsedMs = performance.now() - start;

    expect(result.allocations).toHaveLength(1000);
    expect(result.unseatedStudents).toHaveLength(0);
    expect(validation.valid).toBe(true);
    expect(elapsedMs).toBeLessThan(3000);
  });
});

describe('Phase 4 Transactional Plan Generation API', () => {
  let app: FastifyInstance;
  let examCellToken: string;
  let createdExamId: string | null = null;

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
    if (createdExamId) {
      await prisma.exam.delete({ where: { id: createdExamId } }).catch(() => {});
    }
    await app.close();
    await disconnectPrisma();
  });

  it('generates versioned seating plans in a single bulk transaction without mutating previous versions', async () => {
    const prisma = getPrisma();
    const year = await prisma.academicYear.findFirstOrThrow({ where: { isActive: true } });
    const branches = await prisma.branch.findMany({
      where: { academicYearId: year.id },
      include: { sections: true }
    });
    const cse = branches.find((b) => b.code === 'CSE')!;
    const ece = branches.find((b) => b.code === 'ECE')!;
    const mech = branches.find((b) => b.code === 'MECH')!;
    const rooms = await prisma.classroom.findMany({ orderBy: { name: 'asc' } });

    const examRes = await app.inject({
      method: 'POST',
      url: '/api/exams',
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: {
        academicYearId: year.id,
        name: 'Phase 4 Transactional Gen Test',
        type: 'SEMESTER',
        date: '2026-12-05',
        session: 'AN',
        startTime: '14:00',
        endTime: '17:00',
        groups: [
          {
            branchId: cse.id,
            yearOfStudy: 2,
            sectionIds: cse.sections.filter((s) => s.yearOfStudy === 2).map((s) => s.id),
            subjectCode: 'CS201',
            subjectName: 'DSA'
          },
          {
            branchId: ece.id,
            yearOfStudy: 3,
            sectionIds: ece.sections.filter((s) => s.yearOfStudy === 3).map((s) => s.id),
            subjectCode: 'EC301',
            subjectName: 'DSP'
          },
          {
            branchId: mech.id,
            yearOfStudy: 4,
            sectionIds: mech.sections.filter((s) => s.yearOfStudy === 4).map((s) => s.id),
            subjectCode: 'ME401',
            subjectName: 'CAD'
          }
        ]
      }
    });
    expect(examRes.statusCode).toBe(201);
    createdExamId = examRes.json().exam.id;

    // Select 3 rooms (A-102: 20 benches, A-202: 22 benches, DH-01: 36 benches)
    const chosen = rooms.filter((r) => ['A-102', 'A-202', 'DH-01'].includes(r.name));
    await app.inject({
      method: 'PUT',
      url: `/api/exams/${createdExamId}/rooms`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: {
        rooms: chosen.map((r) => ({ roomId: r.id })),
        priority: {
          floorOrder: 'GROUND_UP',
          benchDirection: 'FRONT_TO_BACK',
          columnOrder: 'LEFT_TO_RIGHT',
          customRoomOrder: []
        }
      }
    });

    // Generate Version 1
    const gen1 = await app.inject({
      method: 'POST',
      url: `/api/exams/${createdExamId}/plans/generate`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: {}
    });
    expect(gen1.statusCode).toBe(201);
    const body1 = gen1.json();
    expect(body1.plan.version).toBe(1);
    expect(body1.unseatedCount).toBe(0);
    expect(body1.validation.valid).toBe(true);
    expect(body1.allocatedCount).toBe(98); // 34+33+33 = 100 minus 2 detained (24CSE005, 22MECH021)

    // Regenerate -> creates Version 2 without touching Version 1
    const gen2 = await app.inject({
      method: 'POST',
      url: `/api/exams/${createdExamId}/plans/generate`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: {
        priority: {
          floorOrder: 'TOP_DOWN',
          benchDirection: 'BACK_TO_FRONT',
          columnOrder: 'RIGHT_TO_LEFT',
          customRoomOrder: []
        }
      }
    });
    expect(gen2.statusCode).toBe(201);
    expect(gen2.json().plan.version).toBe(2);
    expect(gen2.json().validation.valid).toBe(true);

    const v1Count = await prisma.allocation.count({ where: { planId: body1.plan.id } });
    expect(v1Count).toBe(98);
  });
});
