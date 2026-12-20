import { apiFetch } from './api';
import type { ConflictCheckerReport, PlanPatternConfig } from './examApi';

export interface ValidationCheck {
  id: number;
  name: string;
  passed: boolean;
  message: string;
}

export interface ValidationReport {
  valid: boolean;
  checks: ValidationCheck[];
}

export interface PlanOverviewResponse {
  plan: {
    id: string;
    examId: string;
    version: number;
    status: 'DRAFT' | 'APPROVED' | 'PUBLISHED' | 'SUPERSEDED';
    approvedAt: string | null;
    approvedBy: { id: string; name: string; email: string } | null;
    publishedAt: string | null;
    publishedBy: { id: string; name: string; email: string } | null;
    validationJson: ValidationReport | null;
    patternConfig?: PlanPatternConfig | null;
    conflictReport?: ConflictCheckerReport | null;
    createdAt: string;
  };
  exam: {
    id: string;
    name: string;
    type: string;
    date: string;
    session: string;
    startTime: string;
    endTime: string;
    subjectMode: 'SAME_SUBJECT' | 'DIFFERENT_SUBJECTS';
    academicYear: { id: string; name: string };
  };
  rooms: Array<{
    roomId: string;
    name: string;
    building: string;
    floor: number;
    type: 'NORMAL' | 'DRAWING_HALL' | 'SEMINAR_HALL';
    numColumns: number;
    benchesPerColumn: number[];
    studentsPerBench: number;
    totalBenches: number;
    capacity: number;
    effectivePerBench: number;
    effectiveCapacity: number;
    blockedBenches: number;
    seatedCount: number;
    invigilatorName: string | null;
  }>;
  totalAllocated: number;
  unseatedStudents: Array<{
    id: string;
    regNo: string;
    name: string;
    yearOfStudy: number;
    branch: { code: string };
    section: { name: string };
  }>;
}

export interface BenchStudent {
  allocationId: string;
  studentId: string;
  regNo: string;
  name: string;
  branchCode: string;
  sectionName: string;
  yearOfStudy: number;
  subjectCode: string | null;
  subjectName: string | null;
  seatNo: number;
}

export interface BenchCell {
  columnNo: number;
  benchNo: number;
  blocked: boolean;
  blockReason: string | null;
  color: 'GREEN' | 'RED';
  capacity: number;
  physicalCapacity: number;
  freeSeats: number;
  students: BenchStudent[];
}

export interface RoomLayoutResponse {
  planId: string;
  planVersion: number;
  planStatus: 'DRAFT' | 'APPROVED' | 'PUBLISHED' | 'SUPERSEDED';
  exam: { id: string; name: string; date: string; session: string; subjectMode: string };
  validation: ValidationReport | null;
  patternConfig?: PlanPatternConfig | null;
  conflictReport?: ConflictCheckerReport | null;
  room: {
    roomId: string;
    name: string;
    building: string;
    floor: number;
    type: 'NORMAL' | 'DRAWING_HALL' | 'SEMINAR_HALL';
    effectivePerBench: number;
    studentsPerBench: number;
    totalBenches: number;
    invigilatorName: string | null;
    invigilators?: Array<{
      facultyId: string;
      name: string;
      email: string | null;
      phone: string | null;
      slotNo: number;
      role: 'CHIEF_INVIGILATOR' | 'INVIGILATOR';
    }>;
  };
  counters: {
    totalBenches: number;
    allocatedBenches: number;
    notAllocatedBenches: number;
    blockedBenches: number;
    totalEffectiveSeats: number;
    occupiedSeats: number;
    emptySeats: number;
  };
  columns: Array<{
    columnNo: number;
    benchCount: number;
    benches: BenchCell[];
  }>;
}

export interface PlanNotificationSummary {
  planId: string;
  invigilatorCount: number;
  email: { sent: number; failed: number; skipped: number; pending: number };
  whatsapp: { sent: number; failed: number; skipped: number; pending: number };
  warnings: string[];
  deliveryMode?: {
    email: 'smtp' | 'console';
    whatsapp: 'meta' | 'twilio' | 'console';
  };
  logs: Array<{
    id: string;
    channel: 'EMAIL' | 'WHATSAPP';
    recipientEmail: string;
    recipientPhone: string | null;
    recipientRole: string;
    notificationType: string;
    subject: string;
    status: 'PENDING' | 'SENT' | 'FAILED' | 'SKIPPED' | 'RETRIED';
    errorMessage: string | null;
    faculty: { id: string; name: string; email: string; phone: string | null } | null;
  }>;
}

