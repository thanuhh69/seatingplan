import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { disconnectPrisma, getPrisma } from '../src/db/prisma.js';
import { setTestEmailSender, type EmailMessage } from '../src/services/mailer.js';

describe('Phase 10 Post-Publish Change Detection', () => {
  let app: FastifyInstance;
  let adminToken: string;
  let examCellToken: string;
  let examId: string | null = null;
  let tempStudentId: string | null = null;
  let tempDetentionId: string | null = null;
  let a101Id: string | null = null;
  let originalA101Benches: number[] | null = null;

  beforeAll(async () => {
    app = buildApp();
    await app.ready();
    for (const [email, setter] of [
      ['admin@smartseat.edu', (t: string) => (adminToken = t)],
      ['examcell@smartseat.edu', (t: string) => (examCellToken = t)]
    ] as const) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email, password: process.env.SEED_DEMO_PASSWORD || 'SmartSeat@123' }
      });
      setter(res.json().token as string);
    }
  });

  afterEach(() => {
    setTestEmailSender(null);
  });

  afterAll(async () => {
    setTestEmailSender(null);
    const prisma = getPrisma();
    if (tempDetentionId) {
      await prisma.detention.delete({ where: { id: tempDetentionId } }).catch(() => {});
    }
    if (tempStudentId) {
      await prisma.student.delete({ where: { id: tempStudentId } }).catch(() => {});
    }
    if (a101Id && originalA101Benches) {
      await prisma.classroom
        .update({
          where: { id: a101Id },
          data: {
            benchesPerColumn: originalA101Benches,
            numColumns: originalA101Benches.length,
            totalBenches: originalA101Benches.reduce((a, b) => a + b, 0),
            capacity: originalA101Benches.reduce((a, b) => a + b, 0) * 2
          }
        })
        .catch(() => {});
    }
    if (examId) {
      await prisma.notificationLog.deleteMany({ where: { examId } });
      await prisma.exam.delete({ where: { id: examId } }).catch(() => {});
    }
    await app.close();
    await disconnectPrisma();
  });

  it('notifies Exam Cell via email when detention, new student, or classroom changes affect a published exam without altering the published plan', async () => {
    const prisma = getPrisma();
    const year = await prisma.academicYear.findFirstOrThrow({ where: { isActive: true } });
    const cse = await prisma.branch.findFirstOrThrow({
      where: { academicYearId: year.id, code: 'CSE' },
      include: { sections: true }
    });
    const cseY2Secs = cse.sections.filter((s) => s.yearOfStudy === 2);
    const a101 = await prisma.classroom.findUniqueOrThrow({ where: { name: 'A-101' } });
    a101Id = a101.id;
    originalA101Benches = [...a101.benchesPerColumn];

    // Silence publish emails during setup
    setTestEmailSender(async () => {});

    const examRes = await app.inject({
      method: 'POST',
      url: '/api/exams',
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: {
        academicYearId: year.id,
        name: 'Phase 10 Post-Publish Alert Test',
        type: 'SEMESTER',
        date: '2026-12-30',
        session: 'FN',
        startTime: '09:30',
        endTime: '12:30',
        groups: [
          {
            branchId: cse.id,
            yearOfStudy: 2,
            sectionIds: cseY2Secs.map((s) => s.id),
            subjectCode: 'CS215',
            subjectName: 'Database Systems'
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

    const gen = await app.inject({
      method: 'POST',
      url: `/api/exams/${examId}/plans/generate`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: {}
    });
    const planId = gen.json().plan.id as string;
    await app.inject({
      method: 'POST',
      url: `/api/plans/${planId}/approve`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: { confirmed: true }
    });
    await app.inject({
      method: 'POST',
      url: `/api/plans/${planId}/publish`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: { confirmed: true }
    });

    const countBefore = await prisma.allocation.count({ where: { planId } });

    // Now capture post-publish alert emails
    const alertEmails: EmailMessage[] = [];
    setTestEmailSender(async (msg) => {
      alertEmails.push(msg);
    });

    // 1. Add a new student to CSE Year 2 C1 -> alerts examcell@smartseat.edu
    const addStRes = await app.inject({
      method: 'POST',
      url: '/api/admin/students',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        academicYearId: year.id,
        regNo: '99PP001',
        name: 'Post Publish Student',
        branchId: cse.id,
        sectionId: cseY2Secs[0].id,
        yearOfStudy: 2,
        dob: '2006-06-15'
      }
    });
    expect(addStRes.statusCode).toBe(201);
    tempStudentId = addStRes.json().id;

    // 2. Detain an already-seated student (24CSE002) -> alerts examcell@smartseat.edu
    const detRes = await app.inject({
      method: 'POST',
      url: '/api/admin/detentions',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        academicYearId: year.id,
        regNo: '24CSE002',
        fromDate: '2026-12-29',
        reason: 'Late detention notice'
      }
    });
    expect(detRes.statusCode).toBe(201);
    tempDetentionId = detRes.json().id;

    // 3. Reconfigure classroom A-101 -> alerts examcell@smartseat.edu
    const roomRes = await app.inject({
      method: 'PATCH',
      url: `/api/admin/classrooms/${a101.id}`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { benchesPerColumn: [5, 5, 5], studentsPerBench: 2 }
    });
    expect(roomRes.statusCode).toBe(200);

    // Verify all 3 changes triggered alerts to Exam Cell
    expect(alertEmails.length).toBeGreaterThanOrEqual(3);
    expect(alertEmails.every((m) => m.to === 'examcell@smartseat.edu')).toBe(true);
    expect(alertEmails.some((m) => m.subject.includes('NEW_STUDENT_ADDED'))).toBe(true);
    expect(alertEmails.some((m) => m.subject.includes('DETENTION_ADDED'))).toBe(true);
    expect(alertEmails.some((m) => m.subject.includes('CLASSROOM_CONFIGURATION_CHANGED'))).toBe(true);

    // Published plan allocations were NEVER modified silently!
    const countAfter = await prisma.allocation.count({ where: { planId } });
    expect(countAfter).toBe(countBefore);
  });
});
