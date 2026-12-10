import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { getPrisma } from '../db/prisma.js';
import { authenticate, requireRoles } from '../auth/middleware.js';
import { loadPlanReportBundle } from '../services/reportData.js';
import {
  generateAttendanceSheetsPdf,
  generateBulkReportsZip,
  generateClassroomSeatingPdf,
  generateMasterReportPdf,
  generateSeatingExcelWorkbook,
  generateStudentWisePdf
} from '../services/reportGenerators.js';

type ReportKind = 'master' | 'room-pdf' | 'attendance' | 'student-wise' | 'excel' | 'bulk-zip';

async function resolveFacultyReportAccess(
  request: FastifyRequest,
  reply: FastifyReply,
  kind: ReportKind
): Promise<{ allowed: boolean; branchId: string | null }> {
  const user = request.authUser!;
  if (user.role === 'ADMIN' || user.role === 'EXAM_CELL') {
    return { allowed: true, branchId: null };
  }

  // FACULTY role: check FacultyReportPermission
  const prisma = getPrisma();
  const faculty = await prisma.faculty.findUnique({
    where: { userId: user.sub },
    include: { reportPermission: true }
  });

  if (!faculty || !faculty.reportPermission) {
    await reply.code(403).send({
      error: 'Forbidden',
      message: 'No report permissions assigned to your faculty account'
    });
    return { allowed: false, branchId: null };
  }

  const p = faculty.reportPermission;
  const permitted =
    (kind === 'master' && p.canViewMaster) ||
    (kind === 'room-pdf' && p.canViewRoomPdf) ||
    (kind === 'attendance' && p.canViewAttendance) ||
    (kind === 'student-wise' && p.canViewStudentList) ||
    (kind === 'excel' && (p.canViewMaster || p.canViewStudentList)) ||
    (kind === 'bulk-zip' &&
      p.canViewMaster &&
      p.canViewRoomPdf &&
      p.canViewAttendance &&
      p.canViewStudentList);

  if (!permitted) {
    await reply.code(403).send({
      error: 'Forbidden',
      message: `Your faculty account does not have permission to access the "${kind}" report`
    });
    return { allowed: false, branchId: null };
  }

  return {
    allowed: true,
    branchId: p.branchOnly ? faculty.branchId : null
  };
}

