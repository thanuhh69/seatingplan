import { parse } from 'csv-parse/sync';
import * as XLSX from 'xlsx';
import { normalizeE164Phone } from '../lib/phone.js';

export const MAX_FACULTY_IMPORT_BYTES = 5 * 1024 * 1024; // 5 MB

export interface ExistingFacultyLookup {
  id: string;
  employeeId: string | null;
  email: string;
  name: string;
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

export interface FacultyImportPreview {
  totalRows: number;
  validCount: number;
  createCount: number;
  updateCount: number;
  invalidCount: number;
  rows: FacultyImportRowResult[];
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function sanitizeText(raw: unknown, maxLen = 120): string {
  if (raw == null) return '';
  return String(raw)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLen);
}

function normalizeHeader(header: string): string {
  return header
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

const HEADER_ALIASES: Record<string, string> = {
  employeeid: 'employeeId',
  empid: 'employeeId',
  empno: 'employeeId',
  staffid: 'employeeId',
  facultyid: 'employeeId',
  id: 'employeeId',
  name: 'name',
  fullname: 'name',
  facultyname: 'name',
  department: 'department',
  dept: 'department',
  branch: 'department',
  designation: 'designation',
  title: 'designation',
  position: 'designation',
  email: 'email',
  emailid: 'email',
  emailaddress: 'email',
  phone: 'phone',
  phonenumber: 'phone',
  mobile: 'phone',
  mobilenumber: 'phone',
  whatsapp: 'phone',
  whatsappnumber: 'phone',
  phonewhatsappnumber: 'phone',
  role: 'role'
};

function parseRawRecordsFromBuffer(
  buffer: Buffer,
  fileName: string
): Array<Record<string, string>> {
  if (buffer.byteLength > MAX_FACULTY_IMPORT_BYTES) {
    throw new Error(
      `File exceeds maximum allowed size of ${MAX_FACULTY_IMPORT_BYTES / (1024 * 1024)} MB`
    );
  }

  const lower = fileName.toLowerCase();
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
    const workbook = XLSX.read(buffer, { type: 'buffer' });
    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) {
      throw new Error('Excel workbook contains no sheets');
    }
    const sheet = workbook.Sheets[firstSheetName];
    const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
      defval: '',
      raw: false
    });
    return rawRows.map((row) => {
      const normalized: Record<string, string> = {};
      for (const [key, val] of Object.entries(row)) {
        const canonical = HEADER_ALIASES[normalizeHeader(key)];
        if (canonical) {
          normalized[canonical] = sanitizeText(val, 200);
        }
      }
      return normalized;
    });
  }

  // CSV fallback
  const text = buffer.toString('utf8').replace(/^\uFEFF/, '');
  return parseRawRecordsFromCsvText(text);
}

function parseRawRecordsFromCsvText(csvText: string): Array<Record<string, string>> {
  const cleaned = csvText.replace(/^\uFEFF/, '').trim();
  if (!cleaned) return [];

  const records = parse(cleaned, {
    columns: (headers: string[]) =>
      headers.map((h) => HEADER_ALIASES[normalizeHeader(h)] ?? h),
    skip_empty_lines: true,
    trim: true,
    relax_column_count: true
  }) as Array<Record<string, unknown>>;

  return records.map((row) => {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(row)) {
      out[k] = sanitizeText(v, 200);
    }
    return out;
  });
}

