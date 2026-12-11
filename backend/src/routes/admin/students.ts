import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getPrisma } from '../../db/prisma.js';
import { authenticate, requireRoles } from '../../auth/middleware.js';
import {
  buildPaginatedResult,
  getPaginationSkipTake,
  paginationQuerySchema
} from '../../lib/pagination.js';
import { writeAuditLog } from '../../lib/audit.js';
import {
  parseAndValidateStudentCsv,
  parseExcelBufferToCsvText,
  type CsvSectionLookup
} from '../../domain/studentCsv.js';
import { detectPostPublishStudentImpact } from '../../services/postPublishDetector.js';

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date of birth must be YYYY-MM-DD');

const studentQuerySchema = paginationQuerySchema.extend({
  academicYearId: z.string().optional(),
  branchId: z.string().optional(),
  sectionId: z.string().optional(),
  yearOfStudy: z.coerce.number().int().min(1).max(6).optional(),
  detainedOnly: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true')
});

const createStudentSchema = z.object({
  academicYearId: z.string().min(1, 'Academic year is required'),
  regNo: z
    .string()
    .trim()
    .min(2)
    .max(32)
    .regex(/^[A-Za-z0-9_-]+$/, 'Register number must contain only letters, digits, - or _'),
  name: z.string().trim().min(2).max(120),
  branchId: z.string().min(1),
  sectionId: z.string().min(1),
  yearOfStudy: z.coerce.number().int().min(1).max(6),
  dob: isoDate,
  email: z.string().trim().email().optional().or(z.literal(''))
});

const updateStudentSchema = z.object({
  regNo: z
    .string()
    .trim()
    .min(2)
    .max(32)
    .regex(/^[A-Za-z0-9_-]+$/)
    .optional(),
  name: z.string().trim().min(2).max(120).optional(),
  branchId: z.string().min(1).optional(),
  sectionId: z.string().min(1).optional(),
  yearOfStudy: z.coerce.number().int().min(1).max(6).optional(),
  dob: isoDate.optional(),
  email: z.string().trim().email().optional().or(z.literal('')).nullable(),
  isActive: z.boolean().optional()
});

const csvImportPreviewSchema = z
  .object({
    academicYearId: z.string().min(1, 'Academic year is required'),
    csvText: z.string().optional(),
    fileBase64: z.string().optional(),
    fileName: z.string().optional()
  })
  .refine(
    (v) => Boolean(v.csvText?.trim() || v.fileBase64?.trim()),
    'Provide either CSV text or an uploaded CSV/Excel file'
  );

const csvImportCommitSchema = z
  .object({
    academicYearId: z.string().min(1, 'Academic year is required'),
    csvText: z.string().optional(),
    fileBase64: z.string().optional(),
    fileName: z.string().optional(),
    skipErrors: z.boolean().optional().default(false)
  })
  .refine(
    (v) => Boolean(v.csvText?.trim() || v.fileBase64?.trim()),
    'Provide either CSV text or an uploaded CSV/Excel file'
  );

async function resolveImportCsvText(body: {
  csvText?: string;
  fileBase64?: string;
  fileName?: string;
}): Promise<string> {
  if (body.fileBase64 && body.fileBase64.trim()) {
    const cleanBase64 = body.fileBase64.includes(',')
      ? body.fileBase64.split(',').pop()!
      : body.fileBase64;
    const buf = Buffer.from(cleanBase64, 'base64');
    const lowerName = (body.fileName ?? '').toLowerCase();
    if (lowerName.endsWith('.xlsx')) {
      return parseExcelBufferToCsvText(buf);
    }
    if (lowerName.endsWith('.xls')) {
      throw new Error(
        'Legacy .xls binary format is not supported. Please save as .xlsx or .csv and re-upload.'
      );
    }
    return buf.toString('utf8');
  }
  return body.csvText ?? '';
}

