import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getPrisma } from '../db/prisma.js';
import { signAccessToken, verifyPassword } from '../auth/jwt.js';
import { authenticate, requireRoles } from '../auth/middleware.js';

const loginSchema = z.object({
  email: z.string().trim().email('Valid email address is required'),
  password: z.string().min(1, 'Password is required')
});

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/auth/login', async (request, reply) => {
    const body = loginSchema.parse(request.body);
    const email = body.email.toLowerCase();
    const prisma = getPrisma();

    const user = await prisma.user.findUnique({
      where: { email },
      include: {
        faculty: {
          include: {
            branch: { select: { id: true, code: true, name: true } },
            reportPermission: true
          }
        }
      }
    });

    if (!user || !user.isActive) {
      return reply.code(401).send({
        error: 'Unauthorized',
        message: 'Invalid email or password'
      });
    }

    const passwordValid = await verifyPassword(body.password, user.passwordHash);
    if (!passwordValid) {
      return reply.code(401).send({
        error: 'Unauthorized',
        message: 'Invalid email or password'
      });
    }

    const token = signAccessToken({
      sub: user.id,
      email: user.email,
      name: user.name,
      role: user.role
    });

    await prisma.auditLog.create({
      data: {
        actorUserId: user.id,
        actorRole: user.role,
        action: 'AUTH_LOGIN',
        entityType: 'user',
        entityId: user.id,
        afterSummary: { email: user.email, role: user.role },
        ipAddress: request.ip
      }
    });

    return reply.send({
      token,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        faculty: user.faculty
          ? {
              id: user.faculty.id,
              role: user.faculty.role,
              branch: user.faculty.branch,
              reportPermission: user.faculty.reportPermission
            }
          : null
      }
    });
  });

  app.get(
    '/api/auth/me',
    { preHandler: [authenticate] },
    async (request, reply) => {
      const prisma = getPrisma();
      const user = await prisma.user.findUnique({
        where: { id: request.authUser!.sub },
        include: {
          faculty: {
            include: {
              branch: { select: { id: true, code: true, name: true } },
              reportPermission: true
            }
          }
        }
      });

      if (!user || !user.isActive) {
        return reply.code(401).send({
          error: 'Unauthorized',
          message: 'Account no longer active'
        });
      }

      return reply.send({
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          faculty: user.faculty
            ? {
                id: user.faculty.id,
                role: user.faculty.role,
                branch: user.faculty.branch,
                reportPermission: user.faculty.reportPermission
              }
            : null
        }
      });
    }
  );

  // Role-check verification endpoints for Phase 1 dashboard overview
  app.get(
    '/api/overview/stats',
    { preHandler: [authenticate, requireRoles('ADMIN', 'EXAM_CELL', 'FACULTY')] },
    async (_request, reply) => {
      const prisma = getPrisma();
      const [academicYears, branches, sections, students, classrooms, faculty, exams] =
        await Promise.all([
          prisma.academicYear.count(),
          prisma.branch.count(),
          prisma.section.count(),
          prisma.student.count(),
          prisma.classroom.count(),
          prisma.faculty.count(),
          prisma.exam.count()
        ]);

      return reply.send({
        academicYears,
        branches,
        sections,
        students,
        classrooms,
        faculty,
        exams
      });
    }
  );
}