export function parseAndValidateFacultyImport(params: {
  csvText?: string;
  fileBase64?: string;
  fileName?: string;
  existingFaculty: ExistingFacultyLookup[];
}): FacultyImportPreview {
  let rawRecords: Array<Record<string, string>> = [];

  if (params.fileBase64) {
    const buffer = Buffer.from(params.fileBase64, 'base64');
    rawRecords = parseRawRecordsFromBuffer(buffer, params.fileName || 'faculty.xlsx');
  } else if (params.csvText) {
    if (Buffer.byteLength(params.csvText, 'utf8') > MAX_FACULTY_IMPORT_BYTES) {
      throw new Error('CSV payload exceeds 5 MB limit');
    }
    rawRecords = parseRawRecordsFromCsvText(params.csvText);
  } else {
    throw new Error('Provide either a CSV/Excel file or CSV text');
  }

  const existingByEmpId = new Map<string, ExistingFacultyLookup>();
  const existingByEmail = new Map<string, ExistingFacultyLookup>();
  for (const f of params.existingFaculty) {
    if (f.employeeId) existingByEmpId.set(f.employeeId.toUpperCase(), f);
    existingByEmail.set(f.email.toLowerCase(), f);
  }

  const seenEmpIds = new Set<string>();
  const seenEmails = new Set<string>();

  const rows: FacultyImportRowResult[] = rawRecords.map((rec, idx) => {
    const rowNumber = idx + 2; // 1-indexed + header row
    const errors: string[] = [];

    const employeeId = sanitizeText(rec.employeeId, 40).toUpperCase();
    const name = sanitizeText(rec.name, 120);
    const department = sanitizeText(rec.department, 80) || null;
    const designation = sanitizeText(rec.designation, 80) || null;
    const email = sanitizeText(rec.email, 160).toLowerCase();
    const rawPhone = sanitizeText(rec.phone, 40);
    const rawRole = sanitizeText(rec.role, 30).toUpperCase();

    let role: 'HOD' | 'INVIGILATOR' | 'FACULTY' = 'INVIGILATOR';
    if (rawRole === 'HOD' || rawRole === 'INVIGILATOR' || rawRole === 'FACULTY') {
      role = rawRole;
    }

    if (!employeeId) {
      errors.push('Employee ID is required');
    } else if (!/^[A-Z0-9_-]{2,40}$/.test(employeeId)) {
      errors.push('Employee ID must be 2–40 alphanumeric characters (- or _ allowed)');
    }

    if (!name || name.length < 2) {
      errors.push('Name is required (min 2 characters)');
    }

    if (!email) {
      errors.push('Email is required');
    } else if (!EMAIL_REGEX.test(email)) {
      errors.push(`Invalid email address "${email}"`);
    }

    const phoneRes = normalizeE164Phone(rawPhone);
    if (!phoneRes.valid) {
      errors.push(phoneRes.error || 'Invalid phone number');
    }

    // Intra-file duplicate checks
    if (employeeId) {
      if (seenEmpIds.has(employeeId)) {
        errors.push(`Duplicate Employee ID "${employeeId}" inside file`);
      } else {
        seenEmpIds.add(employeeId);
      }
    }
    if (email) {
      if (seenEmails.has(email)) {
        errors.push(`Duplicate Email "${email}" inside file`);
      } else {
        seenEmails.add(email);
      }
    }

    // Check against existing DB records
    const matchByEmp = employeeId ? existingByEmpId.get(employeeId) : undefined;
    const matchByEmail = email ? existingByEmail.get(email) : undefined;

    let action: 'CREATE' | 'UPDATE' | 'ERROR' = 'CREATE';
    let existingFacultyId: string | undefined;

    if (matchByEmp) {
      action = 'UPDATE';
      existingFacultyId = matchByEmp.id;
      if (matchByEmail && matchByEmail.id !== matchByEmp.id) {
        errors.push(
          `Email "${email}" already belongs to another faculty member (${matchByEmail.name})`
        );
      }
    } else if (matchByEmail) {
      errors.push(
        `Email "${email}" already exists in database (Employee ID: ${matchByEmail.employeeId ?? 'none'})`
      );
    }

    if (errors.length > 0) {
      action = 'ERROR';
    }

    return {
      rowNumber,
      employeeId,
      name,
      department,
      designation,
      email,
      phone: phoneRes.normalized,
      role,
      action,
      existingFacultyId,
      errors
    };
  });

  const createCount = rows.filter((r) => r.action === 'CREATE').length;
  const updateCount = rows.filter((r) => r.action === 'UPDATE').length;
  const invalidCount = rows.filter((r) => r.action === 'ERROR').length;

  return {
    totalRows: rows.length,
    validCount: createCount + updateCount,
    createCount,
    updateCount,
    invalidCount,
    rows
  };
}
