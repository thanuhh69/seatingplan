import { getPrisma } from '../db/prisma.js';
import { writeAuditLog } from '../lib/audit.js';
import { sendPostPublishChangeAlert } from './notifications.js';

interface AffectedPublishedExam {
  examId: string;
  examName: string;
  date: string;
  session: string;
  version: number;
}

async function emitAlertIfAffected(params: {
  changeType: string;
  summary: string;
  affectedExams: AffectedPublishedExam[];
}): Promise<AffectedPublishedExam[]> {
  if (params.affectedExams.length === 0) return [];

  const prisma = getPrisma();
  await sendPostPublishChangeAlert(params);

  await writeAuditLog(prisma, {
    actorRole: 'SYSTEM',
    action: 'POST_PUBLISH_CHANGE_DETECTED',
    entityType: 'exam',
    entityId: params.affectedExams[0].examId,
    afterSummary: {
      changeType: params.changeType,
      summary: params.summary,
      affectedExamIds: params.affectedExams.map((e) => e.examId)
    }
  });

  return params.affectedExams;
}

/**
 * Finds all published exams referencing any of the given sections OR containing
 * allocations for the given studentId, and emails the Examination Cell.
 * NEVER modifies any published plan silently.
 */
export async function detectPostPublishStudentImpact(params: {
  studentId?: string;
  sectionIds: string[];
  changeType: string;
  summary: string;
}): Promise<AffectedPublishedExam[]> {
  const prisma = getPrisma();
  const uniqueSectionIds = Array.from(new Set(params.sectionIds.filter(Boolean)));

  const orConditions = [];
  if (uniqueSectionIds.length > 0) {
    orConditions.push({
      exam: {
        groups: {
          some: {
            sections: {
              some: { sectionId: { in: uniqueSectionIds } }
            }
          }
        }
      }
    });
  }
  if (params.studentId) {
    orConditions.push({
      allocations: {
        some: { studentId: params.studentId }
      }
    });
  }

  if (orConditions.length === 0) return [];

  const publishedPlans = await prisma.seatingPlan.findMany({
    where: {
      status: 'PUBLISHED',
      OR: orConditions
    },
    select: {
      version: true,
      exam: {
        select: { id: true, name: true, date: true, session: true }
      }
    }
  });

  const affected: AffectedPublishedExam[] = publishedPlans.map((p) => ({
    examId: p.exam.id,
    examName: p.exam.name,
    date: p.exam.date.toISOString().slice(0, 10),
    session: p.exam.session,
    version: p.version
  }));

  return emitAlertIfAffected({
    changeType: params.changeType,
    summary: params.summary,
    affectedExams: affected
  });
}

/**
 * Finds all published exams that use the modified classroom and emails the Examination Cell.
 */
export async function detectPostPublishClassroomImpact(params: {
  roomId: string;
  summary: string;
}): Promise<AffectedPublishedExam[]> {
  const prisma = getPrisma();

  const publishedPlans = await prisma.seatingPlan.findMany({
    where: {
      status: 'PUBLISHED',
      exam: {
        rooms: {
          some: { roomId: params.roomId }
        }
      }
    },
    select: {
      version: true,
      exam: {
        select: { id: true, name: true, date: true, session: true }
      }
    }
  });

  const affected: AffectedPublishedExam[] = publishedPlans.map((p) => ({
    examId: p.exam.id,
    examName: p.exam.name,
    date: p.exam.date.toISOString().slice(0, 10),
    session: p.exam.session,
    version: p.version
  }));

  return emitAlertIfAffected({
    changeType: 'CLASSROOM_CONFIGURATION_CHANGED',
    summary: params.summary,
    affectedExams: affected
  });
}
