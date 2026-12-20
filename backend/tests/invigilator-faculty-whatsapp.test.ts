import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { disconnectPrisma, getPrisma } from '../src/db/prisma.js';
import { normalizeE164Phone } from '../src/lib/phone.js';
import { setTestEmailSender, type EmailMessage } from '../src/services/mailer.js';
import { setTestWhatsAppSender, type WhatsAppMessage } from '../src/services/whatsapp.js';

describe('Invigilator Uniqueness, Email+WhatsApp Publish, and Faculty Import/Edit', () => {
  let app: FastifyInstance;
  let adminToken: string;
  let examCellToken: string;
  const createdExamIds: string[] = [];
  const createdFacultyIds: string[] = [];

  beforeAll(async () => {
    app = buildApp();
    await app.ready();

    const adminRes = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: {
        email: 'admin@smartseat.edu',
        password: process.env.SEED_DEMO_PASSWORD || 'SmartSeat@123'
      }
    });
    adminToken = adminRes.json().token as string;

    const ecRes = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: {
        email: 'examcell@smartseat.edu',
        password: process.env.SEED_DEMO_PASSWORD || 'SmartSeat@123'
      }
    });
    examCellToken = ecRes.json().token as string;
  });

  afterEach(() => {
    setTestEmailSender(null);
    setTestWhatsAppSender(null);
  });

  afterAll(async () => {
    setTestEmailSender(null);
    setTestWhatsAppSender(null);
    const prisma = getPrisma();
    for (const eid of createdExamIds) {
      await prisma.notificationLog.deleteMany({ where: { examId: eid } });
      await prisma.exam.delete({ where: { id: eid } }).catch(() => {});
    }
    for (const fid of createdFacultyIds) {
      await prisma.notificationLog.deleteMany({ where: { facultyId: fid } });
      await prisma.faculty.delete({ where: { id: fid } }).catch(() => {});
    }
    await app.close();
    await disconnectPrisma();
  });

  it('normalizes valid phone numbers to E.164 (+91 default) and rejects malformed numbers', () => {
    expect(normalizeE164Phone('9876543210')).toEqual({ valid: true, normalized: '+919876543210' });
    expect(normalizeE164Phone('09876543210')).toEqual({ valid: true, normalized: '+919876543210' });
    expect(normalizeE164Phone('+91 98765-43210')).toEqual({ valid: true, normalized: '+919876543210' });
    expect(normalizeE164Phone('')).toEqual({ valid: true, normalized: null });
    expect(normalizeE164Phone('12345').valid).toBe(false);
  });

  it('imports faculty via CSV with row-wise validation, upserts by Employee ID, and supports editing + department filter', async () => {
    const csvText = [
      'Employee ID,Name,Department,Designation,Email,Phone',
      'TESTEMP01,Dr. Kiran Rao,CSE,Associate Professor,kiran.rao.test@smartseat.edu,9876500001',
      'TESTEMP02,Prof. Meera Iyer,ECE,Assistant Professor,meera.iyer.test@smartseat.edu,+91 98765-00002',
      'TESTEMP03,Bad Phone Row,MECH,Lecturer,badphone.test@smartseat.edu,123',
      ',Missing ID Row,CSE,Lecturer,missingid.test@smartseat.edu,9876500004'
    ].join('\n');

    const prevRes = await app.inject({
      method: 'POST',
      url: '/api/admin/faculty/import/preview',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { csvText, fileName: 'faculty.csv' }
    });
    expect(prevRes.statusCode).toBe(200);
    const preview = prevRes.json();
    expect(preview.totalRows).toBe(4);
    expect(preview.createCount).toBe(2);
    expect(preview.invalidCount).toBe(2);

    const commitRes = await app.inject({
      method: 'POST',
      url: '/api/admin/faculty/import/commit',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { csvText, fileName: 'faculty.csv', confirmUpsert: true }
    });
    expect(commitRes.statusCode).toBe(200);
    expect(commitRes.json().addedCount).toBe(2);
    expect(commitRes.json().updatedCount).toBe(0);
    expect(commitRes.json().skippedCount).toBe(2);

    // Re-import TESTEMP01 with updated designation & phone -> should upsert (update, not duplicate)
    const upsertCsv = [
      'Employee ID,Name,Department,Designation,Email,Phone',
      'TESTEMP01,Dr. Kiran Rao,CSE,Professor,kiran.rao.test@smartseat.edu,9876500099'
    ].join('\n');

    const upsertRes = await app.inject({
      method: 'POST',
      url: '/api/admin/faculty/import/commit',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { csvText: upsertCsv, fileName: 'faculty-upsert.csv', confirmUpsert: true }
    });
    expect(upsertRes.statusCode).toBe(200);
    expect(upsertRes.json().addedCount).toBe(0);
    expect(upsertRes.json().updatedCount).toBe(1);

    // Filter by department=CSE and search=TESTEMP01
    const listRes = await app.inject({
      method: 'GET',
      url: '/api/admin/faculty?department=CSE&search=TESTEMP01',
      headers: { authorization: `Bearer ${adminToken}` }
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().items).toHaveLength(1);
    const kiran = listRes.json().items[0];
    expect(kiran.designation).toBe('Professor');
    expect(kiran.phone).toBe('+919876500099');
    createdFacultyIds.push(kiran.id);

    const meeraRes = await app.inject({
      method: 'GET',
      url: '/api/admin/faculty?search=TESTEMP02',
      headers: { authorization: `Bearer ${adminToken}` }
    });
    const meera = meeraRes.json().items[0];
    createdFacultyIds.push(meera.id);

    // Edit faculty details via PATCH
    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/admin/faculty/${kiran.id}`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { phone: '9876511111', department: 'CSE' }
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json().phone).toBe('+919876511111');
  });

  it('blocks duplicate invigilator in same exam & overlapping exam, sends Email+WhatsApp on publish, and diffs on re-publish', async () => {
    const prisma = getPrisma();
    const year = await prisma.academicYear.findFirstOrThrow({ where: { isActive: true } });
    const branches = await prisma.branch.findMany({
      where: { academicYearId: year.id },
      include: { sections: true }
    });
    const cse = branches.find((b) => b.code === 'CSE')!;
    const ece = branches.find((b) => b.code === 'ECE')!;
    const a101 = await prisma.classroom.findUniqueOrThrow({ where: { name: 'A-101' } });
    const a102 = await prisma.classroom.findUniqueOrThrow({ where: { name: 'A-102' } });
    const b101 = await prisma.classroom.findUniqueOrThrow({ where: { name: 'B-101' } });

    const inv1 = await prisma.faculty.findFirstOrThrow({ where: { employeeId: 'TESTEMP01' } });
    const inv2 = await prisma.faculty.findFirstOrThrow({ where: { employeeId: 'TESTEMP02' } });
    const extraInvigs = await prisma.faculty.findMany({
      where: {
        isActive: true,
        role: 'INVIGILATOR',
        id: { notIn: [inv1.id, inv2.id] }
      },
      take: 2,
      select: { id: true }
    });

    // Create Exam 1 on 2026-12-28 FN
    const exam1Res = await app.inject({
      method: 'POST',
      url: '/api/exams',
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: {
        academicYearId: year.id,
        name: 'Invigilator Rule Test Exam 1',
        type: 'MID2',
        date: '2026-12-28',
        session: 'FN',
        startTime: '09:30',
        endTime: '11:30',
        groups: [
          {
            branchId: cse.id,
            yearOfStudy: 2,
            sectionIds: cse.sections.filter((s) => s.yearOfStudy === 2).map((s) => s.id),
            subjectCode: 'CS220',
            subjectName: 'Computer Networks'
          }
        ]
      }
    });
    expect(exam1Res.statusCode).toBe(201);
    const exam1Id = exam1Res.json().exam.id as string;
    createdExamIds.push(exam1Id);

    // Attempt to assign SAME invigilator (inv1) to TWO rooms in Exam 1 -> must fail with 409
    const dupRes = await app.inject({
      method: 'PUT',
      url: `/api/exams/${exam1Id}/rooms`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: {
        rooms: [
          { roomId: a101.id, invigilatorId: inv1.id },
          { roomId: a102.id, invigilatorId: inv1.id }
        ],
        priority: {
          floorOrder: 'GROUND_UP',
          benchDirection: 'FRONT_TO_BACK',
          columnOrder: 'LEFT_TO_RIGHT',
          customRoomOrder: []
        }
      }
    });
    expect(dupRes.statusCode).toBe(409);
    expect(dupRes.json().error).toBe('InvigilatorConflict');

    // Valid assignment: A-101 gets inv1 + extra[0]; A-102 (empty room or 2nd room) gets inv2 + extra[1]
    const okRoomsRes = await app.inject({
      method: 'PUT',
      url: `/api/exams/${exam1Id}/rooms`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: {
        rooms: [
          {
            roomId: a101.id,
            invigilators: [
              { facultyId: inv1.id, slotNo: 1 },
              ...(extraInvigs[0] ? [{ facultyId: extraInvigs[0].id, slotNo: 2 }] : [])
            ]
          },
          {
            roomId: a102.id,
            invigilators: [
              { facultyId: inv2.id, slotNo: 1 },
              ...(extraInvigs[1] ? [{ facultyId: extraInvigs[1].id, slotNo: 2 }] : [])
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
    expect(okRoomsRes.statusCode).toBe(200);

    // Create overlapping Exam 2 on SAME date 2026-12-28 FN and try assigning inv1 -> must fail 409
    const exam2Res = await app.inject({
      method: 'POST',
      url: '/api/exams',
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: {
        academicYearId: year.id,
        name: 'Invigilator Rule Test Exam 2',
        type: 'MID2',
        date: '2026-12-28',
        session: 'FN',
        startTime: '09:30',
        endTime: '11:30',
        groups: [
          {
            branchId: ece.id,
            yearOfStudy: 2,
            sectionIds: ece.sections.filter((s) => s.yearOfStudy === 2).map((s) => s.id),
            subjectCode: 'EC220',
            subjectName: 'Signals'
          }
        ]
      }
    });
    const exam2Id = exam2Res.json().exam.id as string;
    createdExamIds.push(exam2Id);

    const crossRes = await app.inject({
      method: 'PUT',
      url: `/api/exams/${exam2Id}/rooms`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: {
        rooms: [{ roomId: b101.id, invigilatorId: inv1.id }],
        priority: {
          floorOrder: 'GROUND_UP',
          benchDirection: 'FRONT_TO_BACK',
          columnOrder: 'LEFT_TO_RIGHT',
          customRoomOrder: []
        }
      }
    });
    expect(crossRes.statusCode).toBe(409);
    expect(crossRes.json().error).toBe('InvigilatorConflict');

    // Generate & Approve Exam 1 (NO notifications sent yet!)
    const sentEmails: EmailMessage[] = [];
    const sentWhatsApps: WhatsAppMessage[] = [];
    setTestEmailSender(async (m) => {
      sentEmails.push(m);
    });
    setTestWhatsAppSender(async (m) => {
      sentWhatsApps.push(m);
    });

    const gen1 = await app.inject({
      method: 'POST',
      url: `/api/exams/${exam1Id}/plans/generate`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: {}
    });
    const plan1Id = gen1.json().plan.id as string;

    await app.inject({
      method: 'POST',
      url: `/api/plans/${plan1Id}/approve`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: { confirmed: true }
    });

    expect(sentEmails).toHaveLength(0);
    expect(sentWhatsApps).toHaveLength(0);

    // Publish Plan 1 -> sends Email (HTML+text) & WhatsApp to both inv1 and inv2
    const pub1 = await app.inject({
      method: 'POST',
      url: `/api/plans/${plan1Id}/publish`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: { confirmed: true }
    });
    expect(pub1.statusCode).toBe(200);

    const invEmails = sentEmails.filter(
      (e) => e.to === inv1.email || e.to === inv2.email
    );
    expect(invEmails).toHaveLength(2);
    expect(invEmails[0].html).toBeTruthy();
    expect(invEmails[0].subject).toContain('Invigilation Duty – Mid-2 – 2026-12-28');
    expect(sentWhatsApps).toHaveLength(2);
    expect(sentWhatsApps.some((w) => w.to === '+919876511111' && w.body.includes('A-101'))).toBe(true);
    expect(sentWhatsApps.some((w) => w.to === '+919876500002' && w.body.includes('A-102'))).toBe(true);

    // Deletion of inv1 must now be blocked (409) because inv1 is assigned in a PUBLISHED plan
    const delBlocked = await app.inject({
      method: 'DELETE',
      url: `/api/admin/faculty/${inv1.id}`,
      headers: { authorization: `Bearer ${adminToken}` }
    });
    expect(delBlocked.statusCode).toBe(409);
    expect(delBlocked.json().error).toBe('FacultyAssignedInPublishedPlan');

    // Re-publish Plan 2 after removing inv2 (leaving inv1 + extra[0] on A-101, unassigned on empty A-102):
    // inv1 did NOT change -> NOT re-notified; inv2 was REMOVED -> gets cancellation Email + WhatsApp
    await app.inject({
      method: 'PUT',
      url: `/api/exams/${exam1Id}/rooms`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: {
        rooms: [
          {
            roomId: a101.id,
            invigilators: [
              { facultyId: inv1.id, slotNo: 1 },
              ...(extraInvigs[0] ? [{ facultyId: extraInvigs[0].id, slotNo: 2 }] : [])
            ]
          },
          { roomId: a102.id, invigilators: [] }
        ],
        priority: {
          floorOrder: 'GROUND_UP',
          benchDirection: 'FRONT_TO_BACK',
          columnOrder: 'LEFT_TO_RIGHT',
          customRoomOrder: []
        }
      }
    });

    const v2Emails: EmailMessage[] = [];
    const v2WhatsApps: WhatsAppMessage[] = [];
    setTestEmailSender(async (m) => {
      v2Emails.push(m);
    });
    setTestWhatsAppSender(async (m) => {
      v2WhatsApps.push(m);
    });

    const gen2 = await app.inject({
      method: 'POST',
      url: `/api/exams/${exam1Id}/plans/generate`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: {}
    });
    const plan2Id = gen2.json().plan.id as string;
    await app.inject({
      method: 'POST',
      url: `/api/plans/${plan2Id}/approve`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: { confirmed: true }
    });
    await app.inject({
      method: 'POST',
      url: `/api/plans/${plan2Id}/publish`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: { confirmed: true }
    });

    // inv1 should NOT be emailed/WhatsApped again; inv2 SHOULD get cancellation notice
    expect(v2Emails.some((e) => e.to === inv1.email)).toBe(false);
    const cancelEmail = v2Emails.find((e) => e.to === inv2.email);
    expect(cancelEmail?.subject).toContain('Cancelled');
    expect(v2WhatsApps).toHaveLength(1);
    expect(v2WhatsApps[0].to).toBe('+919876500002');
    expect(v2WhatsApps[0].body).toContain('CANCELLED');
  });
});
