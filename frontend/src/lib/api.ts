const API_BASE = (import.meta.env.VITE_API_URL || '/api').replace(/\/+$/, '');

export type UserRole = 'ADMIN' | 'EXAM_CELL' | 'FACULTY';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  faculty: {
    id: string;
    role: 'HOD' | 'INVIGILATOR' | 'FACULTY';
    branch: { id: string; code: string; name: string } | null;
    reportPermission: {
      canViewMaster: boolean;
      canViewRoomPdf: boolean;
      canViewAttendance: boolean;
      canViewStudentList: boolean;
      branchOnly: boolean;
    } | null;
  } | null;
}

export interface OverviewStats {
  academicYears: number;
  branches: number;
  sections: number;
  students: number;
  classrooms: number;
  faculty: number;
  exams: number;
}

const TOKEN_STORAGE_KEY = 'smartseat_access_token';

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_STORAGE_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) {
    localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
  }
}

export class ApiError extends Error {
  status: number;
  details?: Array<{ path: string; message: string }>;

  constructor(
    status: number,
    message: string,
    details?: Array<{ path: string; message: string }>
  ) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export function formatApiError(err: unknown, fallback = 'Request failed'): string {
  if (err instanceof ApiError) {
    if (err.details && err.details.length > 0) {
      const detailText = err.details
        .slice(0, 4)
        .map((d) => (d.path ? `${d.path}: ${d.message}` : d.message))
        .join(' | ');
      if (err.message && !err.message.toLowerCase().includes('invalid request input')) {
        return err.message;
      }
      return detailText;
    }
    return err.message || fallback;
  }
  if (err instanceof Error) return err.message || fallback;
  return fallback;
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers
  });

  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(
      res.status,
      payload.message || `Request failed with status ${res.status}`,
      payload.details
    );
  }
  return payload as T;
}

export async function downloadApiFile(path: string, fallbackFilename: string): Promise<void> {
  const token = getStoredToken();
  const headers = new Headers();
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  const res = await fetch(`${API_BASE}${path}`, { headers });
  if (!res.ok) {
    const payload = await res.json().catch(() => ({}));
    throw new ApiError(
      res.status,
      payload.message || `Download failed (${res.status})`
    );
  }
  const blob = await res.blob();
  const disposition = res.headers.get('Content-Disposition') || '';
  const match = disposition.match(/filename="?([^"]+)"?/i);
  const filename = match?.[1] || fallbackFilename;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function loginRequest(
  email: string,
  password: string
): Promise<{ token: string; user: AuthUser }> {
  return apiFetch('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password })
  });
}

export async function fetchMe(): Promise<{ user: AuthUser }> {
  return apiFetch('/auth/me');
}

export async function fetchOverviewStats(): Promise<OverviewStats> {
  return apiFetch('/overview/stats');
}
