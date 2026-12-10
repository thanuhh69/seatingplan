import { getPrisma } from '../db/prisma.js';
import { sendEmail, type EmailAttachment } from './mailer.js';
import { loadPlanReportBundle } from './reportData.js';
import { generateStudentWisePdf } from './reportGenerators.js';
import type { RoomSnapshotEntry } from '../routes/plans.js';

async function buildHodEmailPayload(params: {
  planId: string;
  branchId: string;
  branchCode: string;
  replacesVersion: number | null;
}): Promise<{ subject: string; text: string; attachments: EmailAttachment[] } | null> {
  const bundle = await loadPlanReportBundle(params.planId, { branchId: params.branchId });
  if (!bundle || bundle.allocations.length === 0) return null;

  const pdfBuffer = await generateStudentWisePdf(bundle);
  const replacementNotice = params.replacesVersion
    ? `IMPORTANT: This updated seating plan (Version ${bundle.version}) REPLACES Version ${params.replacesVersion}.\n\n`
    : '';

  const subjectPrefix = params.replacesVersion
    ? `[UPDATED v${bundle.version} — Replaces v${params.replacesVersion}]`
    : `[Published v${bundle.version}]`;

  const roomSummaryLines = bundle.masterRows.map(
    (r) =>
      `- Room ${r.roomName} (${r.building}, Floor ${r.floor}) | Year ${r.yearOfStudy} (${r.subjectCode}): ${r.registerRange} [${r.count} students]`
  );

  const text = [
    `Dear HOD (${params.branchCode}),`,
    '',
    replacementNotice +
      `The seating plan for ${bundle.exam.name} (${bundle.exam.date}, ${bundle.exam.session}, ${bundle.exam.startTime}–${bundle.exam.endTime}) has been published.`,
    '',
    `Branch: ${params.branchCode} ONLY (${bundle.allocations.length} student(s))`,
    'Room Summary:',
    ...roomSummaryLines,
    '',
    'The student-wise seating list for your branch is attached as a PDF.',
    '',
    'Regards,',
    'SmartSeat Examination Cell'
  ].join('\n');

  return {
    subject: `${subjectPrefix} ${bundle.exam.name} — ${params.branchCode} Branch Seating Plan`,
    text,
    attachments: [
      {
        filename: `${params.branchCode}-seating-v${bundle.version}.pdf`,
        content: pdfBuffer,
        contentType: 'application/pdf'
      }
    ]
  };
}

function buildInvigilatorEmailPayload(params: {
  examName: string;
  examDate: string;
  session: string;
  startTime: string;
  endTime: string;
  version: number;
  replacesVersion: number | null;
  room: RoomSnapshotEntry;
}): { subject: string; text: string } {
  const replacementNotice = params.replacesVersion
    ? `IMPORTANT: This updated room assignment (Version ${params.version}) REPLACES Version ${params.replacesVersion}.\n\n`
    : '';

  const subjectPrefix = params.replacesVersion
    ? `[UPDATED v${params.version} — Replaces v${params.replacesVersion}]`
    : `[Invigilation Duty v${params.version}]`;

  // STRICT RULE: Room, floor, building, date, session, time ONLY. NO student lists.
  const text = [
    `Dear ${params.room.invigilatorName ?? 'Faculty Member'},`,
    '',
    replacementNotice + `You are assigned invigilation duty for ${params.examName}.`,
    '',
    `Building: ${params.room.building}`,
    `Floor:    ${params.room.floor}`,
    `Room:     ${params.room.name}`,
    `Date:     ${params.examDate}`,
    `Session:  ${params.session}`,
    `Time:     ${params.startTime} – ${params.endTime}`,
    '',
    'Please report to the Examination Cell 20 minutes prior to the session.',
    '',
    'Regards,',
    'SmartSeat Examination Cell'
  ].join('\n');

  return {
    subject: `${subjectPrefix} Room ${params.room.name} Duty — ${params.examName}`,
    text
  };
}

