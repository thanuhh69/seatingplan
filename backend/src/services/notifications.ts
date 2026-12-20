import { getPrisma } from '../db/prisma.js';
import { getEnv } from '../config/env.js';
import { normalizeE164Phone } from '../lib/phone.js';
import { sendEmail, type EmailAttachment } from './mailer.js';
import { sendWhatsApp } from './whatsapp.js';
import { loadPlanReportBundle } from './reportData.js';
import { generateStudentWisePdf } from './reportGenerators.js';
import type { RoomInvigilatorSnapshot, RoomSnapshotEntry } from '../routes/plans.js';
import { formatInvigilatorRole } from '../config/invigilatorConfig.js';

function formatExamTypeLabel(type: string): string {
  switch (type) {
    case 'MID1':
      return 'Mid-1';
    case 'MID2':
      return 'Mid-2';
    case 'SEMESTER':
      return 'Semester';
    case 'SUPPLEMENTARY':
      return 'Supplementary';
    default:
      return type || 'Examination';
  }
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function buildHodEmailPayload(params: {
  planId: string;
  branchId: string;
  branchCode: string;
  replacesVersion: number | null;
}): Promise<{ subject: string; text: string; attachments: EmailAttachment[] } | null> {
  const bundle = await loadPlanReportBundle(params.planId, { branchId: params.branchId });
  if (!bundle || bundle.allocations.length === 0) return null;

  const env = getEnv();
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
      `The seating plan for ${bundle.exam.name} (${bundle.exam.date}, ${bundle.exam.session}, ${bundle.exam.startTime}–${bundle.exam.endTime}) at ${env.COLLEGE_NAME} has been published.`,
    '',
    `Branch: ${params.branchCode} ONLY (${bundle.allocations.length} student(s))`,
    'Room Summary:',
    ...roomSummaryLines,
    '',
    'The student-wise seating list for your branch is attached as a PDF.',
    '',
    'Regards,',
    `${env.COLLEGE_NAME} — Examination Cell`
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

export interface InvigilatorNotificationPayload {
  subject: string;
  text: string;
  html: string;
  whatsappBody: string;
  templateParams: string[];
}

export interface InvigilatorRoomAssignment {
  room: RoomSnapshotEntry;
  role: 'CHIEF_INVIGILATOR' | 'INVIGILATOR';
  coInvigilators: string[];
}

function formatRoomsShort(assignments: InvigilatorRoomAssignment[]): string {
  return assignments
    .map((a) => {
      const base = `Room ${a.room.name} (${a.room.building}, Floor ${a.room.floor})`;
      const co =
        a.coInvigilators.length > 0
          ? `. Co-invigilator${a.coInvigilators.length > 1 ? 's' : ''}: ${a.coInvigilators.join(', ')}`
          : '';
      return `${base}${co}`;
    })
    .join('; ');
}

export function buildInvigilatorDutyPayload(params: {
  facultyName: string;
  examName: string;
  examType: string;
  examDate: string;
  session: string;
  startTime: string;
  endTime: string;
  version: number;
  replacesVersion: number | null;
  rooms: RoomSnapshotEntry[];
  assignments?: InvigilatorRoomAssignment[];
}): InvigilatorNotificationPayload {
  const collegeName = getEnv().COLLEGE_NAME;
  const examTypeLabel = formatExamTypeLabel(params.examType);
  const timeRange = `${params.startTime} – ${params.endTime} (${params.session})`;
  const normalizedAssignments: InvigilatorRoomAssignment[] =
    params.assignments && params.assignments.length > 0
      ? params.assignments
      : params.rooms.map((room) => ({
          room,
          role: 'CHIEF_INVIGILATOR',
          coInvigilators: []
        }));

  const primaryRoleLabel = formatInvigilatorRole(normalizedAssignments[0]?.role ?? 'INVIGILATOR');
  const roomNames = normalizedAssignments.map((a) => a.room.name).join(', ');
  const roomsDetailed = formatRoomsShort(normalizedAssignments);

  const replacementPrefix = params.replacesVersion
    ? `[UPDATED v${params.version} — Replaces v${params.replacesVersion}] `
    : '';
  const replacementNotice = params.replacesVersion
    ? `IMPORTANT: This updated room assignment (Version ${params.version}) REPLACES Version ${params.replacesVersion}.\n\n`
    : '';

  const subject = `${replacementPrefix}Invigilation Duty – ${examTypeLabel} – ${params.examDate}`;

  // Plain-text fallback (STRICT RULE: room/building/floor/date/session/time/co-invigilator ONLY, NO student lists)
  const roomLines = normalizedAssignments.map((a) => {
    const roleLabel = formatInvigilatorRole(a.role);
    const coText =
      a.coInvigilators.length > 0
        ? ` | Co-invigilator${a.coInvigilators.length > 1 ? 's' : ''}: ${a.coInvigilators.join(', ')}`
        : '';
    return `  • Room ${a.room.name} — ${a.room.building}, Floor ${a.room.floor} (${roleLabel}${coText})`;
  });
  const text = [
    `Dear ${params.facultyName},`,
    '',
    replacementNotice +
      `You have been assigned as ${primaryRoleLabel} for ${examTypeLabel} (${params.examName}) at ${collegeName}.`,
    '',
    `Role:     ${primaryRoleLabel}`,
    `Date:     ${params.examDate}`,
    `Session:  ${params.session}`,
    `Time:     ${params.startTime} – ${params.endTime}`,
    `Room:     ${roomNames}`,
    'Assigned Room(s):',
    ...roomLines,
    '',
    'Please report 20 minutes before the exam. Contact the Examination Cell for any queries.',
    '',
    'Regards,',
    `${collegeName} — Examination Cell`
  ].join('\n');

  const htmlRoomRows = normalizedAssignments
    .map((a) => {
      const roleLabel = formatInvigilatorRole(a.role);
      const coText = a.coInvigilators.length > 0 ? a.coInvigilators.join(', ') : 'None';
      return `<tr>
          <td style="padding:8px 12px;border:1px solid #e2e8f0;font-weight:600;">Room ${escapeHtml(a.room.name)}</td>
          <td style="padding:8px 12px;border:1px solid #e2e8f0;">${escapeHtml(a.room.building)}, Floor ${a.room.floor}</td>
          <td style="padding:8px 12px;border:1px solid #e2e8f0;">${escapeHtml(roleLabel)}</td>
          <td style="padding:8px 12px;border:1px solid #e2e8f0;">${escapeHtml(coText)}</td>
        </tr>`;
    })
    .join('');

  const html = `<!doctype html>
<html>
<body style="font-family:Arial,Helvetica,sans-serif;color:#0f172a;background:#f8fafc;padding:24px;">
  <div style="max-width:640px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
    <div style="background:#059669;color:#ffffff;padding:18px 24px;">
      <h2 style="margin:0;font-size:18px;">${escapeHtml(collegeName)}</h2>
      <p style="margin:4px 0 0;font-size:13px;opacity:0.95;">Examination Cell — Invigilation Duty Notice</p>
    </div>
    <div style="padding:24px;font-size:14px;line-height:1.6;">
      <p style="margin-top:0;">Dear <strong>${escapeHtml(params.facultyName)}</strong>,</p>
      ${
        params.replacesVersion
          ? `<div style="background:#fef3c7;border:1px solid #f59e0b;border-radius:8px;padding:10px 14px;margin-bottom:14px;color:#92400e;font-size:13px;">
              <strong>Updated Assignment:</strong> Version ${params.version} replaces Version ${params.replacesVersion}.
            </div>`
          : ''
      }
      <p>You have been assigned as <strong>${escapeHtml(primaryRoleLabel)}</strong> for <strong>${escapeHtml(examTypeLabel)}</strong> (${escapeHtml(params.examName)}).</p>
      <table style="width:100%;border-collapse:collapse;margin:14px 0;font-size:13px;">
        <tr><td style="padding:6px 10px;background:#f1f5f9;font-weight:600;width:120px;">Date</td><td style="padding:6px 10px;border:1px solid #e2e8f0;">${escapeHtml(params.examDate)}</td></tr>
        <tr><td style="padding:6px 10px;background:#f1f5f9;font-weight:600;">Time / Session</td><td style="padding:6px 10px;border:1px solid #e2e8f0;">${escapeHtml(timeRange)}</td></tr>
      </table>
      <p style="margin-bottom:6px;font-weight:600;">Assigned Room(s):</p>
      <table style="width:100%;border-collapse:collapse;margin-bottom:16px;font-size:13px;">
        <thead>
          <tr style="background:#ecfdf5;text-align:left;">
            <th style="padding:8px 12px;border:1px solid #e2e8f0;">Room</th>
            <th style="padding:8px 12px;border:1px solid #e2e8f0;">Location</th>
            <th style="padding:8px 12px;border:1px solid #e2e8f0;">Role</th>
            <th style="padding:8px 12px;border:1px solid #e2e8f0;">Co-invigilator(s)</th>
          </tr>
        </thead>
        <tbody>${htmlRoomRows}</tbody>
      </table>
      <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;padding:12px 14px;color:#166534;font-size:13px;">
        Please report <strong>20 minutes before the exam</strong>. Contact the Examination Cell for any queries.
      </div>
      <p style="margin-top:18px;margin-bottom:0;font-size:13px;color:#475569;">
        Regards,<br/><strong>${escapeHtml(collegeName)} — Examination Cell</strong>
      </p>
    </div>
  </div>
</body>
</html>`;

  const whatsappBody = `Dear ${params.facultyName}, you have been assigned as ${primaryRoleLabel} for ${examTypeLabel} at ${collegeName}. Date: ${params.examDate} | Time: ${timeRange}. ${roomsDetailed}. Please report 20 minutes before the exam. Contact the Exam Cell for any queries. - Exam Cell`;

  return {
    subject,
    text,
    html,
    whatsappBody,
    templateParams: [
      params.facultyName,
      examTypeLabel,
      collegeName,
      params.examDate,
      timeRange,
      roomsDetailed
    ]
  };
}

export function buildInvigilatorCancellationPayload(params: {
  facultyName: string;
  examName: string;
  examType: string;
  examDate: string;
  session: string;
  startTime: string;
  endTime: string;
  previousRooms: RoomSnapshotEntry[];
}): InvigilatorNotificationPayload {
  const collegeName = getEnv().COLLEGE_NAME;
  const examTypeLabel = formatExamTypeLabel(params.examType);
  const timeRange = `${params.startTime} – ${params.endTime} (${params.session})`;
  const roomsDetailed = params.previousRooms
    .map((r) => `Room ${r.name} (${r.building}, Floor ${r.floor})`)
    .join('; ');

  const subject = `Invigilation Duty Cancelled – ${examTypeLabel} – ${params.examDate}`;
  const text = [
    `Dear ${params.facultyName},`,
    '',
    `Your invigilation duty for ${examTypeLabel} (${params.examName}) at ${collegeName} has been CANCELLED following a seating plan revision.`,
    '',
    `Date:          ${params.examDate}`,
    `Time:          ${timeRange}`,
    `Previous Room: ${roomsDetailed}`,
    '',
    'You are no longer required to report for this session. Contact the Examination Cell for any queries.',
    '',
    'Regards,',
    `${collegeName} — Examination Cell`
  ].join('\n');

  const html = `<!doctype html>
<html>
<body style="font-family:Arial,Helvetica,sans-serif;color:#0f172a;background:#f8fafc;padding:24px;">
  <div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
    <div style="background:#dc2626;color:#ffffff;padding:18px 24px;">
      <h2 style="margin:0;font-size:18px;">${escapeHtml(collegeName)}</h2>
      <p style="margin:4px 0 0;font-size:13px;opacity:0.95;">Examination Cell — Invigilation Duty Cancelled</p>
    </div>
    <div style="padding:24px;font-size:14px;line-height:1.6;">
      <p style="margin-top:0;">Dear <strong>${escapeHtml(params.facultyName)}</strong>,</p>
      <p>Your invigilation duty for <strong>${escapeHtml(examTypeLabel)}</strong> (${escapeHtml(params.examName)}) on <strong>${escapeHtml(params.examDate)}</strong> (${escapeHtml(timeRange)}) for <strong>${escapeHtml(roomsDetailed)}</strong> has been <strong>cancelled</strong> following an updated seating plan.</p>
      <p style="font-size:13px;color:#475569;">Please contact the Examination Cell if you have any questions.</p>
      <p style="margin-top:18px;margin-bottom:0;font-size:13px;color:#475569;">
        Regards,<br/><strong>${escapeHtml(collegeName)} — Examination Cell</strong>
      </p>
    </div>
  </div>
</body>
</html>`;

  const whatsappBody = `Dear ${params.facultyName}, your Invigilation duty for ${examTypeLabel} at ${collegeName} on ${params.examDate} (${timeRange}) for ${roomsDetailed} has been CANCELLED. Please contact the Exam Cell for any queries. - Exam Cell`;

  return {
    subject,
    text,
    html,
    whatsappBody,
    templateParams: [
      params.facultyName,
      examTypeLabel,
      collegeName,
      params.examDate,
      timeRange,
      roomsDetailed
    ]
  };
}

async function deliverEmailAndLog(params: {
  examId: string | null;
  planId: string | null;
  facultyId?: string | null;
  recipientEmail: string | null;
  recipientRole: string;
  notificationType: string;
  subject: string;
  text: string;
  html?: string;
  attachments?: EmailAttachment[];
}): Promise<void> {
  const prisma = getPrisma();
  const email = params.recipientEmail?.trim() || '';

  if (!email) {
    await prisma.notificationLog.create({
      data: {
        examId: params.examId,
        planId: params.planId,
        facultyId: params.facultyId ?? null,
        channel: 'EMAIL',
        recipientEmail: '',
        recipientRole: params.recipientRole,
        notificationType: params.notificationType,
        subject: params.subject,
        messageBody: params.text,
        status: 'SKIPPED',
        errorMessage: 'Skipped Email: no email address on file for faculty'
      }
    });
    return;
  }

  const log = await prisma.notificationLog.create({
    data: {
      examId: params.examId,
      planId: params.planId,
      facultyId: params.facultyId ?? null,
      channel: 'EMAIL',
      recipientEmail: email,
      recipientRole: params.recipientRole,
      notificationType: params.notificationType,
      subject: params.subject,
      messageBody: params.text,
      status: 'PENDING'
    }
  });

  try {
    await sendEmail({
      to: email,
      subject: params.subject,
      text: params.text,
      html: params.html,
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

async function deliverWhatsAppAndLog(params: {
  examId: string | null;
  planId: string | null;
  facultyId?: string | null;
  rawPhone: string | null | undefined;
  recipientRole: string;
  notificationType: string;
  subject: string;
  body: string;
  templateParams?: string[];
}): Promise<void> {
  const prisma = getPrisma();
  const phoneCheck = normalizeE164Phone(params.rawPhone);

  if (!phoneCheck.valid || !phoneCheck.normalized) {
    await prisma.notificationLog.create({
      data: {
        examId: params.examId,
        planId: params.planId,
        facultyId: params.facultyId ?? null,
        channel: 'WHATSAPP',
        recipientEmail: '',
        recipientPhone: params.rawPhone?.trim() || null,
        recipientRole: params.recipientRole,
        notificationType: params.notificationType,
        subject: params.subject,
        messageBody: params.body,
        status: 'SKIPPED',
        errorMessage: phoneCheck.error ?? 'Skipped WhatsApp: no phone number on file for faculty'
      }
    });
    return;
  }

  const log = await prisma.notificationLog.create({
    data: {
      examId: params.examId,
      planId: params.planId,
      facultyId: params.facultyId ?? null,
      channel: 'WHATSAPP',
      recipientEmail: '',
      recipientPhone: phoneCheck.normalized,
      recipientRole: params.recipientRole,
      notificationType: params.notificationType,
      subject: params.subject,
      messageBody: params.body,
      status: 'PENDING'
    }
  });

  try {
    await sendWhatsApp({
      to: phoneCheck.normalized,
      body: params.body,
      templateParams: params.templateParams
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
        errorMessage: err instanceof Error ? err.message : 'WhatsApp delivery error'
      }
    });
  }
}

function getRoomInvigilatorsFromSnapshot(room: RoomSnapshotEntry): RoomInvigilatorSnapshot[] {
  if (room.invigilators && room.invigilators.length > 0) {
    return room.invigilators;
  }
  if (room.invigilatorId || room.invigilatorEmail) {
    return [
      {
        facultyId: room.invigilatorId ?? room.invigilatorEmail ?? '',
        name: room.invigilatorName ?? 'Faculty Member',
        email: room.invigilatorEmail ?? null,
        phone: null,
        slotNo: 1,
        role: 'CHIEF_INVIGILATOR'
      }
    ];
  }
  return [];
}

function groupRoomsByInvigilator(snapshot: RoomSnapshotEntry[]): Map<
  string,
  {
    facultyId: string | null;
    fallbackName: string;
    fallbackEmail: string | null;
    rooms: RoomSnapshotEntry[];
    assignments: InvigilatorRoomAssignment[];
  }
> {
  const map = new Map<
    string,
    {
      facultyId: string | null;
      fallbackName: string;
      fallbackEmail: string | null;
      rooms: RoomSnapshotEntry[];
      assignments: InvigilatorRoomAssignment[];
    }
  >();

  for (const room of snapshot) {
    const roomInvs = getRoomInvigilatorsFromSnapshot(room);
    for (const inv of roomInvs) {
      const key = inv.facultyId || inv.email;
      if (!key) continue;
      const coInvigilators = roomInvs
        .filter((other) => (other.facultyId || other.email) !== key)
        .map((other) => other.name);

      const assignment: InvigilatorRoomAssignment = {
        room,
        role: inv.role,
        coInvigilators
      };

      const existing = map.get(key);
      if (existing) {
        existing.rooms.push(room);
        existing.assignments.push(assignment);
      } else {
        map.set(key, {
          facultyId: inv.facultyId || null,
          fallbackName: inv.name || 'Faculty Member',
          fallbackEmail: inv.email ?? null,
          rooms: [room],
          assignments: [assignment]
        });
      }
    }
  }
  return map;
}

function assignmentSetSignature(assignments: InvigilatorRoomAssignment[]): string {
  return assignments
    .map(
      (a) =>
        `${a.room.roomId}:${a.room.name}:${a.room.building}:${a.room.floor}:${a.role}:${a.coInvigilators.slice().sort().join(',')}`
    )
    .sort()
    .join('|');
}

/**
 * Triggered ONLY when a seating plan is published.
 * 1. Sends branch-scoped PDF emails to participating HODs.
 * 2. Sends ONE combined Email + ONE WhatsApp message per invigilator listing all their assigned rooms.
 * 3. On re-publish (replacesVersion !== null), diffs against the previous published plan:
 *    - notifies ONLY invigilators whose assignment was added/changed
 *    - sends a cancellation Email + WhatsApp to removed invigilators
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

  // 1. Send branch-scoped PDF emails to participating HODs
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

    await deliverEmailAndLog({
      examId: plan.examId,
      planId: plan.id,
      facultyId: hod.id,
      recipientEmail: hod.email,
      recipientRole: `HOD:${branchCode}`,
      notificationType: params.replacesVersion ? 'PLAN_REVISED_HOD' : 'PLAN_PUBLISHED_HOD',
      subject: payload.subject,
      text: payload.text,
      attachments: payload.attachments
    });
  }

  // 2. Group invigilator assignments (current plan vs previous published plan if re-publishing)
  const currentSnapshot = (plan.roomSnapshotJson as unknown as RoomSnapshotEntry[]) ?? [];
  const currentByInv = groupRoomsByInvigilator(currentSnapshot);

  let previousByInv = new Map<
    string,
    {
      facultyId: string | null;
      fallbackName: string;
      fallbackEmail: string | null;
      rooms: RoomSnapshotEntry[];
      assignments: InvigilatorRoomAssignment[];
    }
  >();
  if (params.replacesVersion !== null) {
    const prevPlan = await prisma.seatingPlan.findFirst({
      where: { examId: plan.examId, version: params.replacesVersion },
      select: { roomSnapshotJson: true }
    });
    if (prevPlan) {
      const prevSnap = (prevPlan.roomSnapshotJson as unknown as RoomSnapshotEntry[]) ?? [];
      previousByInv = groupRoomsByInvigilator(prevSnap);
    }
  }

  // Fetch fresh Faculty contact records so edited emails/phones are always used
  const allFacultyIds = Array.from(
    new Set(
      [...currentByInv.values(), ...previousByInv.values()]
        .map((v) => v.facultyId)
        .filter((id): id is string => Boolean(id))
    )
  );
  const freshFaculty =
    allFacultyIds.length > 0
      ? await prisma.faculty.findMany({
          where: { id: { in: allFacultyIds } },
          select: { id: true, name: true, email: true, phone: true }
        })
      : [];
  const facultyById = new Map(freshFaculty.map((f) => [f.id, f]));

  const examDate = plan.exam.date.toISOString().slice(0, 10);

  // 2a. Notify new or changed invigilators
  for (const [key, entry] of currentByInv.entries()) {
    const prevEntry = previousByInv.get(key);
    if (
      params.replacesVersion !== null &&
      prevEntry &&
      assignmentSetSignature(prevEntry.assignments) === assignmentSetSignature(entry.assignments)
    ) {
      // Unchanged assignment (same room, role, and co-invigilators) on re-publish — skip
      continue;
    }

    const fresh = entry.facultyId ? facultyById.get(entry.facultyId) : undefined;
    const facultyName = fresh?.name ?? entry.fallbackName;
    const facultyEmail = fresh?.email ?? entry.fallbackEmail;
    const facultyPhone = fresh?.phone ?? null;

    const payload = buildInvigilatorDutyPayload({
      facultyName,
      examName: plan.exam.name,
      examType: plan.exam.type,
      examDate,
      session: plan.exam.session,
      startTime: plan.exam.startTime,
      endTime: plan.exam.endTime,
      version: params.version,
      replacesVersion: params.replacesVersion,
      rooms: entry.rooms,
      assignments: entry.assignments
    });

    const roleTag = `INVIGILATOR:${entry.rooms.map((r) => r.name).join(',')}`;
    const notifType = params.replacesVersion
      ? 'PLAN_REVISED_INVIGILATOR'
      : 'PLAN_PUBLISHED_INVIGILATOR';

    await deliverEmailAndLog({
      examId: plan.examId,
      planId: plan.id,
      facultyId: fresh?.id ?? entry.facultyId,
      recipientEmail: facultyEmail,
      recipientRole: roleTag,
      notificationType: notifType,
      subject: payload.subject,
      text: payload.text,
      html: payload.html
    });

    await deliverWhatsAppAndLog({
      examId: plan.examId,
      planId: plan.id,
      facultyId: fresh?.id ?? entry.facultyId,
      rawPhone: facultyPhone,
      recipientRole: roleTag,
      notificationType: notifType,
      subject: payload.subject,
      body: payload.whatsappBody,
      templateParams: payload.templateParams
    });
  }

  // 2b. On re-publish, notify removed invigilators that their duty was cancelled
  if (params.replacesVersion !== null) {
    for (const [key, prevEntry] of previousByInv.entries()) {
      if (currentByInv.has(key)) continue;

      const fresh = prevEntry.facultyId ? facultyById.get(prevEntry.facultyId) : undefined;
      const facultyName = fresh?.name ?? prevEntry.fallbackName;
      const facultyEmail = fresh?.email ?? prevEntry.fallbackEmail;
      const facultyPhone = fresh?.phone ?? null;

      const cancelPayload = buildInvigilatorCancellationPayload({
        facultyName,
        examName: plan.exam.name,
        examType: plan.exam.type,
        examDate,
        session: plan.exam.session,
        startTime: plan.exam.startTime,
        endTime: plan.exam.endTime,
        previousRooms: prevEntry.rooms
      });

      const roleTag = `INVIGILATOR:${prevEntry.rooms.map((r) => r.name).join(',')}`;

      await deliverEmailAndLog({
        examId: plan.examId,
        planId: plan.id,
        facultyId: fresh?.id ?? prevEntry.facultyId,
        recipientEmail: facultyEmail,
        recipientRole: roleTag,
        notificationType: 'PLAN_CANCELLED_INVIGILATOR',
        subject: cancelPayload.subject,
        text: cancelPayload.text,
        html: cancelPayload.html
      });

      await deliverWhatsAppAndLog({
        examId: plan.examId,
        planId: plan.id,
        facultyId: fresh?.id ?? prevEntry.facultyId,
        rawPhone: facultyPhone,
        recipientRole: roleTag,
        notificationType: 'PLAN_CANCELLED_INVIGILATOR',
        subject: cancelPayload.subject,
        body: cancelPayload.whatsappBody,
        templateParams: cancelPayload.templateParams
      });
    }
  }
}

export async function retryNotificationById(notificationId: string) {
  const prisma = getPrisma();
  const log = await prisma.notificationLog.findUnique({
    where: { id: notificationId },
    include: {
      faculty: { select: { id: true, name: true, email: true, phone: true, branchId: true } },
      plan: {
        include: {
          exam: {
            select: { name: true, type: true, date: true, session: true, startTime: true, endTime: true }
          }
        }
      }
    }
  });
  if (!log) return null;

  if (log.channel === 'WHATSAPP') {
    const rawPhone = log.faculty?.phone ?? log.recipientPhone;
    const phoneCheck = normalizeE164Phone(rawPhone);
    if (!phoneCheck.valid || !phoneCheck.normalized) {
      return prisma.notificationLog.update({
        where: { id: log.id },
        data: {
          status: 'FAILED',
          retryCount: log.retryCount + 1,
          errorMessage: phoneCheck.error ?? 'No valid phone number on file for faculty'
        }
      });
    }

    const body = log.messageBody || log.subject;
    try {
      await sendWhatsApp({ to: phoneCheck.normalized, body });
      return await prisma.notificationLog.update({
        where: { id: log.id },
        data: {
          recipientPhone: phoneCheck.normalized,
          status: 'RETRIED',
          retryCount: log.retryCount + 1,
          sentAt: new Date(),
          errorMessage: null
        }
      });
    } catch (err) {
      return await prisma.notificationLog.update({
        where: { id: log.id },
        data: {
          status: 'FAILED',
          retryCount: log.retryCount + 1,
          errorMessage: err instanceof Error ? err.message : 'WhatsApp retry failed'
        }
      });
    }
  }

  // EMAIL retry — prefer fresh faculty email if linked
  const targetEmail = log.faculty?.email || log.recipientEmail;
  let text = log.messageBody || `Retry delivery for notification: ${log.subject}`;
  let html: string | undefined;
  let attachments: EmailAttachment[] | undefined;

  if (log.plan && log.notificationType.includes('HOD')) {
    const branchCode = log.recipientRole.split(':')[1];
    const branchId =
      log.faculty?.branchId ??
      (
        await prisma.faculty.findUnique({
          where: { email: targetEmail },
          select: { branchId: true }
        })
      )?.branchId;
    if (branchId && branchCode) {
      const rebuilt = await buildHodEmailPayload({
        planId: log.plan.id,
        branchId,
        branchCode,
        replacesVersion: log.plan.version > 1 ? log.plan.version - 1 : null
      });
      if (rebuilt) {
        text = rebuilt.text;
        attachments = rebuilt.attachments;
      }
    }
  } else if (log.plan && log.notificationType.includes('INVIGILATOR')) {
    const roomNames = (log.recipientRole.split(':')[1] ?? '').split(',').filter(Boolean);
    const snapshot = (log.plan.roomSnapshotJson as unknown as RoomSnapshotEntry[]) ?? [];
    const matchedRooms = snapshot.filter((r) => roomNames.includes(r.name));
    if (matchedRooms.length > 0 && log.notificationType !== 'PLAN_CANCELLED_INVIGILATOR') {
      const rebuilt = buildInvigilatorDutyPayload({
        facultyName: log.faculty?.name ?? matchedRooms[0].invigilatorName ?? 'Faculty Member',
        examName: log.plan.exam.name,
        examType: log.plan.exam.type,
        examDate: log.plan.exam.date.toISOString().slice(0, 10),
        session: log.plan.exam.session,
        startTime: log.plan.exam.startTime,
        endTime: log.plan.exam.endTime,
        version: log.plan.version,
        replacesVersion: log.plan.version > 1 ? log.plan.version - 1 : null,
        rooms: matchedRooms
      });
      text = rebuilt.text;
      html = rebuilt.html;
    }
  }

  try {
    await sendEmail({
      to: targetEmail,
      subject: log.subject,
      text,
      html,
      attachments
    });
    return await prisma.notificationLog.update({
      where: { id: log.id },
      data: {
        recipientEmail: targetEmail,
        status: 'RETRIED',
        retryCount: log.retryCount + 1,
        sentAt: new Date(),
        errorMessage: null
      }
    });
  } catch (err) {
    return await prisma.notificationLog.update({
      where: { id: log.id },
      data: {
        status: 'FAILED',
        retryCount: log.retryCount + 1,
        errorMessage: err instanceof Error ? err.message : 'SMTP retry failed'
      }
    });
  }
}

export async function getPlanNotificationSummary(planId: string) {
  const prisma = getPrisma();
  const logs = await prisma.notificationLog.findMany({
    where: { planId, notificationType: { contains: 'INVIGILATOR' } },
    orderBy: { createdAt: 'desc' },
    include: {
      faculty: { select: { id: true, name: true, email: true, phone: true } }
    }
  });

  const invigilatorKeys = new Set<string>();
  const email = { sent: 0, failed: 0, skipped: 0, pending: 0 };
  const whatsapp = { sent: 0, failed: 0, skipped: 0, pending: 0 };
  const warnings: string[] = [];

  for (const log of logs) {
    invigilatorKeys.add(log.facultyId || log.recipientEmail || log.recipientPhone || log.id);
    const bucket = log.channel === 'WHATSAPP' ? whatsapp : email;
    if (log.status === 'SENT' || log.status === 'RETRIED') bucket.sent += 1;
    else if (log.status === 'FAILED') bucket.failed += 1;
    else if (log.status === 'SKIPPED') {
      bucket.skipped += 1;
      if (log.errorMessage) {
        const who = log.faculty?.name || log.recipientRole;
        warnings.push(`${who}: ${log.errorMessage}`);
      }
    } else {
      bucket.pending += 1;
    }
  }

  const env = getEnv();
  return {
    planId,
    invigilatorCount: invigilatorKeys.size,
    email,
    whatsapp,
    warnings,
    deliveryMode: {
      email: env.SMTP_HOST ? ('smtp' as const) : ('console' as const),
      whatsapp: env.WHATSAPP_PROVIDER
    },
    logs
  };
}

export async function sendPostPublishChangeAlert(params: {
  changeType: string;
  summary: string;
  affectedExams: Array<{
    examId: string;
    examName: string;
    date: string;
    session: string;
    version: number;
  }>;
}): Promise<void> {
  if (params.affectedExams.length === 0) return;
  const prisma = getPrisma();
  const examCellUsers = await prisma.user.findMany({
    where: { role: 'EXAM_CELL', isActive: true },
    select: { email: true }
  });
  if (examCellUsers.length === 0) return;

  const examLines = params.affectedExams.map(
    (e) => `- ${e.examName} (${e.date}, ${e.session}) — Published v${e.version}`
  );
  const subject = `[Action Required] Post-Publish Data Change (${params.changeType})`;
  const text = [
    'Dear Examination Cell,',
    '',
    `A master data change occurred that may affect published seating plan(s):`,
    params.summary,
    '',
    'Affected Published Examination(s):',
    ...examLines,
    '',
    'Published plans are NEVER silently modified. Please review and regenerate a new version if needed.',
    '',
    'Regards,',
    `${getEnv().COLLEGE_NAME} — SmartSeat`
  ].join('\n');

  for (const user of examCellUsers) {
    await deliverEmailAndLog({
      examId: params.affectedExams[0].examId,
      planId: null,
      recipientEmail: user.email,
      recipientRole: 'EXAM_CELL',
      notificationType: 'POST_PUBLISH_CHANGE_ALERT',
      subject,
      text
    });
  }
}
