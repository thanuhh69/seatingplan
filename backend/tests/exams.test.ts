import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { disconnectPrisma, getPrisma } from '../src/db/prisma.js';
import { detectSubjectMode, sortRoomsByPriority } from '../src/domain/examRules.js';

describe('Exam rules unit tests', () => {
  it('detects SAME_SUBJECT vs DIFFERENT_SUBJECTS case-insensitively', () => {
    expect(detectSubjectMode([{ subjectCode: 'cs301' }, { subjectCode: 'CS301' }])).toBe(
      'SAME_SUBJECT'
    );
    expect(detectSubjectMode([{ subjectCode: 'CS301' }, { subjectCode: 'EC302' }])).toBe(
      'DIFFERENT_SUBJECTS'
    );
  });

  it('sorts rooms by GROUND_UP, TOP_DOWN, and CUSTOM order', () => {
    const rooms = [
      { id: 'r1', name: 'B-301', building: 'Science', floor: 2 },
      { id: 'r2', name: 'A-101', building: 'Main', floor: 0 },
      { id: 'r3', name: 'A-201', building: 'Main', floor: 1 }
    ];

    expect(
      sortRoomsByPriority(rooms, {
        floorOrder: 'GROUND_UP',
        benchDirection: 'FRONT_TO_BACK',
        columnOrder: 'LEFT_TO_RIGHT',
        customRoomOrder: []
      }).map((r) => r.name)
    ).toEqual(['A-101', 'A-201', 'B-301']);

    expect(
      sortRoomsByPriority(rooms, {
        floorOrder: 'TOP_DOWN',
        benchDirection: 'FRONT_TO_BACK',
        columnOrder: 'LEFT_TO_RIGHT',
        customRoomOrder: []
      }).map((r) => r.name)
    ).toEqual(['B-301', 'A-201', 'A-101']);

    expect(
      sortRoomsByPriority(rooms, {
        floorOrder: 'CUSTOM',
        benchDirection: 'FRONT_TO_BACK',
        columnOrder: 'LEFT_TO_RIGHT',
        customRoomOrder: ['r3', 'r1', 'r2']
      }).map((r) => r.name)
    ).toEqual(['A-201', 'B-301', 'A-101']);
  });
});