async function loadCsvContext(academicYearId: string): Promise<{
  sectionLookups: CsvSectionLookup[];
  existingRegNos: Set<string>;
}> {
  const prisma = getPrisma();
  const [sections, existingStudents] = await Promise.all([
    prisma.section.findMany({
      where: { branch: { academicYearId } },
      select: {
        id: true,
        name: true,
        yearOfStudy: true,
        branch: { select: { id: true, code: true } }
      }
    }),
    prisma.student.findMany({
      where: { academicYearId },
      select: { regNo: true }
    })
  ]);

  return {
    sectionLookups: sections.map((s) => ({
      branchId: s.branch.id,
      branchCode: s.branch.code,
      sectionId: s.id,
      sectionName: s.name,
      yearOfStudy: s.yearOfStudy
    })),
    existingRegNos: new Set(existingStudents.map((s) => s.regNo.toUpperCase()))
  };
}

export async function studentRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    '/api/admin/students',
    { preHandler: [authenticate, requireRoles('ADMIN', 'EXAM_CELL')] },
    async (request, reply) => {
      const {
        page,
        pageSize,
        search,
        academicYearId,
        branchId,
        sectionId,
        yearOfStudy,
        detainedOnly
      } = studentQuerySchema.parse(request.query);
      const prisma = getPrisma();

      const where = {
        ...(academicYearId ? { academicYearId } : {}),
        ...(branchId ? { branchId } : {}),
        ...(sectionId ? { sectionId } : {}),
        ...(yearOfStudy ? { yearOfStudy } : {}),
        ...(detainedOnly ? { detentions: { some: { active: true } } } : {}),
        ...(search
          ? {
              OR: [
                { regNo: { contains: search, mode: 'insensitive' as const } },
                { name: { contains: search, mode: 'insensitive' as const } }
              ]
            }
          : {})
      };

      const { skip, take } = getPaginationSkipTake(page, pageSize);
      const [items, total] = await Promise.all([
        prisma.student.findMany({
          where,
          orderBy: [{ regNo: 'asc' }],
          skip,
          take,
          include: {
            academicYear: { select: { id: true, name: true } },
            branch: { select: { id: true, code: true, name: true } },
            section: { select: { id: true, name: true, yearOfStudy: true } },
            detentions: {
              where: { active: true },
              select: { id: true, fromDate: true, reason: true, active: true }
            }
          }
        }),
        prisma.student.count({ where })
      ]);

      return reply.send(buildPaginatedResult(items, total, page, pageSize));
    }
  );

  app.post(
    '/api/admin/students',
    { preHandler: [authenticate, requireRoles('ADMIN')] },
    async (request, reply) => {
      const body = createStudentSchema.parse(request.body);
      const prisma = getPrisma();

      // Verify section matches branch, yearOfStudy, and academicYear in 1 query
      const section = await prisma.section.findUnique({
        where: { id: body.sectionId },
        include: { branch: { select: { id: true, academicYearId: true } } }
      });

      if (
        !section ||
        section.branchId !== body.branchId ||
        section.branch.academicYearId !== body.academicYearId ||
        section.yearOfStudy !== body.yearOfStudy
      ) {
        return reply.code(400).send({
          error: 'ValidationError',
          message: 'Section does not match the selected academic year, branch, and year of study'
        });
      }

      const created = await prisma.$transaction(async (tx) => {
        const student = await tx.student.create({
          data: {
            academicYearId: body.academicYearId,
            regNo: body.regNo.toUpperCase(),
            name: body.name,
            branchId: body.branchId,
            sectionId: body.sectionId,
            yearOfStudy: body.yearOfStudy,
            dob: new Date(`${body.dob}T00:00:00.000Z`),
            email: body.email ? body.email : null
          },
          include: {
            branch: { select: { id: true, code: true, name: true } },
            section: { select: { id: true, name: true } }
          }
        });

        await writeAuditLog(tx, {
          actorUserId: request.authUser!.sub,
          actorRole: request.authUser!.role,
          action: 'STUDENT_CREATE',
          entityType: 'student',
          entityId: student.id,
          afterSummary: {
            regNo: student.regNo,
            branchId: student.branchId,
            sectionId: student.sectionId,
            yearOfStudy: student.yearOfStudy
          },
          ipAddress: request.ip
        });

        return student;
      });

      await detectPostPublishStudentImpact({
        studentId: created.id,
        sectionIds: [created.sectionId],
        changeType: 'NEW_STUDENT_ADDED',
        summary: `New student ${created.regNo} (${created.name}) was added to section ${created.section.name}.`
      });

      return reply.code(201).send(created);
    }
  );

  app.patch(
    '/api/admin/students/:id',
    { preHandler: [authenticate, requireRoles('ADMIN')] },
    async (request, reply) => {
      const { id } = z.object({ id: z.string().min(1) }).parse(request.params);
      const body = updateStudentSchema.parse(request.body);
      const prisma = getPrisma();

      const existing = await prisma.student.findUnique({ where: { id } });
      if (!existing) {
        return reply.code(404).send({ error: 'NotFound', message: 'Student not found' });
      }

      const nextBranchId = body.branchId ?? existing.branchId;
      const nextSectionId = body.sectionId ?? existing.sectionId;
      const nextYear = body.yearOfStudy ?? existing.yearOfStudy;

      if (body.branchId || body.sectionId || body.yearOfStudy) {
        const section = await prisma.section.findUnique({
          where: { id: nextSectionId },
          include: { branch: { select: { academicYearId: true } } }
        });
        if (
          !section ||
          section.branchId !== nextBranchId ||
          section.branch.academicYearId !== existing.academicYearId ||
          section.yearOfStudy !== nextYear
        ) {
          return reply.code(400).send({
            error: 'ValidationError',
            message: 'Section does not match the student academic year, branch, and year of study'
          });
        }
      }

      const updated = await prisma.$transaction(async (tx) => {
        const student = await tx.student.update({
          where: { id },
          data: {
            regNo: body.regNo ? body.regNo.toUpperCase() : undefined,
            name: body.name,
            branchId: body.branchId,
            sectionId: body.sectionId,
            yearOfStudy: body.yearOfStudy,
            dob: body.dob ? new Date(`${body.dob}T00:00:00.000Z`) : undefined,
            email: body.email === undefined ? undefined : body.email || null,
            isActive: body.isActive
          }
        });

        await writeAuditLog(tx, {
          actorUserId: request.authUser!.sub,
          actorRole: request.authUser!.role,
          action: 'STUDENT_UPDATE',
          entityType: 'student',
          entityId: student.id,
          beforeSummary: {
            regNo: existing.regNo,
            sectionId: existing.sectionId,
            isActive: existing.isActive
          },
          afterSummary: {
            regNo: student.regNo,
            sectionId: student.sectionId,
            isActive: student.isActive
          },
          ipAddress: request.ip
        });

        return student;
      });

      if (
        existing.sectionId !== updated.sectionId ||
        existing.isActive !== updated.isActive
      ) {
        await detectPostPublishStudentImpact({
          studentId: updated.id,
          sectionIds: [existing.sectionId, updated.sectionId],
          changeType: 'STUDENT_SECTION_OR_STATUS_CHANGED',
          summary: `Student ${updated.regNo} (${updated.name}) section or active status was updated.`
        });
      }

      return reply.send(updated);
    }
  );

  app.delete(
    '/api/admin/students/:id',
    { preHandler: [authenticate, requireRoles('ADMIN')] },
    async (request, reply) => {
      const { id } = z.object({ id: z.string().min(1) }).parse(request.params);
      const prisma = getPrisma();

      const existing = await prisma.student.findUnique({ where: { id } });
      if (!existing) {
        return reply.code(404).send({ error: 'NotFound', message: 'Student not found' });
      }

      await prisma.$transaction(async (tx) => {
        await tx.student.delete({ where: { id } });
        await writeAuditLog(tx, {
          actorUserId: request.authUser!.sub,
          actorRole: request.authUser!.role,
          action: 'STUDENT_DELETE',
          entityType: 'student',
          entityId: id,
          beforeSummary: { regNo: existing.regNo, name: existing.name },
          ipAddress: request.ip
        });
      });

      return reply.code(204).send();
    }
  );

  app.post(
    '/api/admin/students/import/preview',
    { preHandler: [authenticate, requireRoles('ADMIN')] },
    async (request, reply) => {
      const body = csvImportPreviewSchema.parse(request.body);
      const prisma = getPrisma();

      const year = await prisma.academicYear.findUnique({
        where: { id: body.academicYearId }
      });
      if (!year) {
        return reply.code(404).send({ error: 'NotFound', message: 'Academic year not found' });
      }

      const { sectionLookups, existingRegNos } = await loadCsvContext(body.academicYearId);
      try {
        const csvText = await resolveImportCsvText(body);
        const preview = parseAndValidateStudentCsv(
          csvText,
          sectionLookups,
          existingRegNos
        );
        return reply.send(preview);
      } catch (err) {
        return reply.code(400).send({
          error: 'CsvParseError',
          message: err instanceof Error ? err.message : 'Unable to parse student file'
        });
      }
    }
  );

  app.post(
    '/api/admin/students/import/commit',
    { preHandler: [authenticate, requireRoles('ADMIN')] },
    async (request, reply) => {
      const body = csvImportCommitSchema.parse(request.body);
      const prisma = getPrisma();

      const year = await prisma.academicYear.findUnique({
        where: { id: body.academicYearId }
      });
      if (!year) {
        return reply.code(404).send({ error: 'NotFound', message: 'Academic year not found' });
      }

      const { sectionLookups, existingRegNos } = await loadCsvContext(body.academicYearId);
      let preview;
      try {
        const csvText = await resolveImportCsvText(body);
        preview = parseAndValidateStudentCsv(
          csvText,
          sectionLookups,
          existingRegNos
        );
      } catch (err) {
        return reply.code(400).send({
          error: 'CsvParseError',
          message: err instanceof Error ? err.message : 'Unable to parse student file'
        });
      }

      if (preview.errorCount > 0 && !body.skipErrors) {
        return reply.code(400).send({
          error: 'ImportValidationFailed',
          message: `Found ${preview.errorCount} row error(s). Fix them or enable skipErrors to import valid rows only.`,
          preview
        });
      }

      const validRows = preview.rows.filter(
        (r) => r.errors.length === 0 && r.branchId && r.sectionId
      );

      if (validRows.length === 0) {
        return reply.code(400).send({
          error: 'NoValidRows',
          message: 'No valid student rows to import',
          preview
        });
      }

      // Single bulk insert inside transaction (never one insert per row)
      const insertedCount = await prisma.$transaction(async (tx) => {
        const result = await tx.student.createMany({
          data: validRows.map((row) => ({
            academicYearId: body.academicYearId,
            regNo: row.regNo,
            name: row.name,
            branchId: row.branchId!,
            sectionId: row.sectionId!,
            yearOfStudy: row.yearOfStudy,
            dob: new Date(`${row.dob}T00:00:00.000Z`),
            email: row.email
          }))
        });

        await writeAuditLog(tx, {
          actorUserId: request.authUser!.sub,
          actorRole: request.authUser!.role,
          action: 'STUDENT_CSV_IMPORT',
          entityType: 'student',
          entityId: body.academicYearId,
          afterSummary: {
            academicYearId: body.academicYearId,
            totalRows: preview.totalRows,
            insertedCount: result.count,
            skippedErrorRows: preview.errorCount
          },
          ipAddress: request.ip
        });

        return result.count;
      });

      await detectPostPublishStudentImpact({
        sectionIds: validRows.map((r) => r.sectionId!).filter(Boolean),
        changeType: 'STUDENTS_BULK_IMPORTED',
        summary: `${insertedCount} new student(s) were bulk-imported via CSV.`
      });

      // Verify imported records exist in DB against uploaded register numbers
      const importedRegNos = validRows.map((r) => r.regNo);
      const verifiedCount = await prisma.student.count({
        where: {
          academicYearId: body.academicYearId,
          regNo: { in: importedRegNos }
        }
      });

      const failedRows = preview.rows
        .filter((r) => r.errors.length > 0)
        .map((r) => ({
          rowNumber: r.rowNumber,
          regNo: r.regNo,
          name: r.name,
          errors: r.errors
        }));

      return reply.code(201).send({
        insertedCount,
        verifiedCount,
        skippedErrorRows: preview.errorCount,
        duplicateCount: preview.duplicateCount,
        totalRows: preview.totalRows,
        failedRows
      });
    }
  );
}
