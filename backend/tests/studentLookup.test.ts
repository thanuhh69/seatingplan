import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { disconnectPrisma, getPrisma } from '../src/db/prisma.js';
import { resetLookupRateLimiter } from '../src/lib/lookupRateLimit.js';
import { setTestEmailSender } from '../src/services/mailer.js';

describe('Phase 9 Public Student Seat Lookup, Seat Slip PDF & Rate Limiting', () => {
  let app: FastifyInstance;
  let examCellToken: string;
  let examId: string | null = null;

  beforeAll(async () => {
    app = buildApp();
    await app.ready();
    setTestEmailSender(async () => {});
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

  beforeEach(() => {
    resetLookupRateLimiter();
  });

  afterAll(async () => {
    setTestEmailSender(null);
    const prisma = getPrisma();
    if (examId) {
      await prisma.notificationLog.deleteMany({ where: { examId } });
      await prisma.exam.delete({ where: { id: examId } }).catch(() => {});
    }
    await app.close();
    await disconnectPrisma();
  });

  it('shows only published seats with Updated badge, neutral message for detained/no-seat, DOB-free audit logs, seat slip PDF, and lockout after 5 failures', async () => {
    const prisma = getPrisma();
    const year = await prisma.academicYear.findFirstOrThrow({ where: { isActive: true } });
    const cse = await prisma.branch.findFirstOrThrow({
      where: { academicYearId: year.id, code: 'CSE' },
      include: { sections: true }
    });
    const a101 = await prisma.classroom.findUniqueOrThrow({ where: { name: 'A-101' } });
    const eligibleSt = await prisma.student.findFirstOrThrow({
      where: { academicYearId: year.id, regNo: '24CSE001' }
    });
    const detainedSt = await prisma.student.findFirstOrThrow({
      where: { academicYearId: year.id, regNo: '24CSE005' }
    });

    const eligibleDob = eligibleSt.dob.toISOString().slice(0, 10);
    const detainedDob = detainedSt.dob.toISOString().slice(0, 10);

    // Create exam and generate DRAFT v1 (NOT published yet -> student lookup must NOT show it!)
    const examRes = await app.inject({
      method: 'POST',
      url: '/api/exams',
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: {
        academicYearId: year.id,
        name: 'Phase 9 Student Lookup Exam',
        type: 'MID1',
        date: '2026-12-28',
        session: 'FN',
        startTime: '09:30',
        endTime: '11:30',
        groups: [
          {
            branchId: cse.id,
            yearOfStudy: 2,
            sectionIds: cse.sections.filter((s) => s.yearOfStudy === 2).map((s) => s.id),
            subjectCode: 'CS210',
            subjectName: 'Algorithms'
          }
        ]
      }
    });
    examId = examRes.json().exam.id;

    await app.inject({
      method: 'PUT',
      url: `/api/exams/${examId}/rooms`,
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

    const gen1 = await app.inject({
      method: 'POST',
      url: `/api/exams/${examId}/plans/generate`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: {}
    });
    const v1Id = gen1.json().plan.id as string;

    // Before publishing: lookup must NOT include the unpublished draft exam
    const draftLookup = await app.inject({
      method: 'POST',
      url: '/api/public/student-lookup',
      payload: { regNo: '24CSE001', dob: eligibleDob }
    });
    expect(draftLookup.statusCode).toBe(200);
    const draftSeatsForThisExam = (
      draftLookup.json().seats as Array<{ exam: { id: string } }>
    ).filter((s) => s.exam.id === examId);
    expect(draftSeatsForThisExam).toHaveLength(0);

    // Approve & Publish v1, then generate/approve/publish v2 (so Updated badge becomes true!)
    await app.inject({
      method: 'POST',
      url: `/api/plans/${v1Id}/approve`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: { confirmed: true }
    });
    await app.inject({
      method: 'POST',
      url: `/api/plans/${v1Id}/publish`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: { confirmed: true }
    });

    const gen2 = await app.inject({
      method: 'POST',
      url: `/api/exams/${examId}/plans/generate`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: {}
    });
    const v2Id = gen2.json().plan.id as string;
    await app.inject({
      method: 'POST',
      url: `/api/plans/${v2Id}/approve`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: { confirmed: true }
    });
    await app.inject({
      method: 'POST',
      url: `/api/plans/${v2Id}/publish`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: { confirmed: true }
    });

    // Eligible student lookup returns latest published v2 seat with isUpdated=true for this exam
    const liveLookup = await app.inject({
      method: 'POST',
      url: '/api/public/student-lookup',
      payload: { regNo: '24CSE001', dob: eligibleDob }
    });
    expect(liveLookup.statusCode).toBe(200);
    const body = liveLookup.json();
    const seatForThisExam = (body.seats as Array<{ exam: { id: string } }>).find(
      (s) => s.exam.id === examId
    );
    expect(seatForThisExam).toMatchObject({
      planId: v2Id,
      planVersion: 2,
      isUpdated: true,
      room: 'A-101',
      column: 1,
      bench: 1,
      seat: 1,
      roomLayout: {
        type: 'NORMAL',
        numColumns: 3,
        benchesPerColumn: [6, 5, 7],
        seatsPerBench: 2
      }
    });
    // Privacy check: lookup response must NEVER expose any other student's regNo
    expect(JSON.stringify(body)).not.toContain('24CSE002');

    // Seat slip PDF downloads cleanly
    const slipRes = await app.inject({
      method: 'POST',
      url: '/api/public/student-lookup/seat-slip',
      payload: { regNo: '24CSE001', dob: eligibleDob, planId: v2Id }
    });
    expect(slipRes.statusCode).toBe(200);
    expect(slipRes.headers['content-type']).toContain('application/pdf');
    expect(slipRes.rawPayload.subarray(0, 4).toString('ascii')).toBe('%PDF');

    // Detained student gets EXACT neutral message — never mentions "detained"
    const detainedLookup = await app.inject({
      method: 'POST',
      url: '/api/public/student-lookup',
      payload: { regNo: '24CSE005', dob: detainedDob }
    });
    expect(detainedLookup.statusCode).toBe(200);
    expect(detainedLookup.json().seats).toHaveLength(0);
    expect(detainedLookup.json().noSeatMessage).toBe(
      'No seat allocated for this exam. Please contact the Examination Cell.'
    );
    expect(JSON.stringify(detainedLookup.json()).toLowerCase()).not.toContain('detained');

    // Audit log NEVER stores DOB anywhere
    const recentLogs = await prisma.auditLog.findMany({
      where: { action: 'STUDENT_SEAT_LOOKUP' },
      orderBy: { createdAt: 'desc' },
      take: 5
    });
    expect(recentLogs.length).toBeGreaterThanOrEqual(2);
    for (const log of recentLogs) {
      const serialized = JSON.stringify(log);
      expect(serialized).not.toContain(eligibleDob);
      expect(serialized).not.toContain(detainedDob);
    }

    // 5 failed DOB attempts trigger lockout (429 on 6th attempt)
    for (let i = 0; i < 5; i++) {
      const fail = await app.inject({
        method: 'POST',
        url: '/api/public/student-lookup',
        payload: { regNo: '24CSE001', dob: '1999-01-01' }
      });
      expect(fail.statusCode).toBe(401);
    }
    const lockedRes = await app.inject({
      method: 'POST',
      url: '/api/public/student-lookup',
      payload: { regNo: '24CSE001', dob: eligibleDob }
    });
    expect(lockedRes.statusCode).toBe(429);
  });
});
