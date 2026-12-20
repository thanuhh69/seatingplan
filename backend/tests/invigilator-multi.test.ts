import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { disconnectPrisma, getPrisma } from '../src/db/prisma.js';
import {
  calculateRequiredInvigilators,
  MAX_INVIGILATORS_PER_ROOM
} from '../src/config/invigilatorConfig.js';
import { setTestEmailSender, type EmailMessage } from '../src/services/mailer.js';
import { setTestWhatsAppSender, type WhatsAppMessage } from '../src/services/whatsapp.js';

describe('Density-based required invigilators unit tests', () => {
  it('returns 1 for 1/bench, 2 for 2/bench, 2 for 3/bench, 1 for Drawing Hall, 0 for empty room', () => {
    expect(
      calculateRequiredInvigilators({
        roomType: 'NORMAL',
        actualMaxPerBench: 1,
        seatedCount: 15,
        effectivePerBench: 3
      }).required
    ).toBe(1);

    expect(
      calculateRequiredInvigilators({
        roomType: 'NORMAL',
        actualMaxPerBench: 2,
        seatedCount: 30,
        effectivePerBench: 2
      }).required
    ).toBe(2);

    expect(
      calculateRequiredInvigilators({
        roomType: 'NORMAL',
        actualMaxPerBench: 3,
        seatedCount: 45,
        effectivePerBench: 3
      }).required
    ).toBe(2);

    const dh = calculateRequiredInvigilators({
      roomType: 'DRAWING_HALL',
      actualMaxPerBench: 1,
      seatedCount: 20,
      effectivePerBench: 1
    });
    expect(dh.required).toBe(1);
    expect(dh.reason).toContain('Drawing Hall');

    const empty = calculateRequiredInvigilators({
      roomType: 'NORMAL',
      actualMaxPerBench: 0,
      seatedCount: 0,
      effectivePerBench: 3
    });
    expect(empty.required).toBe(0);
    expect(empty.maxAllowed).toBe(MAX_INVIGILATORS_PER_ROOM);
  });
});