describe('Phase 3 Exam Creation, Eligibility, Conflicts & Priority APIs', () => {
  let app: FastifyInstance;
  let examCellToken: string;
  const createdExamIds: string[] = [];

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
    expect(res.statusCode).toBe(200);
    examCellToken = res.json().token as string;
  });

  afterAll(async () => {
    const prisma = getPrisma();
    if (createdExamIds.length > 0) {
      await prisma.exam.deleteMany({ where: { id: { in: createdExamIds } } });
    }
    await app.close();
    await disconnectPrisma();
  });

  it('creates mixed-year exam, excludes detained students, checks shortage, and detects same-slot room conflicts', async () => {
    const prisma = getPrisma();
    const year = await prisma.academicYear.findFirstOrThrow({ where: { isActive: true } });
    const branches = await prisma.branch.findMany({
      where: { academicYearId: year.id },
      include: { sections: true }
    });
    const cse = branches.find((b) => b.code === 'CSE')!;
    const ece = branches.find((b) => b.code === 'ECE')!;
    const cseY2Secs = cse.sections.filter((s) => s.yearOfStudy === 2).map((s) => s.id);
    const eceY3Secs = ece.sections.filter((s) => s.yearOfStudy === 3).map((s) => s.id);
    const rooms = await prisma.classroom.findMany({ orderBy: { name: 'asc' } });
    const a101 = rooms.find((r) => r.name === 'A-101')!; // 36 seats
    const a102 = rooms.find((r) => r.name === 'A-102')!; // 60 seats (3/bench)

    // 1. Create mixed-year DIFFERENT_SUBJECTS exam (CSE Y2 + ECE Y3 = 34 + 33 = 67 total, 24CSE005 is detained => 66 eligible)
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/exams',
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: {
        academicYearId: year.id,
        name: 'Phase 3 Mixed-Year Test Exam',
        type: 'MID1',
        date: '2026-11-20',
        session: 'FN',
        startTime: '09:30',
        endTime: '11:30',
        groups: [
          {
            branchId: cse.id,
            yearOfStudy: 2,
            sectionIds: cseY2Secs,
            subjectCode: 'CS201',
            subjectName: 'Data Structures'
          },
          {
            branchId: ece.id,
            yearOfStudy: 3,
            sectionIds: eceY3Secs,
            subjectCode: 'EC301',
            subjectName: 'Digital Signal Processing'
          }
        ]
      }
    });
    expect(createRes.statusCode).toBe(201);
    const detail = createRes.json();
    createdExamIds.push(detail.exam.id);

    expect(detail.exam.subjectMode).toBe('DIFFERENT_SUBJECTS');
    expect(detail.eligibility.totalCount).toBe(67);
    expect(detail.eligibility.detainedCount).toBe(1);
    expect(detail.eligibility.detainedRegNos).toContain('24CSE005');
    expect(detail.eligibility.eligibleCount).toBe(66);
    expect(detail.capacitySummary.canGenerate).toBe(false);

    // 2. Select only A-101 (36 seats) -> shortage of 30, canGenerate stays false
    const shortRes = await app.inject({
      method: 'PUT',
      url: `/api/exams/${detail.exam.id}/rooms`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: {
        rooms: [{ roomId: a101.id }],
        priority: {
          floorOrder: 'GROUND_UP',
          benchDirection: 'FRONT_TO_BACK',
          columnOrder: 'LEFT_TO_RIGHT',
          customRoomOrder: []
        }
      }
    });
    expect(shortRes.statusCode).toBe(200);
    expect(shortRes.json().capacitySummary.shortage).toBe(30);
    expect(shortRes.json().capacitySummary.canGenerate).toBe(false);

    // 3. Select A-101 (36) + A-102 (60) = 96 >= 66 -> shortage 0, canGenerate true
    const enoughRes = await app.inject({
      method: 'PUT',
      url: `/api/exams/${detail.exam.id}/rooms`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: {
        rooms: [{ roomId: a102.id }, { roomId: a101.id }],
        priority: {
          floorOrder: 'CUSTOM',
          benchDirection: 'FRONT_TO_BACK',
          columnOrder: 'LEFT_TO_RIGHT',
          customRoomOrder: [a102.id, a101.id]
        }
      }
    });
    expect(enoughRes.statusCode).toBe(200);
    expect(enoughRes.json().capacitySummary.shortage).toBe(0);
    expect(enoughRes.json().capacitySummary.canGenerate).toBe(true);
    expect(enoughRes.json().selectedRooms.map((r: { name: string }) => r.name)).toEqual([
      'A-102',
      'A-101'
    ]);

    // 4. Create a second exam on the SAME date & session and try to book A-101 -> 409 RoomConflict
    const mech = branches.find((b) => b.code === 'MECH')!;
    const mechY2Secs = mech.sections.filter((s) => s.yearOfStudy === 2).map((s) => s.id);
    const exam2Res = await app.inject({
      method: 'POST',
      url: '/api/exams',
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: {
        academicYearId: year.id,
        name: 'Phase 3 Same-Slot Conflict Exam',
        type: 'MID1',
        date: '2026-11-20',
        session: 'FN',
        startTime: '09:30',
        endTime: '11:30',
        groups: [
          {
            branchId: mech.id,
            yearOfStudy: 2,
            sectionIds: mechY2Secs,
            subjectCode: 'ME201',
            subjectName: 'Thermodynamics'
          }
        ]
      }
    });
    expect(exam2Res.statusCode).toBe(201);
    const exam2 = exam2Res.json();
    createdExamIds.push(exam2.exam.id);
    expect(exam2.exam.subjectMode).toBe('SAME_SUBJECT');

    // A-101 should show a blocking conflict in exam2's room catalog
    const a101Status = exam2.rooms.find((r: { id: string }) => r.id === a101.id);
    expect(a101Status.hasBlockingConflict).toBe(true);

    const conflictPut = await app.inject({
      method: 'PUT',
      url: `/api/exams/${exam2.exam.id}/rooms`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: {
        rooms: [{ roomId: a101.id }],
        priority: {
          floorOrder: 'GROUND_UP',
          benchDirection: 'FRONT_TO_BACK',
          columnOrder: 'LEFT_TO_RIGHT',
          customRoomOrder: []
        }
      }
    });
    expect(conflictPut.statusCode).toBe(409);
    expect(conflictPut.json().error).toBe('RoomConflict');
  });

  it('supports All Sections selection, HH:MM:SS time inputs, pageSize=500 section fetch, and descriptive validation errors', async () => {
    const prisma = getPrisma();
    const year = await prisma.academicYear.findFirstOrThrow({ where: { isActive: true } });
    const cse = await prisma.branch.findFirstOrThrow({
      where: { academicYearId: year.id, code: 'CSE' },
      include: { sections: true }
    });
    const cseY2Count = cse.sections.filter((s) => s.yearOfStudy === 2).length;

    // 1. Sections dropdown query with pageSize=500 must succeed
    const secRes = await app.inject({
      method: 'GET',
      url: `/api/admin/sections?academicYearId=${year.id}&page=1&pageSize=500`,
      headers: { authorization: `Bearer ${examCellToken}` }
    });
    expect(secRes.statusCode).toBe(200);
    expect(secRes.json().items.length).toBeGreaterThanOrEqual(cseY2Count);

    // 2. Creating exam with allSections=true automatically includes all CSE Year 2 sections
    const allSecExamRes = await app.inject({
      method: 'POST',
      url: '/api/exams',
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: {
        academicYearId: year.id,
        name: 'All Sections Test Exam',
        type: 'MID2',
        date: '2026-11-25',
        session: 'AN',
        startTime: '14:00:00',
        endTime: '16:30:00',
        groups: [
          {
            branchId: cse.id,
            yearOfStudy: 2,
            allSections: true,
            sectionIds: [],
            subjectCode: 'CS299',
            subjectName: 'Software Engineering'
          }
        ]
      }
    });
    expect(allSecExamRes.statusCode).toBe(201);
    const created = allSecExamRes.json();
    createdExamIds.push(created.exam.id);
    expect(created.exam.startTime).toBe('14:00');
    expect(created.exam.endTime).toBe('16:30');
    expect(created.groups[0].sections.length).toBe(cseY2Count);

    // 3. Invalid payload returns specific field message instead of generic "Invalid request input"
    const badRes = await app.inject({
      method: 'POST',
      url: '/api/exams',
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: {
        academicYearId: year.id,
        name: 'Bad Group Exam',
        type: 'MID1',
        date: '2026-11-26',
        session: 'FN',
        startTime: '09:30',
        endTime: '11:30',
        groups: [
          {
            branchId: cse.id,
            yearOfStudy: 2,
            allSections: false,
            sectionIds: [],
            subjectCode: 'CS299',
            subjectName: 'Software Engineering'
          }
        ]
      }
    });
    expect(badRes.statusCode).toBe(400);
    expect(badRes.json().message).toContain('Select at least one section');
  });
});