export async function reportRoutes(app: FastifyInstance): Promise<void> {
  // JSON preview of Master & Student-wise report data (respects faculty permissions!)
  app.get(
    '/api/plans/:planId/reports/master',
    { preHandler: [authenticate, requireRoles('ADMIN', 'EXAM_CELL', 'FACULTY')] },
    async (request, reply) => {
      const access = await resolveFacultyReportAccess(request, reply, 'master');
      if (!access.allowed) return;

      const { planId } = z.object({ planId: z.string().min(1) }).parse(request.params);
      const { format } = z
        .object({ format: z.enum(['json', 'pdf']).optional().default('json') })
        .parse(request.query);

      const bundle = await loadPlanReportBundle(planId, { branchId: access.branchId });
      if (!bundle) {
        return reply.code(404).send({ error: 'NotFound', message: 'Seating plan not found' });
      }

      if (format === 'pdf') {
        const pdf = await generateMasterReportPdf(bundle);
        return reply
          .header('Content-Type', 'application/pdf')
          .header('Content-Disposition', `attachment; filename="master-report-v${bundle.version}.pdf"`)
          .send(pdf);
      }

      return reply.send({
        exam: bundle.exam,
        planVersion: bundle.version,
        status: bundle.status,
        branchScope: bundle.branchFilterCode,
        totalStudents: bundle.allocations.length,
        rows: bundle.masterRows
      });
    }
  );

  app.get(
    '/api/plans/:planId/reports/classroom-pdf',
    { preHandler: [authenticate, requireRoles('ADMIN', 'EXAM_CELL', 'FACULTY')] },
    async (request, reply) => {
      const access = await resolveFacultyReportAccess(request, reply, 'room-pdf');
      if (!access.allowed) return;

      const { planId } = z.object({ planId: z.string().min(1) }).parse(request.params);
      const { roomId } = z.object({ roomId: z.string().optional() }).parse(request.query);

      const bundle = await loadPlanReportBundle(planId, {
        branchId: access.branchId,
        roomId: roomId || null
      });
      if (!bundle || bundle.rooms.length === 0) {
        return reply.code(404).send({ error: 'NotFound', message: 'Plan or room not found' });
      }

      const pdf = await generateClassroomSeatingPdf(bundle);
      const suffix = roomId ? bundle.rooms[0].name.replace(/[^A-Za-z0-9_-]/g, '_') : 'all-rooms';
      return reply
        .header('Content-Type', 'application/pdf')
        .header(
          'Content-Disposition',
          `attachment; filename="classroom-seating-${suffix}-v${bundle.version}.pdf"`
        )
        .send(pdf);
    }
  );

  app.get(
    '/api/plans/:planId/reports/attendance-pdf',
    { preHandler: [authenticate, requireRoles('ADMIN', 'EXAM_CELL', 'FACULTY')] },
    async (request, reply) => {
      const access = await resolveFacultyReportAccess(request, reply, 'attendance');
      if (!access.allowed) return;

      const { planId } = z.object({ planId: z.string().min(1) }).parse(request.params);
      const { roomId } = z.object({ roomId: z.string().optional() }).parse(request.query);

      const bundle = await loadPlanReportBundle(planId, {
        branchId: access.branchId,
        roomId: roomId || null
      });
      if (!bundle) {
        return reply.code(404).send({ error: 'NotFound', message: 'Seating plan not found' });
      }

      const pdf = await generateAttendanceSheetsPdf(bundle);
      return reply
        .header('Content-Type', 'application/pdf')
        .header(
          'Content-Disposition',
          `attachment; filename="attendance-sheets-v${bundle.version}.pdf"`
        )
        .send(pdf);
    }
  );

  app.get(
    '/api/plans/:planId/reports/student-wise',
    { preHandler: [authenticate, requireRoles('ADMIN', 'EXAM_CELL', 'FACULTY')] },
    async (request, reply) => {
      const access = await resolveFacultyReportAccess(request, reply, 'student-wise');
      if (!access.allowed) return;

      const { planId } = z.object({ planId: z.string().min(1) }).parse(request.params);
      const { format } = z
        .object({ format: z.enum(['json', 'pdf']).optional().default('pdf') })
        .parse(request.query);

      const bundle = await loadPlanReportBundle(planId, { branchId: access.branchId });
      if (!bundle) {
        return reply.code(404).send({ error: 'NotFound', message: 'Seating plan not found' });
      }

      if (format === 'pdf') {
        const pdf = await generateStudentWisePdf(bundle);
        return reply
          .header('Content-Type', 'application/pdf')
          .header(
            'Content-Disposition',
            `attachment; filename="student-wise-v${bundle.version}.pdf"`
          )
          .send(pdf);
      }

      return reply.send({
        exam: bundle.exam,
        planVersion: bundle.version,
        branchScope: bundle.branchFilterCode,
        allocations: bundle.allocations
      });
    }
  );

  app.get(
    '/api/plans/:planId/reports/excel',
    { preHandler: [authenticate, requireRoles('ADMIN', 'EXAM_CELL', 'FACULTY')] },
    async (request, reply) => {
      const access = await resolveFacultyReportAccess(request, reply, 'excel');
      if (!access.allowed) return;

      const { planId } = z.object({ planId: z.string().min(1) }).parse(request.params);
      const bundle = await loadPlanReportBundle(planId, { branchId: access.branchId });
      if (!bundle) {
        return reply.code(404).send({ error: 'NotFound', message: 'Seating plan not found' });
      }

      const xlsx = await generateSeatingExcelWorkbook(bundle);
      return reply
        .header(
          'Content-Type',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        )
        .header(
          'Content-Disposition',
          `attachment; filename="smartseat-reports-v${bundle.version}.xlsx"`
        )
        .send(xlsx);
    }
  );

  app.get(
    '/api/plans/:planId/reports/bulk-zip',
    { preHandler: [authenticate, requireRoles('ADMIN', 'EXAM_CELL', 'FACULTY')] },
    async (request, reply) => {
      const access = await resolveFacultyReportAccess(request, reply, 'bulk-zip');
      if (!access.allowed) return;

      const { planId } = z.object({ planId: z.string().min(1) }).parse(request.params);
      const bundle = await loadPlanReportBundle(planId, { branchId: access.branchId });
      if (!bundle) {
        return reply.code(404).send({ error: 'NotFound', message: 'Seating plan not found' });
      }

      const zipBuf = await generateBulkReportsZip(bundle);
      return reply
        .header('Content-Type', 'application/zip')
        .header(
          'Content-Disposition',
          `attachment; filename="smartseat-bulk-reports-v${bundle.version}.zip"`
        )
        .send(zipBuf);
    }
  );
}
