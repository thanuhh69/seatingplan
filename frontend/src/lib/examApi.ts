import { apiFetch } from './api';
import type { PaginatedResponse } from './adminApi';

export type ExamType = 'MID1' | 'MID2' | 'SEMESTER' | 'SUPPLEMENTARY' | 'OTHER';
export type ExamSession = 'FN' | 'AN';
export type SubjectMode = 'SAME_SUBJECT' | 'DIFFERENT_SUBJECTS';
export type FloorOrder = 'GROUND_UP' | 'TOP_DOWN' | 'CUSTOM';
export type BenchDirection = 'FRONT_TO_BACK' | 'BACK_TO_FRONT';
export type ColumnOrder = 'LEFT_TO_RIGHT' | 'RIGHT_TO_LEFT';

export interface PriorityConfig {
  floorOrder: FloorOrder;
  benchDirection: BenchDirection;
  columnOrder: ColumnOrder;
  customRoomOrder: string[];
}

export interface ExamListItem {
  id: string;
  name: string;
  type: ExamType;
  date: string;
  session: ExamSession;
  startTime: string;
  endTime: string;
  subjectMode: SubjectMode;
  academicYear: { id: string; name: string };
  groups: Array<{
    id: string;
    yearOfStudy: number;
    subjectCode: string;
    subjectName: string;
    branch: { code: string };
    sections: Array<{ section: { name: string } }>;
  }>;
  _count: { rooms: number; plans: number };
  plans: Array<{ id: string; version: number; status: string; publishedAt: string | null }>;
}

export interface ExamRoomInvigilatorItem {
  facultyId: string;
  slotNo: number;
  role: 'CHIEF_INVIGILATOR' | 'INVIGILATOR';
  faculty: {
    id: string;
    name: string;
    email: string;
    phone?: string | null;
    department?: string | null;
    role: string;
  };
}

export interface ExamRoomStatus {
  id: string;
  name: string;
  building: string;
  floor: number;
  type: 'NORMAL' | 'DRAWING_HALL' | 'SEMINAR_HALL';
  numColumns: number;
  benchesPerColumn: number[];
  studentsPerBench: number;
  totalBenches: number;
  capacity: number;
  isAvailable: boolean;
  notes: string | null;
  physicalCapacity: number;
  effectivePerBench: number;
  effectiveCapacity: number;
  actualMaxPerBench: number | null;
  seatedCount: number | null;
  requiredInvigilators: number;
  requiredReason: string;
  maxInvigilators: number;
  conflicts: string[];
  warnings: string[];
  hasBlockingConflict: boolean;
  selected: boolean;
  priorityOrder: number | null;
  invigilatorId: string | null;
  invigilator: { id: string; name: string; email: string; role: string } | null;
  invigilators: ExamRoomInvigilatorItem[];
}

export interface ExamPlanSummary {
  id: string;
  version: number;
  status: 'DRAFT' | 'APPROVED' | 'PUBLISHED' | 'SUPERSEDED';
  approvedAt: string | null;
  publishedAt: string | null;
  priorityJson: PriorityConfig;
  validationJson: {
    valid: boolean;
    checks: Array<{ id: number; name: string; passed: boolean; message: string }>;
  } | null;
  createdAt: string;
  approvedBy: { id: string; name: string; email: string } | null;
  publishedBy: { id: string; name: string; email: string } | null;
  _count: { allocations: number; benchBlocks: number };
}

export interface ExamDetailResponse {
  exam: {
    id: string;
    academicYearId: string;
    academicYear: { id: string; name: string };
    name: string;
    type: ExamType;
    date: string;
    session: ExamSession;
    startTime: string;
    endTime: string;
    subjectMode: SubjectMode;
    createdAt: string;
  };
  groups: Array<{
    id: string;
    branchId: string;
    branchCode: string;
    branchName: string;
    yearOfStudy: number;
    sections: Array<{ id: string; name: string; yearOfStudy: number }>;
    subjectCode: string;
    subjectName: string;
    totalCount: number;
    detainedCount: number;
    eligibleCount: number;
    eligibleRegNos: string[];
    detainedRegNos: string[];
  }>;
  eligibility: {
    totalCount: number;
    detainedCount: number;
    eligibleCount: number;
    detainedRegNos: string[];
    eligibleRegNos: string[];
  };
  rooms: ExamRoomStatus[];
  selectedRooms: ExamRoomStatus[];
  busyInvigilators: Record<string, { examId: string; examName: string; roomName: string }>;
  capacitySummary: {
    eligibleCount: number;
    selectedRoomCount: number;
    selectedPhysicalCapacity: number;
    selectedEffectiveCapacity: number;
    shortage: number;
    selectedConflicts: string[];
    canGenerate: boolean;
  };
  plans: ExamPlanSummary[];
}

