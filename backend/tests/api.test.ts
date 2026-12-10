import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { disconnectPrisma, getPrisma } from '../src/db/prisma.js';

describe('SmartSeat API & Database integration (Phase 1)', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = buildApp();
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await disconnectPrisma();
  });

  it('GET /api/health confirms PostgreSQL connectivity', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.status).toBe('ok');
    expect(body.database).toBe('connected');
  });

  it('POST /api/auth/login validates input with Zod and rejects bad credentials', async () => {
    const badInput = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'not-an-email', password: '' }
    });
    expect(badInput.statusCode).toBe(400);
    expect(badInput.json().error).toBe('ValidationError');

    const badPass = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'admin@smartseat.edu', password: 'WrongPassword!' }
    });
    expect(badPass.statusCode).toBe(401);
  });

  it('authenticates seeded ADMIN, EXAM_CELL, and FACULTY accounts and loads overview stats', async () => {
    const password = process.env.SEED_DEMO_PASSWORD || 'SmartSeat@123';

    for (const expected of [
      { email: 'admin@smartseat.edu', role: 'ADMIN' },
      { email: 'examcell@smartseat.edu', role: 'EXAM_CELL' },
      { email: 'hod.cse@smartseat.edu', role: 'FACULTY' }
    ]) {
      const loginRes = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: expected.email, password }
      });
      expect(loginRes.statusCode).toBe(200);
      const { token, user } = loginRes.json();
      expect(typeof token).toBe('string');
      expect(user.role).toBe(expected.role);

      const meRes = await app.inject({
        method: 'GET',
        url: '/api/auth/me',
        headers: { authorization: `Bearer ${token}` }
      });
      expect(meRes.statusCode).toBe(200);
      expect(meRes.json().user.email).toBe(expected.email);

      if (expected.role === 'ADMIN') {
        const statsRes = await app.inject({
          method: 'GET',
          url: '/api/overview/stats',
          headers: { authorization: `Bearer ${token}` }
        });
        expect(statsRes.statusCode).toBe(200);
        expect(statsRes.json()).toMatchObject({
          academicYears: 1,
          branches: 3,
          students: 300,
          classrooms: 8,
          faculty: 10
        });
      }
    }
  });

  it('verifies seeded data invariants and PostgreSQL CHECK constraints', async () => {
    const prisma = getPrisma();

    const [drawingHalls, hods, rooms] = await Promise.all([
      prisma.classroom.count({ where: { type: 'DRAWING_HALL' } }),
      prisma.faculty.count({ where: { role: 'HOD' } }),
      prisma.classroom.findMany()
    ]);

    expect(drawingHalls).toBe(1);
    expect(hods).toBe(3);
    expect(rooms.length).toBe(8);

    // Every seeded room has accurate calculated capacity and unequal columns
    for (const room of rooms) {
      const sumBenches = room.benchesPerColumn.reduce((a, b) => a + b, 0);
      expect(room.totalBenches).toBe(sumBenches);
      expect(room.capacity).toBe(sumBenches * room.studentsPerBench);
      expect(new Set(room.benchesPerColumn).size).toBeGreaterThan(1);
    }

    // PostgreSQL CHECK constraint rejects DRAWING_HALL with 2 students per bench
    await expect(
      prisma.$executeRaw`
        INSERT INTO classroom (
          id, name, building, floor, type, num_columns, benches_per_column,
          students_per_bench, total_benches, capacity, is_available, created_at, updated_at
        ) VALUES (
          'chk_test_invalid_dh', 'DH-BAD', 'Test', 0, 'DRAWING_HALL', 2, ARRAY[5, 5],
          2, 10, 20, true, NOW(), NOW()
        )
      `
    ).rejects.toThrow();
  });
});
