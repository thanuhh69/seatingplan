import { describe, it, expect, beforeAll } from 'vitest';
import Fastify from 'fastify';
import { hashPassword, verifyPassword, signAccessToken, verifyAccessToken } from '../src/auth/jwt.js';
import { authenticate, requireRoles } from '../src/auth/middleware.js';
import { resetEnvCache } from '../src/config/env.js';

describe('JWT & password authentication utilities', () => {
  beforeAll(() => {
    process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://smartseat:test@localhost:5432/smartseat';
    process.env.JWT_SECRET = 'test_super_secret_jwt_key_at_least_32_chars';
    process.env.JWT_EXPIRES_IN = '1h';
    process.env.BCRYPT_ROUNDS = '4';
    resetEnvCache();
  });

  it('hashes and verifies passwords with bcrypt', async () => {
    const hash = await hashPassword('MySecurePass!23');
    expect(hash).not.toBe('MySecurePass!23');
    expect(await verifyPassword('MySecurePass!23', hash)).toBe(true);
    expect(await verifyPassword('WrongPassword', hash)).toBe(false);
  });

  it('signs and verifies access tokens with role claims', () => {
    const token = signAccessToken({
      sub: 'user-1',
      email: 'admin@smartseat.edu',
      name: 'Admin',
      role: 'ADMIN'
    });

    const decoded = verifyAccessToken(token);
    expect(decoded).toEqual({
      sub: 'user-1',
      email: 'admin@smartseat.edu',
      name: 'Admin',
      role: 'ADMIN'
    });
  });

  it('rejects tampered tokens', () => {
    const token = signAccessToken({
      sub: 'user-1',
      email: 'admin@smartseat.edu',
      name: 'Admin',
      role: 'ADMIN'
    });

    expect(() => verifyAccessToken(`${token}tampered`)).toThrow();
  });

  it('enforces authentication and role checks on routes', async () => {
    const app = Fastify();

    app.get('/admin-only', { preHandler: [authenticate, requireRoles('ADMIN')] }, async (req) => ({
      ok: true,
      role: req.authUser?.role
    }));

    app.get(
      '/exam-or-admin',
      { preHandler: [authenticate, requireRoles('ADMIN', 'EXAM_CELL')] },
      async (req) => ({ ok: true, role: req.authUser?.role })
    );

    const noAuth = await app.inject({ method: 'GET', url: '/admin-only' });
    expect(noAuth.statusCode).toBe(401);

    const facultyToken = signAccessToken({
      sub: 'fac-1',
      email: 'hod.cse@smartseat.edu',
      name: 'HOD CSE',
      role: 'FACULTY'
    });
    const forbidden = await app.inject({
      method: 'GET',
      url: '/admin-only',
      headers: { authorization: `Bearer ${facultyToken}` }
    });
    expect(forbidden.statusCode).toBe(403);

    const examCellToken = signAccessToken({
      sub: 'ec-1',
      email: 'examcell@smartseat.edu',
      name: 'Exam Cell',
      role: 'EXAM_CELL'
    });
    const allowed = await app.inject({
      method: 'GET',
      url: '/exam-or-admin',
      headers: { authorization: `Bearer ${examCellToken}` }
    });
    expect(allowed.statusCode).toBe(200);
    expect(allowed.json()).toEqual({ ok: true, role: 'EXAM_CELL' });

    await app.close();
  });
});