export const fetchExams = (params: { page?: number; pageSize?: number; search?: string } = {}) => {
  const qs = new URLSearchParams();
  if (params.page) qs.set('page', String(params.page));
  if (params.pageSize) qs.set('pageSize', String(params.pageSize));
  if (params.search) qs.set('search', params.search);
  const str = qs.toString();
  return apiFetch<PaginatedResponse<ExamListItem>>(`/exams${str ? `?${str}` : ''}`);
};

export const fetchExamDetail = (id: string) =>
  apiFetch<ExamDetailResponse>(`/exams/${id}`);

export const createExam = (body: {
  academicYearId: string;
  name: string;
  type: ExamType;
  date: string;
  session: ExamSession;
  startTime: string;
  endTime: string;
  groups: Array<{
    branchId: string;
    yearOfStudy: number;
    allSections?: boolean;
    sectionIds: string[];
    subjectCode: string;
    subjectName: string;
  }>;
}) =>
  apiFetch<ExamDetailResponse>('/exams', {
    method: 'POST',
    body: JSON.stringify(body)
  });

export const updateExamRooms = (
  examId: string,
  body: {
    rooms: Array<{
      roomId: string;
      invigilatorId?: string | null;
      invigilators?: Array<{
        facultyId: string;
        slotNo?: number;
        role?: 'CHIEF_INVIGILATOR' | 'INVIGILATOR';
      }>;
    }>;
    priority: PriorityConfig;
  }
) =>
  apiFetch<ExamDetailResponse>(`/exams/${examId}/rooms`, {
    method: 'PUT',
    body: JSON.stringify(body)
  });

export const deleteExam = (examId: string) =>
  apiFetch<void>(`/exams/${examId}`, { method: 'DELETE' });

export type SeatingPatternId =
  | 'CHECKERBOARD'
  | 'ALTERNATE_BENCH'
  | 'DIAGONAL'
  | 'REVERSE_DIAGONAL'
  | 'RANDOMIZED_CONSTRAINED'
  | 'MIXED_YEAR_DIAGONAL';

export interface PatternCapacityRow {
  patternId: SeatingPatternId;
  name: string;
  description: string;
  copyResistance: 1 | 2 | 3 | 4 | 5;
  available: boolean;
  unavailableReason: string | null;
  totalStudents: number;
  totalPhysicalSeats: number;
  totalUsableSeats: number;
  seatsUsed: number;
  benchesUsed: number;
  maxStudentsPerBench: number;
  roomsNeeded: number;
  selectedRoomsCount: number;
  extraRoomsNeeded: number;
  spareSeats: number;
  shortageSeats: number;
  estimatedInvigilators: number;
  fitStatus: 'FITS' | 'TIGHT' | 'SHORT';
  fitMessage: string;
  warnings: string[];
}

export interface PatternPreviewResponse {
  examId: string;
  totalStudents: number;
  distinctYearsCount: number;
  distinctSubjectsCount: number;
  recommendedPatternId: SeatingPatternId | null;
  anyFits: boolean;
  patterns: PatternCapacityRow[];
}

export interface PlanPatternConfig {
  patternId: SeatingPatternId;
  patternName: string;
  effectivePatternId: SeatingPatternId;
  effectivePatternName: string;
  seed: string | null;
  alternateColumnBlocks: boolean;
  regNoGapEnabled: boolean;
  regNoGapThreshold: number;
  regNoMinSeatDistance: number;
  generatedAt: string;
}

export interface ConflictCheckerReport {
  adjacentSameSubjectPairs: number;
  regNoGapViolations: number;
  unseatedCount: number;
  fellBackToDiagonal: boolean;
  fallbackReason: string | null;
  warnings: string[];
  samples: string[];
}

export const fetchPatternPreview = (
  examId: string,
  body: { roomIds: string[]; priority?: PriorityConfig }
) =>
  apiFetch<PatternPreviewResponse>(`/exams/${examId}/pattern-preview`, {
    method: 'POST',
    body: JSON.stringify(body)
  });

export const generateSeatingPlan = (
  examId: string,
  body: {
    priority?: PriorityConfig;
    patternId?: SeatingPatternId;
    seed?: string;
    alternateColumnBlocks?: boolean;
    regNoGapEnabled?: boolean;
    regNoGapThreshold?: number;
    regNoMinSeatDistance?: number;
  } = {}
) =>
  apiFetch<{
    plan: { id: string; version: number; status: string };
    allocatedCount: number;
    unseatedCount: number;
    validation: {
      valid: boolean;
      checks: Array<{ id: number; name: string; passed: boolean; message: string }>;
    };
    patternConfig: PlanPatternConfig | null;
    conflictReport: ConflictCheckerReport;
  }>(`/exams/${examId}/plans/generate`, {
    method: 'POST',
    body: JSON.stringify(body)
  });