async function deliverAndLog(params: {
  examId: string | null;
  planId: string | null;
  recipientEmail: string;
  recipientRole: string;
  notificationType: string;
  subject: string;
  text: string;
  attachments?: EmailAttachment[];
}): Promise<void> {
  const prisma = getPrisma();
  const log = await prisma.notificationLog.create({
    data: {
      examId: params.examId,
      planId: params.planId,
      recipientEmail: params.recipientEmail,
      recipientRole: params.recipientRole,
      notificationType: params.notificationType,
      subject: params.subject,
      status: 'PENDING'
    }
  });

  try {
    await sendEmail({
      to: params.recipientEmail,
      subject: params.subject,
      text: params.text,
      attachments: params.attachments
    });
    await prisma.notificationLog.update({
      where: { id: log.id },
      data: { status: 'SENT', sentAt: new Date(), errorMessage: null }
    });
  } catch (err) {
    await prisma.notificationLog.update({
      where: { id: log.id },
      data: {
        status: 'FAILED',
        errorMessage: err instanceof Error ? err.message : 'SMTP delivery error'
      }
    });
  }
}

/**
 * Triggered after a seating plan is published.
 * Sends branch-scoped emails (+ PDF attachment) to participating HODs
 * and room-only duty emails (NO student lists) to assigned invigilators.
 */
export async function dispatchPublishNotifications(params: {
  examId: string;
  planId: string;
  version: number;
  replacesVersion: number | null;
}): Promise<void> {
  const prisma = getPrisma();
  const plan = await prisma.seatingPlan.findUnique({
    where: { id: params.planId },
    include: {
      exam: {
        include: {
          groups: {
            select: {
              branchId: true,
              branch: { select: { id: true, code: true } }
            }
          }
        }
      }
    }
  });
  if (!plan) return;

  const branchMap = new Map<string, string>();
  for (const g of plan.exam.groups) {
    branchMap.set(g.branchId, g.branch.code);
  }
  const branchIds = Array.from(branchMap.keys());

  // 1. Find HODs for participating branches in 1 query
  const hods =
    branchIds.length > 0
      ? await prisma.faculty.findMany({
          where: {
            role: 'HOD',
            isActive: true,
            branchId: { in: branchIds }
          },
          select: { id: true, name: true, email: true, branchId: true }
        })
      : [];

  for (const hod of hods) {
    if (!hod.branchId) continue;
    const branchCode = branchMap.get(hod.branchId)!;
    const payload = await buildHodEmailPayload({
      planId: plan.id,
      branchId: hod.branchId,
      branchCode,
      replacesVersion: params.replacesVersion
    });
    if (!payload) continue;

    await deliverAndLog({
      examId: plan.examId,
      planId: plan.id,
      recipientEmail: hod.email,
      recipientRole: `HOD:${branchCode}`,
      notificationType: params.replacesVersion ? 'PLAN_REVISED_HOD' : 'PLAN_PUBLISHED_HOD',
      subject: payload.subject,
      text: payload.text,
      attachments: payload.attachments
    });
  }

  // 2. Send room-only duty emails to assigned invigilators
  const roomSnapshot = (plan.roomSnapshotJson as unknown as RoomSnapshotEntry[]) ?? [];
  const examDate = plan.exam.date.toISOString().slice(0, 10);

  for (const room of roomSnapshot) {
    if (!room.invigilatorEmail) continue;
    const payload = buildInvigilatorEmailPayload({
      examName: plan.exam.name,
      examDate,
      session: plan.exam.session,
      startTime: plan.exam.startTime,
      endTime: plan.exam.endTime,
      version: params.version,
      replacesVersion: params.replacesVersion,
      room
    });

    await deliverAndLog({
      examId: plan.examId,
      planId: plan.id,
      recipientEmail: room.invigilatorEmail,
      recipientRole: `INVIGILATOR:${room.name}`,
      notificationType: params.replacesVersion
        ? 'PLAN_REVISED_INVIGILATOR'
        : 'PLAN_PUBLISHED_INVIGILATOR',
      subject: payload.subject,
      text: payload.text
    });
  }
}

