import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getPrisma } from '../db/prisma.js';
import { writeAuditLog } from '../lib/audit.js';
import {
  checkLookupRateAndLockout,
  clearLookupFailures,
  recordLookupFailure
} from '../lib/lookupRateLimit.js';
import { generateStudentSeatSlipPdf } from '../services/reportGenerators.js';
import type { RoomSnapshotEntry } from './plans.js';

const lookupSchema = z.object({
  regNo: z.string().trim().min(2, 'Register number is required').max(32),
  dob: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date of birth must be YYYY-MM-DD')
});

const seatSlipSchema = lookupSchema.extend({
  planId: z.string().min(1, 'Plan ID is required')
});

const NEUTRAL_NO_SEAT_MESSAGE =
  'No seat allocated for this exam. Please contact the Examination Cell.';

async function verifyStudentByRegNoAndDob(regNoUpper: string, dobStr: string) {
  const prisma = getPrisma();
  const dobDate = new Date(`${dobStr}T00:00:00.000Z`);

  // Match student across active academic year first, then most recent year
  return prisma.student.findFirst({
    where: {
      regNo: { equals: regNoUpper, mode: 'insensitive' },
      dob: dobDate
    },
    orderBy: [{ academicYear: { isActive: 'desc' } }, { academicYear: { startDate: 'desc' } }],
    include: {
      branch: { select: { code: true, name: true } },
      section: { select: { name: true } }
    }
  });
}

