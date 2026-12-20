import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { disconnectPrisma, getPrisma } from '../src/db/prisma.js';
import { setTestEmailSender, type EmailMessage } from '../src/services/mailer.js';

describe('Phase 8 Email Notifications (HOD branch PDF, Invigilator room-only, Retries)', () => {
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

  afterEach(() => {
    setTestEmailSender(null);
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

  it('sends branch-scoped PDF to HODs, room-only email to invigilators, handles replacement notice, and retries failures', async () => {
    const prisma = getPrisma();
    const year = await prisma.academicYear.findFirstOrThrow({ where: { isActive: true } });
    const branches = await prisma.branch.findMany({
      where: { academicYearId: year.id },
      include: { sections: true }
    });
    const cse = branches.find((b) => b.code === 'CSE')!;
    const a101 = await prisma.classroom.findUniqueOrThrow({ where: { name: 'A-101' } });
    const invigilator = await prisma.faculty.findFirstOrThrow({
      where: { email: 'anjali.cse@smartseat.edu' }
    });
    const coInvigilator = await prisma.faculty.findFirstOrThrow({
      where: { isActive: true, id: { not: invigilator.id }, role: 'INVIGILATOR' }
    });

    const examRes = await app.inject({
      method: 'POST',
      url: '/api/exams',
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: {
        academicYearId: year.id,
        name: 'Phase 8 Email Test Exam',
        type: 'MID1',
        date: '2026-12-26',
        session: 'AN',
        startTime: '14:00',
        endTime: '16:00',
        groups: [
          {
            branchId: cse.id,
            yearOfStudy: 2,
            sectionIds: cse.sections.filter((s) => s.yearOfStudy === 2).map((s) => s.id),
            subjectCode: 'CS209',
            subjectName: 'Software Engineering'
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
        rooms: [
          {
            roomId: a101.id,
            invigilators: [
              { facultyId: invigilator.id, slotNo: 1 },
              { facultyId: coInvigilator.id, slotNo: 2 }
            ]
          }
        ],
        priority: {
          floorOrder: 'GROUND_UP',
          benchDirection: 'FRONT_TO_BACK',
          columnOrder: 'LEFT_TO_RIGHT',
          customRoomOrder: []
        }
      }
    });

    // Capture sent emails and simulate SMTP failure ONLY for invigilator on first attempt
    const sentEmails: EmailMessage[] = [];
    setTestEmailSender(async (msg) => {
      if (msg.to === 'anjali.cse@smartseat.edu') {
        throw new Error('Simulated transient SMTP timeout');
      }
      sentEmails.push(msg);
    });

    const gen1 = await app.inject({
      method: 'POST',
      url: `/api/exams/${examId}/plans/generate`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: {}
    });
    const v1Id = gen1.json().plan.id as string;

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

    // HOD CSE got email with CSE PDF attachment (no ECE/MECH HOD emailed) + co-invigilator got email (Anjali simulated SMTP fail)
    const hodEmail = sentEmails.find((e) => e.to === 'hod.cse@smartseat.edu');
    expect(hodEmail).toBeTruthy();
    expect(hodEmail!.text).toContain('CSE');
    expect(hodEmail!.attachments?.length).toBe(1);
    expect(hodEmail!.attachments?.[0].filename).toMatch(/CSE-seating-v1\.pdf/);

    // Check notification logs: 1 SENT (HOD), 1 FAILED (Invigilator)
    const logRes = await app.inject({
      method: 'GET',
      url: `/api/notifications?examId=${examId}`,
      headers: { authorization: `Bearer ${examCellToken}` }
    });
    expect(logRes.statusCode).toBe(200);
    const logs = logRes.json().items as Array<{
      id: string;
      recipientEmail: string;
      status: string;
      errorMessage: string | null;
    }>;
    const failedInvig = logs.find((l) => l.recipientEmail === 'anjali.cse@smartseat.edu');
    expect(failedInvig?.status).toBe('FAILED');
    expect(failedInvig?.errorMessage).toContain('Simulated transient SMTP timeout');

    // Now restore working SMTP and retry the failed invigilator notification
    const retriedEmails: EmailMessage[] = [];
    setTestEmailSender(async (msg) => {
      retriedEmails.push(msg);
    });

    const retryRes = await app.inject({
      method: 'POST',
      url: `/api/notifications/${failedInvig!.id}/retry`,
      headers: { authorization: `Bearer ${examCellToken}` }
    });
    expect(retryRes.statusCode).toBe(200);
    expect(retryRes.json().status).toBe('RETRIED');
    expect(retryRes.json().retryCount).toBe(1);

    // Invigilator email has ONLY room/building/floor/date/session/time and NO student list or attachment
    expect(retriedEmails).toHaveLength(1);
    expect(retriedEmails[0].text).toContain('Room:     A-101');
    expect(retriedEmails[0].text).not.toContain('24CSE001');
    expect(retriedEmails[0].attachments).toBeUndefined();

    // Publish Version 2 -> HOD gets replacement notice; unchanged invigilator is NOT redundantly re-notified
    const v2Emails: EmailMessage[] = [];
    setTestEmailSender(async (msg) => {
      v2Emails.push(msg);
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

    // Only HOD CSE is emailed because Anjali's room assignment did not change between v1 and v2
    expect(v2Emails).toHaveLength(1);
    expect(v2Emails[0].to).toBe('hod.cse@smartseat.edu');
    expect(v2Emails[0].subject).toContain('Replaces v1');
    expect(v2Emails[0].text).toContain('REPLACES Version 1');
  });
});
