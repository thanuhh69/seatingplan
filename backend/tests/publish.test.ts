import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { disconnectPrisma, getPrisma } from '../src/db/prisma.js';

describe('Phase 6 Approve, Publish, Versions, Snapshots & Audit Log', () => {
  let app: FastifyInstance;
  let adminToken: string;
  let examCellToken: string;
  let examId: string | null = null;
  let originalA101Benches: number[] | null = null;
  let a101Id: string | null = null;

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

  afterAll(async () => {
    const prisma = getPrisma();
    if (a101Id && originalA101Benches) {
      await app.inject({
        method: 'PATCH',
        url: `/api/admin/classrooms/${a101Id}`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { benchesPerColumn: originalA101Benches, studentsPerBench: 2 }
      });
    }
    if (examId) {
      await prisma.exam.delete({ where: { id: examId } }).catch(() => {});
    }
    await app.close();
    await disconnectPrisma();
  });

  it('blocks invalid approval/publish, supersedes old version on v2 publish, and preserves room snapshot after classroom edit', async () => {
    const prisma = getPrisma();
    const year = await prisma.academicYear.findFirstOrThrow({ where: { isActive: true } });
    const cse = await prisma.branch.findFirstOrThrow({
      where: { academicYearId: year.id, code: 'CSE' },
      include: { sections: true }
    });
    const a101 = await prisma.classroom.findUniqueOrThrow({ where: { name: 'A-101' } });
    a101Id = a101.id;
    originalA101Benches = [...a101.benchesPerColumn]; // [6, 5, 7]

    const examRes = await app.inject({
      method: 'POST',
      url: '/api/exams',
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: {
        academicYearId: year.id,
        name: 'Phase 6 Publish Governance Test',
        type: 'MID1',
        date: '2026-12-18',
        session: 'FN',
        startTime: '09:30',
        endTime: '11:30',
        groups: [
          {
            branchId: cse.id,
            yearOfStudy: 2,
            sectionIds: cse.sections.filter((s) => s.yearOfStudy === 2).map((s) => s.id),
            subjectCode: 'CS205',
            subjectName: 'Computer Organization'
          }
        ]
      }
    });
    expect(examRes.statusCode).toBe(201);
    examId = examRes.json().exam.id;

    const activeInvigs = await prisma.faculty.findMany({
      where: { isActive: true, role: 'INVIGILATOR' },
      take: 2,
      select: { id: true }
    });

    await app.inject({
      method: 'PUT',
      url: `/api/exams/${examId}/rooms`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: {
        rooms: [
          {
            roomId: a101.id,
            invigilators: activeInvigs.map((f, idx) => ({ facultyId: f.id, slotNo: idx + 1 }))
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

    // Generate v1
    const gen1 = await app.inject({
      method: 'POST',
      url: `/api/exams/${examId}/plans/generate`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: {}
    });
    const v1Id = gen1.json().plan.id as string;

    // Remove one student so validation fails -> approve must be BLOCKED (400)
    const search = await app.inject({
      method: 'GET',
      url: `/api/plans/${v1Id}/search?regNo=24CSE001`,
      headers: { authorization: `Bearer ${examCellToken}` }
    });
    await app.inject({
      method: 'POST',
      url: `/api/plans/${v1Id}/actions/remove`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: { allocationId: search.json().allocationId }
    });

    const blockedApprove = await app.inject({
      method: 'POST',
      url: `/api/plans/${v1Id}/approve`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: { confirmed: true }
    });
    expect(blockedApprove.statusCode).toBe(400);
    expect(blockedApprove.json().message).toMatch(/Approval blocked/);

    // Re-assign student so validation passes -> Approve & Publish v1
    await app.inject({
      method: 'POST',
      url: `/api/plans/${v1Id}/actions/assign`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: { roomId: a101.id, columnNo: 1, benchNo: 1, regNo: '24CSE001' }
    });

    const approve1 = await app.inject({
      method: 'POST',
      url: `/api/plans/${v1Id}/approve`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: { confirmed: true }
    });
    expect(approve1.statusCode).toBe(200);
    expect(approve1.json().plan.status).toBe('APPROVED');

    const publish1 = await app.inject({
      method: 'POST',
      url: `/api/plans/${v1Id}/publish`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: { confirmed: true }
    });
    expect(publish1.statusCode).toBe(200);
    expect(publish1.json().plan.status).toBe('PUBLISHED');

    // Published plan cannot be manually edited (409)
    const editPublished = await app.inject({
      method: 'POST',
      url: `/api/plans/${v1Id}/actions/block`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: { roomId: a101.id, columnNo: 3, benchNo: 7 }
    });
    expect(editPublished.statusCode).toBe(409);

    // Reconfigure classroom A-101 to [4, 4] AFTER publish -> v1 layout MUST still show original [6, 5, 7] (18 benches)!
    await app.inject({
      method: 'PATCH',
      url: `/api/admin/classrooms/${a101.id}`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { benchesPerColumn: [4, 4], studentsPerBench: 2 }
    });

    const v1Layout = await app.inject({
      method: 'GET',
      url: `/api/plans/${v1Id}/rooms/${a101.id}/layout`,
      headers: { authorization: `Bearer ${examCellToken}` }
    });
    expect(v1Layout.statusCode).toBe(200);
    expect(v1Layout.json().columns.length).toBe(3);
    expect(v1Layout.json().counters.totalBenches).toBe(18);

    // Restore A-101 before generating v2 & publishing -> v1 becomes SUPERSEDED
    await app.inject({
      method: 'PATCH',
      url: `/api/admin/classrooms/${a101.id}`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { benchesPerColumn: originalA101Benches, studentsPerBench: 2 }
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
    const publish2 = await app.inject({
      method: 'POST',
      url: `/api/plans/${v2Id}/publish`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: { confirmed: true }
    });
    expect(publish2.statusCode).toBe(200);
    expect(publish2.json().replacesVersion).toBe(1);

    const v1After = await prisma.seatingPlan.findUniqueOrThrow({ where: { id: v1Id } });
    expect(v1After.status).toBe('SUPERSEDED');

    // Audit log API returns recent actions
    const auditRes = await app.inject({
      method: 'GET',
      url: '/api/audit-logs?action=SEATING_PLAN_PUBLISH&page=1&pageSize=10',
      headers: { authorization: `Bearer ${examCellToken}` }
    });
    expect(auditRes.statusCode).toBe(200);
    expect(auditRes.json().items.length).toBeGreaterThanOrEqual(2);
  });
});
