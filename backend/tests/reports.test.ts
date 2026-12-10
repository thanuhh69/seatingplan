import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { disconnectPrisma, getPrisma } from '../src/db/prisma.js';

describe('Phase 7 Reports (PDF, Excel, Bulk ZIP) & Faculty Permissions', () => {
  let app: FastifyInstance;
  let examCellToken: string;
  let hodCseToken: string;
  let invigilatorToken: string;
  let examId: string | null = null;

  async function loginAs(email: string): Promise<string> {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email, password: process.env.SEED_DEMO_PASSWORD || 'SmartSeat@123' }
    });
    expect(res.statusCode).toBe(200);
    return res.json().token as string;
  }

  beforeAll(async () => {
    app = buildApp();
    await app.ready();
    examCellToken = await loginAs('examcell@smartseat.edu');
    hodCseToken = await loginAs('hod.cse@smartseat.edu');
    invigilatorToken = await loginAs('anjali.cse@smartseat.edu');
  });

  afterAll(async () => {
    const prisma = getPrisma();
    if (examId) {
      await prisma.exam.delete({ where: { id: examId } }).catch(() => {});
    }
    await app.close();
    await disconnectPrisma();
  });

  it('generates valid PDFs, Excel workbook, Bulk ZIP, and enforces faculty branch-only & permission guards', async () => {
    const prisma = getPrisma();
    const year = await prisma.academicYear.findFirstOrThrow({ where: { isActive: true } });
    const branches = await prisma.branch.findMany({
      where: { academicYearId: year.id },
      include: { sections: true }
    });
    const cse = branches.find((b) => b.code === 'CSE')!;
    const ece = branches.find((b) => b.code === 'ECE')!;
    const rooms = await prisma.classroom.findMany({
      where: { name: { in: ['A-101', 'A-102'] } }
    });

    const examRes = await app.inject({
      method: 'POST',
      url: '/api/exams',
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: {
        academicYearId: year.id,
        name: 'Phase 7 Reports Verification Exam',
        type: 'MID1',
        date: '2026-12-22',
        session: 'FN',
        startTime: '09:30',
        endTime: '11:30',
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
        rooms: rooms.map((r) => ({ roomId: r.id })),
        priority: {
          floorOrder: 'GROUND_UP',
          benchDirection: 'FRONT_TO_BACK',
          columnOrder: 'LEFT_TO_RIGHT',
          customRoomOrder: []
        }
      }
    });

    const genRes = await app.inject({
      method: 'POST',
      url: `/api/exams/${examId}/plans/generate`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: {}
    });
    const planId = genRes.json().plan.id as string;

    // 1. Exam Cell gets full Master JSON (CSE + ECE)
    const masterJson = await app.inject({
      method: 'GET',
      url: `/api/plans/${planId}/reports/master?format=json`,
      headers: { authorization: `Bearer ${examCellToken}` }
    });
    expect(masterJson.statusCode).toBe(200);
    expect(masterJson.json().totalStudents).toBe(66); // 33 CSE + 33 ECE

    // 2. PDF reports start with %PDF magic bytes
    for (const url of [
      `/api/plans/${planId}/reports/master?format=pdf`,
      `/api/plans/${planId}/reports/classroom-pdf`,
      `/api/plans/${planId}/reports/attendance-pdf`,
      `/api/plans/${planId}/reports/student-wise?format=pdf`
    ]) {
      const pdfRes = await app.inject({
        method: 'GET',
        url,
        headers: { authorization: `Bearer ${examCellToken}` }
      });
      expect(pdfRes.statusCode).toBe(200);
      expect(pdfRes.headers['content-type']).toContain('application/pdf');
      expect(pdfRes.rawPayload.subarray(0, 4).toString('ascii')).toBe('%PDF');
    }

    // 3. Excel workbook (.xlsx) and Bulk ZIP (.zip) start with PKZIP signature 0x50 0x4B
    const xlsxRes = await app.inject({
      method: 'GET',
      url: `/api/plans/${planId}/reports/excel`,
      headers: { authorization: `Bearer ${examCellToken}` }
    });
    expect(xlsxRes.statusCode).toBe(200);
    expect(xlsxRes.rawPayload[0]).toBe(0x50);
    expect(xlsxRes.rawPayload[1]).toBe(0x4b);

    const zipRes = await app.inject({
      method: 'GET',
      url: `/api/plans/${planId}/reports/bulk-zip`,
      headers: { authorization: `Bearer ${examCellToken}` }
    });
    expect(zipRes.statusCode).toBe(200);
    expect(zipRes.headers['content-type']).toContain('application/zip');
    expect(zipRes.rawPayload[0]).toBe(0x50);
    expect(zipRes.rawPayload[1]).toBe(0x4b);

    // 4. HOD CSE sees ONLY CSE students (branchOnly: true)
    const hodMaster = await app.inject({
      method: 'GET',
      url: `/api/plans/${planId}/reports/master?format=json`,
      headers: { authorization: `Bearer ${hodCseToken}` }
    });
    expect(hodMaster.statusCode).toBe(200);
    expect(hodMaster.json().branchScope).toBe('CSE');
    expect(hodMaster.json().totalStudents).toBe(33);
    expect(
      hodMaster.json().rows.every((r: { branchCode: string }) => r.branchCode === 'CSE')
    ).toBe(true);

    // 5. Invigilator has canViewRoomPdf=true ONLY -> Room PDF allowed, Master & Attendance blocked (403)
    const invRoomPdf = await app.inject({
      method: 'GET',
      url: `/api/plans/${planId}/reports/classroom-pdf`,
      headers: { authorization: `Bearer ${invigilatorToken}` }
    });
    expect(invRoomPdf.statusCode).toBe(200);

    const invMaster = await app.inject({
      method: 'GET',
      url: `/api/plans/${planId}/reports/master`,
      headers: { authorization: `Bearer ${invigilatorToken}` }
    });
    expect(invMaster.statusCode).toBe(403);
  });
});
