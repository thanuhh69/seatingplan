import { apiFetch } from './api';

export interface PaginationMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface PaginatedResponse<T> {
  items: T[];
  pagination: PaginationMeta;
}

export interface AcademicYearItem {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  isActive: boolean;
  _count?: { branches: number; students: number; exams: number };
}

export interface BranchItem {
  id: string;
  academicYearId: string;
  code: string;
  name: string;
  academicYear?: { id: string; name: string; isActive?: boolean };
  _count?: { sections: number; students: number; faculty: number };
}

export interface SectionItem {
  id: string;
  branchId: string;
  yearOfStudy: number;
  name: string;
  branch: {
    id: string;
    code: string;
    name: string;
    academicYearId: string;
    academicYear?: { id: string; name: string };
  };
  _count?: { students: number };
}

export interface StudentItem {
  id: string;
  academicYearId: string;
  regNo: string;
  name: string;
  branchId: string;
  sectionId: string;
  yearOfStudy: number;
  dob: string;
  email: string | null;
  isActive: boolean;
  academicYear?: { id: string; name: string };
  branch: { id: string; code: string; name: string };
  section: { id: string; name: string; yearOfStudy?: number };
  detentions: Array<{ id: string; fromDate: string; reason: string; active: boolean }>;
}

export interface CsvPreviewRow {
  rowNumber: number;
  regNo: string;
  name: string;
  branchCode: string;
  sectionName: string;
  yearOfStudy: number;
  dob: string;
  email: string | null;
  errors: string[];
}

export interface CsvPreviewResponse {
  totalRows: number;
  validCount: number;
  errorCount: number;
  duplicateCount?: number;
  detectedColumns?: Array<{ sourceHeader: string; mappedField: string }>;
  rows: CsvPreviewRow[];
}

export interface CsvCommitResponse {
  insertedCount: number;
  verifiedCount?: number;
  skippedErrorRows: number;
  duplicateCount?: number;
  totalRows: number;
  failedRows?: Array<{
    rowNumber: number;
    regNo: string;
    name: string;
    errors: string[];
  }>;
}

export interface DetentionItem {
  id: string;
  studentId: string;
  fromDate: string;
  toDate: string | null;
  reason: string;
  active: boolean;
  student: {
    id: string;
    regNo: string;
    name: string;
    yearOfStudy: number;
    academicYear: { id: string; name: string };
    branch: { id: string; code: string };
    section: { id: string; name: string };
  };
  createdBy?: { id: string; name: string; email: string } | null;
}

export type ClassroomTypeValue = 'NORMAL' | 'DRAWING_HALL' | 'SEMINAR_HALL';

export interface ClassroomItem {
  id: string;
  name: string;
  building: string;
  floor: number;
  type: ClassroomTypeValue;
  numColumns: number;
  benchesPerColumn: number[];
  studentsPerBench: number;
  totalBenches: number;
  capacity: number;
  isAvailable: boolean;
  notes: string | null;
}

export interface FacultyItem {
  id: string;
  employeeId: string | null;
  name: string;
  department: string | null;
  designation: string | null;
  email: string;
  phone: string | null;
  role: 'HOD' | 'INVIGILATOR' | 'FACULTY';
  branchId: string | null;
  userId: string | null;
  isActive: boolean;
  branch: { id: string; code: string; name: string } | null;
  reportPermission: {
    canViewMaster: boolean;
    canViewRoomPdf: boolean;
    canViewAttendance: boolean;
    canViewStudentList: boolean;
    branchOnly: boolean;
  } | null;
}

function toQuery(params: Record<string, string | number | boolean | undefined>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') {
      qs.set(k, String(v));
    }
  }
  const str = qs.toString();
  return str ? `?${str}` : '';
}

// Academic Years
export const fetchAcademicYears = (params: { page?: number; pageSize?: number; search?: string } = {}) =>
  apiFetch<PaginatedResponse<AcademicYearItem>>(`/admin/academic-years${toQuery(params)}`);

export const createAcademicYear = (body: {
  name: string;
  startDate: string;
  endDate: string;
  isActive: boolean;
}) =>
  apiFetch<AcademicYearItem>('/admin/academic-years', {
    method: 'POST',
    body: JSON.stringify(body)
  });

