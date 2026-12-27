import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import { ZodError } from 'zod';
import { Prisma } from '@prisma/client';
import { getEnv } from './config/env.js';
import { healthRoutes } from './routes/health.js';
import { authRoutes } from './routes/auth.js';
import { academicYearRoutes } from './routes/admin/academicYears.js';
import { branchRoutes } from './routes/admin/branches.js';
import { sectionRoutes } from './routes/admin/sections.js';
import { studentRoutes } from './routes/admin/students.js';
import { detentionRoutes } from './routes/admin/detentions.js';
import { classroomRoutes } from './routes/admin/classrooms.js';
import { facultyRoutes } from './routes/admin/faculty.js';
import { examRoutes } from './routes/exams.js';
import { planGenerationRoutes } from './routes/plans.js';
import { layoutRoutes } from './routes/layout.js';
import { publishRoutes, registerPostPublishHook } from './routes/publish.js';
import { reportRoutes } from './routes/reports.js';
import { notificationRoutes } from './routes/notifications.js';
import { publicLookupRoutes } from './routes/publicLookup.js';
import { demoResetRoutes } from './routes/demoReset.js';
import { dispatchPublishNotifications } from './services/notifications.js';

export function buildApp(): FastifyInstance {
  const env = getEnv();
  const app = Fastify({
    logger: env.NODE_ENV === 'development'
  });

  app.register(cors, {
    origin: env.CORS_ORIGIN.split(',')
      .map((s) => s.trim().replace(/\/+$/, ''))
      .filter(Boolean),
    credentials: true
  });

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof ZodError) {
      const details = error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message
      }));
      const summary = details
        .slice(0, 3)
        .map((d) => (d.path ? `${d.path}: ${d.message}` : d.message))
        .join('; ');
      return reply.code(400).send({
        error: 'ValidationError',
        message: summary || 'Invalid request input',
        details
      });
    }

    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2002') {
        return reply.code(409).send({
          error: 'Conflict',
          message: 'A record with these unique values already exists'
        });
      }
      if (error.code === 'P2003') {
        return reply.code(400).send({
          error: 'ReferenceError',
          message: 'Referenced record does not exist or cannot be removed while in use'
        });
      }
      if (error.code === 'P2025') {
        return reply.code(404).send({
          error: 'NotFound',
          message: 'Requested record was not found'
        });
      }
    }

    app.log.error(error);
    const statusCode =
      typeof (error as { statusCode?: unknown }).statusCode === 'number'
        ? (error as { statusCode: number }).statusCode
        : 500;
    const errorMessage = error instanceof Error ? error.message : 'Request failed';
    return reply.code(statusCode).send({
      error: statusCode >= 500 ? 'InternalServerError' : 'RequestError',
      message: statusCode >= 500 ? 'An unexpected error occurred' : errorMessage
    });
  });

  app.register(healthRoutes);
  app.register(authRoutes);
  app.register(academicYearRoutes);
  app.register(branchRoutes);
  app.register(sectionRoutes);
  app.register(studentRoutes);
  app.register(detentionRoutes);
  app.register(classroomRoutes);
  app.register(facultyRoutes);
  app.register(examRoutes);
  app.register(planGenerationRoutes);
  app.register(layoutRoutes);
  registerPostPublishHook(dispatchPublishNotifications);

  app.register(publishRoutes);
  app.register(reportRoutes);
  app.register(notificationRoutes);
  app.register(publicLookupRoutes);
  app.register(demoResetRoutes);

  return app;
}
