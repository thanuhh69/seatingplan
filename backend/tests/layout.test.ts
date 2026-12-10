import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { disconnectPrisma, getPrisma } from '../src/db/prisma.js';

describe('Phase 5 Layout API & Manual Actions with Re-Validation', () => {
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

  it('serves room layout with GREEN/RED colors, searches roll numbers, and runs remove/block/unblock/assign/replace with validator', async () => {
    const prisma = getPrisma();
    const year = await prisma.academicYear.findFirstOrThrow({ where: { isActive: true } });
    const cse = await prisma.branch.findFirstOrThrow({
      where: { academicYearId: year.id, code: 'CSE' },
      include: { sections: true }
    });
    const a101 = await prisma.classroom.findUniqueOrThrow({ where: { name: 'A-101' } }); // 36 seats

    // Create SAME_SUBJECT exam for CSE Year 2 (34 total, 1 detained = 33 eligible <= 36 seats in A-101)
    const examRes = await app.inject({
      method: 'POST',
      url: '/api/exams',
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: {
        academicYearId: year.id,
        name: 'Phase 5 Layout Test Exam',
        type: 'MID2',
        date: '2026-12-12',
        session: 'FN',
        startTime: '09:30',
        endTime: '11:30',
        groups: [
          {
            branchId: cse.id,
            yearOfStudy: 2,
            sectionIds: cse.sections.filter((s) => s.yearOfStudy === 2).map((s) => s.id),
            subjectCode: 'CS202',
            subjectName: 'Discrete Math'
          }
        ]
      }
    });
    expect(examRes.statusCode).toBe(201);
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

    const genRes = await app.inject({
      method: 'POST',
      url: `/api/exams/${examId}/plans/generate`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: {}
    });
    expect(genRes.statusCode).toBe(201);
    const planId = genRes.json().plan.id as string;

    // 1. Fetch layout for A-101 (single query)
    const layoutRes = await app.inject({
      method: 'GET',
      url: `/api/plans/${planId}/rooms/${a101.id}/layout`,
      headers: { authorization: `Bearer ${examCellToken}` }
    });
    expect(layoutRes.statusCode).toBe(200);
    const layout = layoutRes.json();
    expect(layout.counters.totalBenches).toBe(18);
    expect(layout.counters.allocatedBenches).toBe(17); // 33 students / 2 per bench = 17 benches
    expect(layout.counters.notAllocatedBenches).toBe(1); // Col 3 Bench 7 empty
    expect(layout.counters.emptySeats).toBe(3); // 36 - 33 = 3

    // Verify strictly GREEN or RED colors
    const allBenches = layout.columns.flatMap((c: { benches: Array<{ color: string }> }) => c.benches);
    expect(allBenches.every((b: { color: string }) => b.color === 'GREEN' || b.color === 'RED')).toBe(true);

    // 2. Search roll number 24CSE001
    const searchRes = await app.inject({
      method: 'GET',
      url: `/api/plans/${planId}/search?regNo=24CSE001`,
      headers: { authorization: `Bearer ${examCellToken}` }
    });
    expect(searchRes.statusCode).toBe(200);
    const found = searchRes.json();
    expect(found.columnNo).toBe(1);
    expect(found.benchNo).toBe(1);

    // 3. Block empty bench Col 3 Bench 7 -> stays RED with blocked=true, validation still passes!
    const blockRes = await app.inject({
      method: 'POST',
      url: `/api/plans/${planId}/actions/block`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: { roomId: a101.id, columnNo: 3, benchNo: 7, reason: 'Broken desk' }
    });
    expect(blockRes.statusCode).toBe(201);
    expect(blockRes.json().validation.valid).toBe(true);

    // 4. Remove 24CSE001 -> validator check #1 fails (1 student missing)
    const removeRes = await app.inject({
      method: 'POST',
      url: `/api/plans/${planId}/actions/remove`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: { allocationId: found.allocationId }
    });
    expect(removeRes.statusCode).toBe(200);
    expect(removeRes.json().validation.valid).toBe(false);

    // Trying to assign 24CSE001 to blocked bench Col 3 Bench 7 -> rejected (409)
    const assignBlocked = await app.inject({
      method: 'POST',
      url: `/api/plans/${planId}/actions/assign`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: { roomId: a101.id, columnNo: 3, benchNo: 7, regNo: '24CSE001' }
    });
    expect(assignBlocked.statusCode).toBe(409);

    // 5. Unblock Col 3 Bench 7 and assign 24CSE001 there -> validator passes again!
    await app.inject({
      method: 'POST',
      url: `/api/plans/${planId}/actions/unblock`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: { roomId: a101.id, columnNo: 3, benchNo: 7 }
    });

    const assignRes = await app.inject({
      method: 'POST',
      url: `/api/plans/${planId}/actions/assign`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: { roomId: a101.id, columnNo: 3, benchNo: 7, regNo: '24CSE001' }
    });
    expect(assignRes.statusCode).toBe(201);
    expect(assignRes.json().validation.valid).toBe(true);

    // Duplicate assign of 24CSE001 rejected
    const dupAssign = await app.inject({
      method: 'POST',
      url: `/api/plans/${planId}/actions/assign`,
      headers: { authorization: `Bearer ${examCellToken}` },
      payload: { roomId: a101.id, columnNo: 1, benchNo: 1, regNo: '24CSE001' }
    });
    expect(dupAssign.statusCode).toBe(409);
  });
});