export const updateAcademicYear = (
  id: string,
  body: Partial<{ name: string; startDate: string; endDate: string; isActive: boolean }>
) =>
  apiFetch<AcademicYearItem>(`/admin/academic-years/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(body)
  });

// Branches
export const fetchBranches = (params: {
  academicYearId?: string;
  page?: number;
  pageSize?: number;
  search?: string;
} = {}) =>
  apiFetch<PaginatedResponse<BranchItem>>(`/admin/branches${toQuery(params)}`);

export const createBranch = (body: { academicYearId: string; code: string; name: string }) =>
  apiFetch<BranchItem>('/admin/branches', { method: 'POST', body: JSON.stringify(body) });

export const deleteBranch = (id: string) =>
  apiFetch<void>(`/admin/branches/${id}`, { method: 'DELETE' });

// Sections
export const fetchSections = (params: {
  academicYearId?: string;
  branchId?: string;
  yearOfStudy?: number;
  page?: number;
  pageSize?: number;
} = {}) =>
  apiFetch<PaginatedResponse<SectionItem>>(`/admin/sections${toQuery(params)}`);

export const createSection = (body: { branchId: string; yearOfStudy: number; name: string }) =>
  apiFetch<SectionItem>('/admin/sections', { method: 'POST', body: JSON.stringify(body) });

export const deleteSection = (id: string) =>
  apiFetch<void>(`/admin/sections/${id}`, { method: 'DELETE' });

// Students & CSV Import
export const fetchStudents = (params: {
  academicYearId?: string;
  branchId?: string;
  sectionId?: string;
  yearOfStudy?: number;
  detainedOnly?: boolean;
  search?: string;
  page?: number;
  pageSize?: number;
} = {}) =>
  apiFetch<PaginatedResponse<StudentItem>>(`/admin/students${toQuery(params)}`);

export const createStudent = (body: {
  academicYearId: string;
  regNo: string;
  name: string;
  branchId: string;
  sectionId: string;
  yearOfStudy: number;
  dob: string;
  email?: string;
}) =>
  apiFetch<StudentItem>('/admin/students', { method: 'POST', body: JSON.stringify(body) });

export const deleteStudent = (id: string) =>
  apiFetch<void>(`/admin/students/${id}`, { method: 'DELETE' });

export const previewStudentCsv = (body: {
  academicYearId: string;
  csvText?: string;
  fileBase64?: string;
  fileName?: string;
}) =>
  apiFetch<CsvPreviewResponse>('/admin/students/import/preview', {
    method: 'POST',
    body: JSON.stringify(body)
  });

export const commitStudentCsv = (body: {
  academicYearId: string;
  csvText?: string;
  fileBase64?: string;
  fileName?: string;
  skipErrors: boolean;
}) =>
  apiFetch<CsvCommitResponse>(
    '/admin/students/import/commit',
    { method: 'POST', body: JSON.stringify(body) }
  );

// Detentions
export const fetchDetentions = (params: {
  academicYearId?: string;
  status?: 'active' | 'inactive' | 'all';
  search?: string;
  page?: number;
  pageSize?: number;
} = {}) =>
  apiFetch<PaginatedResponse<DetentionItem>>(`/admin/detentions${toQuery(params)}`);

export const createDetention = (body: {
  academicYearId: string;
  regNo: string;
  fromDate: string;
  reason: string;
}) =>
  apiFetch<DetentionItem>('/admin/detentions', { method: 'POST', body: JSON.stringify(body) });

export const releaseDetention = (id: string, toDate?: string) =>
  apiFetch<DetentionItem>(`/admin/detentions/${id}/release`, {
    method: 'PATCH',
    body: JSON.stringify({ toDate })
  });

// Classrooms
export const fetchClassrooms = (params: {
  type?: ClassroomTypeValue;
  isAvailable?: boolean;
  search?: string;
  page?: number;
  pageSize?: number;
} = {}) =>
  apiFetch<PaginatedResponse<ClassroomItem>>(`/admin/classrooms${toQuery(params)}`);

export const createClassroom = (body: {
  name: string;
  building: string;
  floor: number;
  type: ClassroomTypeValue;
  benchesPerColumn: number[];
  studentsPerBench: number;
  isAvailable?: boolean;
  notes?: string;
}) =>
  apiFetch<ClassroomItem>('/admin/classrooms', { method: 'POST', body: JSON.stringify(body) });

export const updateClassroom = (
  id: string,
  body: Partial<{
    name: string;
    building: string;
    floor: number;
    type: ClassroomTypeValue;
    benchesPerColumn: number[];
    studentsPerBench: number;
    isAvailable: boolean;
    notes: string | null;
  }>
) =>
  apiFetch<ClassroomItem>(`/admin/classrooms/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(body)
  });