export const fetchPlanNotificationSummary = (planId: string) =>
  apiFetch<PlanNotificationSummary>(`/plans/${planId}/notifications/summary`);

export const retryNotificationLog = (notificationId: string) =>
  apiFetch(`/notifications/${notificationId}/retry`, { method: 'POST' });

export const resendPlanNotifications = (planId: string) =>
  apiFetch<PlanNotificationSummary>(`/plans/${planId}/notifications/resend`, { method: 'POST' });

export const fetchPlanOverview = (planId: string) =>
  apiFetch<PlanOverviewResponse>(`/plans/${planId}/overview`);

export const fetchRoomLayout = (planId: string, roomId: string) =>
  apiFetch<RoomLayoutResponse>(`/plans/${planId}/rooms/${roomId}/layout`);

export const searchRollInPlan = (planId: string, regNo: string) =>
  apiFetch<{
    allocationId: string;
    student: { id: string; regNo: string; name: string };
    room: { id: string; name: string; building: string; floor: number };
    columnNo: number;
    benchNo: number;
    seatNo: number;
  }>(`/plans/${planId}/search?regNo=${encodeURIComponent(regNo)}`);

export const manualAssignSeat = (
  planId: string,
  body: { roomId: string; columnNo: number; benchNo: number; regNo: string }
) =>
  apiFetch<{ validation: ValidationReport }>(`/plans/${planId}/actions/assign`, {
    method: 'POST',
    body: JSON.stringify(body)
  });

export const manualRemoveSeat = (planId: string, allocationId: string) =>
  apiFetch<{ validation: ValidationReport }>(`/plans/${planId}/actions/remove`, {
    method: 'POST',
    body: JSON.stringify({ allocationId })
  });

export const manualReplaceSeat = (planId: string, allocationId: string, newRegNo: string) =>
  apiFetch<{ validation: ValidationReport }>(`/plans/${planId}/actions/replace`, {
    method: 'POST',
    body: JSON.stringify({ allocationId, newRegNo })
  });

export const manualBlockBench = (
  planId: string,
  body: { roomId: string; columnNo: number; benchNo: number; reason?: string }
) =>
  apiFetch<{ validation: ValidationReport }>(`/plans/${planId}/actions/block`, {
    method: 'POST',
    body: JSON.stringify(body)
  });

export const manualUnblockBench = (
  planId: string,
  body: { roomId: string; columnNo: number; benchNo: number }
) =>
  apiFetch<{ validation: ValidationReport }>(`/plans/${planId}/actions/unblock`, {
    method: 'POST',
    body: JSON.stringify(body)
  });

export const approvePlan = (planId: string) =>
  apiFetch<{ plan: { id: string; status: string }; validation: ValidationReport }>(
    `/plans/${planId}/approve`,
    { method: 'POST', body: JSON.stringify({ confirmed: true }) }
  );

export const publishPlan = (planId: string) =>
  apiFetch<{
    plan: { id: string; status: string; version: number };
    validation: ValidationReport;
    replacesVersion: number | null;
  }>(`/plans/${planId}/publish`, {
    method: 'POST',
    body: JSON.stringify({ confirmed: true })
  });

export interface AuditLogItem {
  id: string;
  actorRole: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  beforeSummary: Record<string, unknown> | null;
  afterSummary: Record<string, unknown> | null;
  ipAddress: string | null;
  createdAt: string;
  actorUser: { id: string; name: string; email: string; role: string } | null;
}

export const fetchAuditLogs = (params: {
  page?: number;
  pageSize?: number;
  search?: string;
  entityType?: string;
} = {}) => {
  const qs = new URLSearchParams();
  if (params.page) qs.set('page', String(params.page));
  if (params.pageSize) qs.set('pageSize', String(params.pageSize));
  if (params.search) qs.set('search', params.search);
  if (params.entityType) qs.set('entityType', params.entityType);
  const str = qs.toString();
  return apiFetch<{
    items: AuditLogItem[];
    pagination: { page: number; pageSize: number; total: number; totalPages: number };
  }>(`/audit-logs${str ? `?${str}` : ''}`);
};