export async function publicLookupRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/public/student-lookup', async (request, reply) => {
    const body = lookupSchema.parse(request.body);
    const regNoUpper = body.regNo.toUpperCase();
    const ip = request.ip;
    const prisma = getPrisma();

    const rateCheck = checkLookupRateAndLockout(ip, regNoUpper);
    if (!rateCheck.allowed) {
      await writeAuditLog(prisma, {
        actorRole: 'STUDENT',
        action: 'STUDENT_SEAT_LOOKUP',
        entityType: 'student_lookup',
        // NEVER store dob in audit logs!
        afterSummary: { regNo: regNoUpper, outcome: 'RATE_LIMITED_OR_LOCKED' },
        ipAddress: ip
      });
      return reply
        .code(429)
        .header('Retry-After', String(rateCheck.retryAfterSeconds))
        .send({ error: 'TooManyRequests', message: rateCheck.reason });
    }

    const student = await verifyStudentByRegNoAndDob(regNoUpper, body.dob);
    if (!student) {
      const locked = recordLookupFailure(ip, regNoUpper);
      await writeAuditLog(prisma, {
        actorRole: 'STUDENT',
        action: 'STUDENT_SEAT_LOOKUP',
        entityType: 'student_lookup',
        // NEVER store dob in audit logs!
        afterSummary: {
          regNo: regNoUpper,
          outcome: locked ? 'LOCKED_OUT' : 'INVALID_CREDENTIALS'
        },
        ipAddress: ip
      });
      return reply.code(401).send({
        error: 'VerificationFailed',
        message: 'Register number and date of birth did not match our records.'
      });
    }

    clearLookupFailures(ip, regNoUpper);

    // Fetch ONLY PUBLISHED plans where this student has an allocation (1 single joined query)
    const allocations = await prisma.allocation.findMany({
      where: {
        studentId: student.id,
        plan: { status: 'PUBLISHED' }
      },
      include: {
        examGroup: { select: { subjectCode: true, subjectName: true } },
        plan: {
          select: {
            id: true,
            examId: true,
            version: true,
            publishedAt: true,
            roomSnapshotJson: true,
            exam: {
              select: {
                id: true,
                name: true,
                type: true,
                date: true,
                session: true,
                startTime: true,
                endTime: true,
                subjectMode: true
              }
            }
          }
        }
      },
      orderBy: [{ plan: { exam: { date: 'asc' } } }, { plan: { version: 'desc' } }]
    });

    // Keep latest published version per exam defensively
    const latestByExam = new Map<string, (typeof allocations)[number]>();
    for (const alloc of allocations) {
      const existing = latestByExam.get(alloc.plan.examId);
      if (!existing || alloc.plan.version > existing.plan.version) {
        latestByExam.set(alloc.plan.examId, alloc);
      }
    }

    const seats = Array.from(latestByExam.values()).map((alloc) => {
      const snapshot = (alloc.plan.roomSnapshotJson as unknown as RoomSnapshotEntry[]) ?? [];
      const room = snapshot.find((r) => r.roomId === alloc.roomId);
      const seatsPerBench = room
        ? room.type === 'DRAWING_HALL'
          ? 1
          : alloc.plan.exam.subjectMode === 'SAME_SUBJECT'
          ? Math.min(room.studentsPerBench, 2)
          : Math.min(room.studentsPerBench, 3)
        : 1;

      return {
        planId: alloc.plan.id,
        planVersion: alloc.plan.version,
        isUpdated: alloc.plan.version > 1,
        exam: {
          id: alloc.plan.exam.id,
          name: alloc.plan.exam.name,
          type: alloc.plan.exam.type,
          date: alloc.plan.exam.date.toISOString().slice(0, 10),
          session: alloc.plan.exam.session,
          startTime: alloc.plan.exam.startTime,
          endTime: alloc.plan.exam.endTime
        },
        subject: {
          code: alloc.examGroup?.subjectCode ?? '—',
          name: alloc.examGroup?.subjectName ?? '—'
        },
        building: room?.building ?? '—',
        floor: room?.floor ?? 0,
        room: room?.name ?? '—',
        column: alloc.columnNo,
        bench: alloc.benchNo,
        seat: alloc.seatNo,
        // Room geometry only — never exposes any other student's data
        roomLayout: room
          ? {
              type: room.type,
              numColumns: room.numColumns,
              benchesPerColumn: room.benchesPerColumn,
              seatsPerBench
            }
          : null
      };
    });

    await writeAuditLog(prisma, {
      actorRole: 'STUDENT',
      action: 'STUDENT_SEAT_LOOKUP',
      entityType: 'student_lookup',
      entityId: student.id,
      // NEVER store dob in audit logs!
      afterSummary: {
        regNo: student.regNo,
        outcome: seats.length > 0 ? 'SUCCESS' : 'NO_SEAT',
        seatsReturned: seats.length
      },
      ipAddress: ip
    });

    return reply.send({
      student: {
        regNo: student.regNo,
        name: student.name,
        branchCode: student.branch.code,
        sectionName: student.section.name,
        yearOfStudy: student.yearOfStudy
      },
      seats,
      noSeatMessage: seats.length === 0 ? NEUTRAL_NO_SEAT_MESSAGE : null
    });
  });

  // Download Seat Slip PDF for one verified published seat
  app.post('/api/public/student-lookup/seat-slip', async (request, reply) => {
    const body = seatSlipSchema.parse(request.body);
    const regNoUpper = body.regNo.toUpperCase();
    const ip = request.ip;
    const prisma = getPrisma();

    const rateCheck = checkLookupRateAndLockout(ip, regNoUpper);
    if (!rateCheck.allowed) {
      return reply
        .code(429)
        .header('Retry-After', String(rateCheck.retryAfterSeconds))
        .send({ error: 'TooManyRequests', message: rateCheck.reason });
    }

    const student = await verifyStudentByRegNoAndDob(regNoUpper, body.dob);
    if (!student) {
      recordLookupFailure(ip, regNoUpper);
      return reply.code(401).send({
        error: 'VerificationFailed',
        message: 'Register number and date of birth did not match our records.'
      });
    }

    clearLookupFailures(ip, regNoUpper);

    const alloc = await prisma.allocation.findFirst({
      where: {
        planId: body.planId,
        studentId: student.id,
        plan: { status: 'PUBLISHED' }
      },
      include: {
        examGroup: { select: { subjectCode: true, subjectName: true } },
        plan: {
          select: {
            version: true,
            roomSnapshotJson: true,
            exam: {
              select: {
                name: true,
                type: true,
                date: true,
                session: true,
                startTime: true,
                endTime: true
              }
            }
          }
        }
      }
    });

    if (!alloc) {
      return reply.code(404).send({
        error: 'NoSeat',
        message: NEUTRAL_NO_SEAT_MESSAGE
      });
    }

    const snapshot = (alloc.plan.roomSnapshotJson as unknown as RoomSnapshotEntry[]) ?? [];
    const room = snapshot.find((r) => r.roomId === alloc.roomId);

    const pdf = await generateStudentSeatSlipPdf({
      regNo: student.regNo,
      studentName: student.name,
      branchCode: student.branch.code,
      sectionName: student.section.name,
      yearOfStudy: student.yearOfStudy,
      examName: alloc.plan.exam.name,
      examType: alloc.plan.exam.type,
      subjectCode: alloc.examGroup?.subjectCode ?? '—',
      subjectName: alloc.examGroup?.subjectName ?? '—',
      date: alloc.plan.exam.date.toISOString().slice(0, 10),
      session: alloc.plan.exam.session,
      startTime: alloc.plan.exam.startTime,
      endTime: alloc.plan.exam.endTime,
      building: room?.building ?? '—',
      floor: room?.floor ?? 0,
      roomName: room?.name ?? '—',
      columnNo: alloc.columnNo,
      benchNo: alloc.benchNo,
      seatNo: alloc.seatNo,
      planVersion: alloc.plan.version,
      isUpdated: alloc.plan.version > 1
    });

    return reply
      .header('Content-Type', 'application/pdf')
      .header(
        'Content-Disposition',
        `attachment; filename="seat-slip-${student.regNo}-v${alloc.plan.version}.pdf"`
      )
      .send(pdf);
  });
}