export async function retryNotificationById(notificationId: string) {
  const prisma = getPrisma();
  const log = await prisma.notificationLog.findUnique({
    where: { id: notificationId },
    include: {
      plan: {
        include: {
          exam: { select: { name: true, date: true, session: true, startTime: true, endTime: true } }
        }
      }
    }
  });
  if (!log) return null;

  let text = `Retry delivery for notification: ${log.subject}`;
  let attachments: EmailAttachment[] | undefined;

  if (log.plan && log.notificationType.includes('HOD')) {
    const branchCode = log.recipientRole.split(':')[1];
    const faculty = await prisma.faculty.findUnique({
      where: { email: log.recipientEmail },
      select: { branchId: true }
    });
    if (faculty?.branchId && branchCode) {
      const rebuilt = await buildHodEmailPayload({
        planId: log.plan.id,
        branchId: faculty.branchId,
        branchCode,
        replacesVersion: log.plan.version > 1 ? log.plan.version - 1 : null
      });
      if (rebuilt) {
        text = rebuilt.text;
        attachments = rebuilt.attachments;
      }
    }
  } else if (log.plan && log.notificationType.includes('INVIGILATOR')) {
    const roomName = log.recipientRole.split(':')[1];
    const snapshot = (log.plan.roomSnapshotJson as unknown as RoomSnapshotEntry[]) ?? [];
    const room = snapshot.find((r) => r.name === roomName);
    if (room) {
      const rebuilt = buildInvigilatorEmailPayload({
        examName: log.plan.exam.name,
        examDate: log.plan.exam.date.toISOString().slice(0, 10),
        session: log.plan.exam.session,
        startTime: log.plan.exam.startTime,
        endTime: log.plan.exam.endTime,
        version: log.plan.version,
        replacesVersion: log.plan.version > 1 ? log.plan.version - 1 : null,
        room
      });
      text = rebuilt.text;
    }
  }

  try {
    await sendEmail({
      to: log.recipientEmail,
      subject: log.subject,
      text,
      attachments
    });

    return prisma.notificationLog.update({
      where: { id: log.id },
      data: {
        status: 'RETRIED',
        retryCount: { increment: 1 },
        sentAt: new Date(),
        errorMessage: null
      }
    });
  } catch (err) {
    return prisma.notificationLog.update({
      where: { id: log.id },
      data: {
        status: 'FAILED',
        retryCount: { increment: 1 },
        errorMessage: err instanceof Error ? err.message : 'Retry SMTP error'
      }
    });
  }
}

/**
 * Used in Phase 10: Alerts all active EXAM_CELL users via email when student/detention/classroom
 * data changes after one or more exams have already been published. Never modifies published plans.
 */
export async function sendPostPublishChangeAlert(params: {
  changeType: string;
  summary: string;
  affectedExams: Array<{ examId: string; examName: string; date: string; session: string; version: number }>;
}): Promise<number> {
  if (params.affectedExams.length === 0) return 0;

  const prisma = getPrisma();
  const examCellUsers = await prisma.user.findMany({
    where: { role: 'EXAM_CELL', isActive: true },
    select: { email: true, name: true }
  });

  const examLines = params.affectedExams.map(
    (e) => `- ${e.examName} (${e.date} ${e.session}, Published v${e.version})`
  );

  let sentCount = 0;
  for (const recipient of examCellUsers) {
    const subject = `[ACTION REQUIRED] Data changed after publish: ${params.changeType}`;
    const text = [
      `Dear ${recipient.name},`,
      '',
      `A post-publish data change occurred: ${params.summary}`,
      '',
      'Affected published exam(s) (NOT modified automatically):',
      ...examLines,
      '',
      'Please review the affected exam(s) in SmartSeat and generate a new seating plan version if required.',
      '',
      'Regards,',
      'SmartSeat Automated Monitor'
    ].join('\n');

    await deliverAndLog({
      examId: params.affectedExams[0].examId,
      planId: null,
      recipientEmail: recipient.email,
      recipientRole: 'EXAM_CELL',
      notificationType: 'POST_PUBLISH_CHANGE_ALERT',
      subject,
      text
    });
    sentCount++;
  }

  return sentCount;
}