export const deleteClassroom = (id: string) =>
  apiFetch<void>(`/admin/classrooms/${id}`, { method: 'DELETE' });

// Faculty
export interface FacultyListResponse extends PaginatedResponse<FacultyItem> {
  departments?: string[];
}

export interface FacultyImportRowResult {
  rowNumber: number;
  employeeId: string;
  name: string;
  department: string | null;
  designation: string | null;
  email: string;
  phone: string | null;
  role: 'HOD' | 'INVIGILATOR' | 'FACULTY';
  action: 'CREATE' | 'UPDATE' | 'ERROR';
  existingFacultyId?: string;
  errors: string[];
}

export interface FacultyImportPreviewResponse {
  totalRows: number;
  validCount: number;
  createCount: number;
  updateCount: number;
  invalidCount: number;
  rows: FacultyImportRowResult[];
}

export interface FacultyImportCommitResponse {
  totalRows: number;
  addedCount: number;
  updatedCount: number;
  skippedCount: number;
  failedRows: FacultyImportRowResult[];
}

export const fetchFaculty = (params: {
  branchId?: string;
  department?: string;
  role?: 'HOD' | 'INVIGILATOR' | 'FACULTY';
  search?: string;
  page?: number;
  pageSize?: number;
} = {}) =>
  apiFetch<FacultyListResponse>(`/admin/faculty${toQuery(params)}`);

export const createFaculty = (body: {
  employeeId?: string | null;
  name: string;
  department?: string | null;
  designation?: string | null;
  email: string;
  phone?: string | null;
  role: 'HOD' | 'INVIGILATOR' | 'FACULTY';
  branchId?: string | null;
  password?: string;
  reportPermission?: {
    canViewMaster: boolean;
    canViewRoomPdf: boolean;
    canViewAttendance: boolean;
    canViewStudentList: boolean;
    branchOnly: boolean;
  };
}) =>
  apiFetch<FacultyItem>('/admin/faculty', { method: 'POST', body: JSON.stringify(body) });

export const updateFaculty = (
  id: string,
  body: Partial<{
    employeeId: string | null;
    name: string;
    department: string | null;
    designation: string | null;
    email: string;
    phone: string | null;
    role: 'HOD' | 'INVIGILATOR' | 'FACULTY';
    branchId: string | null;
    isActive: boolean;
    reportPermission: {
      canViewMaster: boolean;
      canViewRoomPdf: boolean;
      canViewAttendance: boolean;
      canViewStudentList: boolean;
      branchOnly: boolean;
    };
  }>
) =>
  apiFetch<FacultyItem>(`/admin/faculty/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(body)
  });

export const deleteFaculty = (id: string) =>
  apiFetch<void>(`/admin/faculty/${id}`, { method: 'DELETE' });

export const previewFacultyImport = (body: {
  csvText?: string;
  fileBase64?: string;
  fileName?: string;
}) =>
  apiFetch<FacultyImportPreviewResponse>('/admin/faculty/import/preview', {
    method: 'POST',
    body: JSON.stringify(body)
  });

export const commitFacultyImport = (body: {
  csvText?: string;
  fileBase64?: string;
  fileName?: string;
  confirmUpsert?: boolean;
}) =>
  apiFetch<FacultyImportCommitResponse>('/admin/faculty/import/commit', {
    method: 'POST',
    body: JSON.stringify(body)
  });