describe('Multi-invigilator room assignments, publish shortage blocking, and co-invigilator notifications', () => {
  let app: FastifyInstance;
  let adminToken: string;
  let examCellToken: string;
  let examId: string | null = null;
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

    // Create 5 temporary faculty for testing slots, duplicates, max limit, and co-invigilators
    const prisma = getPrisma();
    for (let i = 1; i <= 5; i += 1) {
      const f = await prisma.faculty.create({
        data: {
          employeeId: `MULTIFAC${i}`,
          name: `Prof. Multi Test ${i}`,
          department: i % 2 === 0 ? 'ECE' : 'MECH',
          email: `multifac${i}@smartseat.edu`,
          phone: `+91987654000${i}`,
          role: 'INVIGILATOR'
        }
      });
      createdFacultyIds.push(f.id);
    }
  });

  afterEach(() => {
    setTestEmailSender(null);
    setTestWhatsAppSender(null);
  });

  afterAll(async () => {
    setTestEmailSender(null);
    setTestWhatsAppSender(null);
    const prisma = getPrisma();
    if (examId) {
      await prisma.notificationLog.deleteMany({ where: { examId } });
      await prisma.exam.delete({ where: { id: examId } }).catch(() => {});
    }
    for (const fid of createdFacultyIds) {
      await prisma.notificationLog.deleteMany({ where: { facultyId: fid } });
      await prisma.faculty.delete({ where: { id: fid } }).catch(() => {});
    }
    await app.close();
    await disconnectPrisma();
  });

  it('enforces max limit, blocks same-room & cross-room duplicates, blocks short publish, and sends co-invigilator notifications', async () => {
    const prisma = getPrisma();
    const year = await prisma.academicYear.findFirstOrThrow({ where: { isActive: true } });
    const branches = await prisma.branch.findMany({
      where: { academicYearId: year.id },
      include: { sections: true }
    });
    const cse = branches.find((b) => b.code === 'CSE')!;
    const a101 = await prisma.classroom.findUniqueOrThrow({ where: { name: 'A-101' } });
    const a102 = await prisma.classroom.findUniqueOrThrow({ where: { name: 'A-102' } });

    const examRes = await app.inject({
      method: 'POST',
      url: '/api/exams',
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: {
        academicYearId: year.id,
        name: 'Multi-Invigilator Test Exam',
        type: 'MID1',
        date: '2026-12-29',
        session: 'FN',
        startTime: '09:30',
        endTime: '11:30',
        groups: [
          {
            branchId: cse.id,
            yearOfStudy: 2,
            sectionIds: cse.sections.filter((s) => s.yearOfStudy === 2).map((s) => s.id),
            subjectCode: 'CS299',
            subjectName: 'Distributed Systems'
          }
        ]
      }
    });
    expect(examRes.statusCode).toBe(201);
    examId = examRes.json().exam.id as string;

    const [f1, f2, f3, f4, f5] = createdFacultyIds;

    // 1. Exceeding max invigilators per room (5 > 4) -> rejected with 422
    const maxRes = await app.inject({
      method: 'PUT',
      url: `/api/exams/${examId}/rooms`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: {
        rooms: [
          {
            roomId: a101.id,
            invigilators: [f1, f2, f3, f4, f5].map((facultyId, idx) => ({
              facultyId,
              slotNo: idx + 1
            }))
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
    expect(maxRes.statusCode).toBe(422);

    // 2. Duplicate faculty in two slots of the SAME room -> rejected with 409
    const sameRoomDup = await app.inject({
      method: 'PUT',
      url: `/api/exams/${examId}/rooms`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: {
        rooms: [
          {
            roomId: a101.id,
            invigilators: [
              { facultyId: f1, slotNo: 1 },
              { facultyId: f1, slotNo: 2 }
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
    expect(sameRoomDup.statusCode).toBe(409);

    // 3. Duplicate faculty across rooms in slot 2 -> rejected with 409
    const crossRoomDup = await app.inject({
      method: 'PUT',
      url: `/api/exams/${examId}/rooms`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: {
        rooms: [
          {
            roomId: a101.id,
            invigilators: [
              { facultyId: f1, slotNo: 1 },
              { facultyId: f2, slotNo: 2 }
            ]
          },
          {
            roomId: a102.id,
            invigilators: [{ facultyId: f2, slotNo: 1 }]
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
    expect(crossRoomDup.statusCode).toBe(409);

    // 4. Save A-101 (2/bench) with ONLY 1 invigilator -> Generate & Approve -> Publish must be BLOCKED (409)
    await app.inject({
      method: 'PUT',
      url: `/api/exams/${examId}/rooms`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: {
        rooms: [
          {
            roomId: a101.id,
            invigilators: [{ facultyId: f1, slotNo: 1, role: 'CHIEF_INVIGILATOR' }]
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

    const genRes = await app.inject({
      method: 'POST',
      url: `/api/exams/${examId}/plans/generate`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: {}
    });
    const planId = genRes.json().plan.id as string;

    await app.inject({
      method: 'POST',
      url: `/api/plans/${planId}/approve`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: { confirmed: true }
    });

    const shortPub = await app.inject({
      method: 'POST',
      url: `/api/plans/${planId}/publish`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: { confirmed: true }
    });
    expect(shortPub.statusCode).toBe(409);
    expect(shortPub.json().message).toContain('A-101');
    expect(shortPub.json().message).toContain('1/2');

    // 5. Assign 2nd invigilator (f2) to A-101 -> Publish now succeeds and sends role + co-invigilator in Email & WhatsApp
    await app.inject({
      method: 'PUT',
      url: `/api/exams/${examId}/rooms`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: {
        rooms: [
          {
            roomId: a101.id,
            invigilators: [
              { facultyId: f1, slotNo: 1, role: 'CHIEF_INVIGILATOR' },
              { facultyId: f2, slotNo: 2, role: 'INVIGILATOR' }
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

    const sentEmails: EmailMessage[] = [];
    const sentWhatsApps: WhatsAppMessage[] = [];
    setTestEmailSender(async (m) => {
      sentEmails.push(m);
    });
    setTestWhatsAppSender(async (m) => {
      sentWhatsApps.push(m);
    });

    const okPub = await app.inject({
      method: 'POST',
      url: `/api/plans/${planId}/publish`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: { confirmed: true }
    });
    expect(okPub.statusCode).toBe(200);

    const f1Email = sentEmails.find((e) => e.to === 'multifac1@smartseat.edu');
    const f2Email = sentEmails.find((e) => e.to === 'multifac2@smartseat.edu');
    expect(f1Email?.text).toContain('Chief Invigilator');
    expect(f1Email?.text).toContain('Prof. Multi Test 2');
    expect(f2Email?.text).toContain('Prof. Multi Test 1');

    const f1Wa = sentWhatsApps.find((w) => w.to === '+919876540001');
    const f2Wa = sentWhatsApps.find((w) => w.to === '+919876540002');
    expect(f1Wa?.body).toContain('Co-invigilator: Prof. Multi Test 2');
    expect(f2Wa?.body).toContain('Co-invigilator: Prof. Multi Test 1');

    // 6. Deactivating f2 while assigned in a published plan must be blocked (409)
    const deactRes = await app.inject({
      method: 'PATCH',
      url: `/api/admin/faculty/${f2}`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { isActive: false }
    });
    expect(deactRes.statusCode).toBe(409);
    expect(deactRes.json().error).toBe('FacultyAssignedInPublishedPlan');
  });
});
