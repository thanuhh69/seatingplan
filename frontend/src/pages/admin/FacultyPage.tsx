import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  Download,
  Edit3,
  FileSpreadsheet,
  Plus,
  Trash2,
  Upload,
  Users,
  X
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  commitFacultyImport,
  createFaculty,
  deleteFaculty,
  fetchAcademicYears,
  fetchBranches,
  fetchFaculty,
  previewFacultyImport,
  updateFaculty,
  type FacultyImportCommitResponse,
  type FacultyImportPreviewResponse,
  type FacultyItem
} from '../../lib/adminApi';
import { ApiError } from '../../lib/api';
import { PaginationBar } from '../../components/PaginationBar';
import { ConfirmDialog } from '../../components/ConfirmDialog';

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const idx = result.indexOf(',');
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

function downloadSampleTemplate() {
  const rows = [
    ['Employee ID', 'Name', 'Department', 'Designation', 'Email', 'Phone'],
    ['FAC001', 'Dr. Rajesh Verma', 'CSE', 'Associate Professor', 'rajesh.verma@smartseat.edu', '+919876543210'],
    ['FAC002', 'Prof. Sneha Nair', 'ECE', 'Assistant Professor', 'sneha.nair@smartseat.edu', '9876543211']
  ];
  const csv = rows.map((r) => r.map((v) => `"${v.replace(/"/g, '""')}"`).join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'faculty-import-template.csv';
  a.click();
  URL.revokeObjectURL(url);
}

function downloadErrorReport(preview: FacultyImportPreviewResponse) {
  const header = ['Row', 'Employee ID', 'Name', 'Department', 'Designation', 'Email', 'Phone', 'Errors'];
  const badRows = preview.rows.filter((r) => r.action === 'ERROR');
  const lines = [
    header.join(','),
    ...badRows.map((r) =>
      [
        r.rowNumber,
        r.employeeId,
        r.name,
        r.department ?? '',
        r.designation ?? '',
        r.email,
        r.phone ?? '',
        r.errors.join('; ')
      ]
        .map((v) => `"${String(v).replace(/"/g, '""')}"`)
        .join(',')
    )
  ].join('\n');

  const blob = new Blob([lines], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'faculty-import-errors.csv';
  a.click();
  URL.revokeObjectURL(url);
}

export function FacultyPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = useState<'list' | 'import' | 'add'>('list');
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [filterRole, setFilterRole] = useState<string>('');
  const [filterDepartment, setFilterDepartment] = useState<string>('');

  // Toast / banner feedback
  const [toastSuccess, setToastSuccess] = useState<string | null>(null);
  const [toastError, setToastError] = useState<string | null>(null);

  // Manual Add Form
  const [employeeId, setEmployeeId] = useState('');
  const [name, setName] = useState('');
  const [department, setDepartment] = useState('');
  const [designation, setDesignation] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState<'HOD' | 'INVIGILATOR' | 'FACULTY'>('INVIGILATOR');
  const [branchId, setBranchId] = useState('');
  const [password, setPassword] = useState('');

  // Import state
  const [uploadFileName, setUploadFileName] = useState<string>('');
  const [uploadFileBase64, setUploadFileBase64] = useState<string>('');
  const [importPreview, setImportPreview] = useState<FacultyImportPreviewResponse | null>(null);
  const [importSummary, setImportSummary] = useState<FacultyImportCommitResponse | null>(null);
  const [confirmUpsert, setConfirmUpsert] = useState(true);

  // Edit modal state
  const [editingFaculty, setEditingFaculty] = useState<FacultyItem | null>(null);
  const [editEmpId, setEditEmpId] = useState('');
  const [editName, setEditName] = useState('');
  const [editDepartment, setEditDepartment] = useState('');
  const [editDesignation, setEditDesignation] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editRole, setEditRole] = useState<'HOD' | 'INVIGILATOR' | 'FACULTY'>('INVIGILATOR');
  const [editBranchId, setEditBranchId] = useState('');
  const [editIsActive, setEditIsActive] = useState(true);
  const [editError, setEditError] = useState<string | null>(null);

  // Delete confirmation dialog state
  const [deletingFaculty, setDeletingFaculty] = useState<FacultyItem | null>(null);

  const yearsQuery = useQuery({
    queryKey: ['academic-years', 'all'],
    queryFn: () => fetchAcademicYears({ page: 1, pageSize: 20 })
  });
  const activeYearId =
    yearsQuery.data?.items.find((y) => y.isActive)?.id ?? yearsQuery.data?.items[0]?.id;

  const branchesQuery = useQuery({
    queryKey: ['branches', activeYearId],
    queryFn: () => fetchBranches({ academicYearId: activeYearId, page: 1, pageSize: 100 }),
    enabled: Boolean(activeYearId)
  });

  const facultyQuery = useQuery({
    queryKey: ['faculty', filterRole, filterDepartment, search, page],
    queryFn: () =>
      fetchFaculty({
        role: (filterRole || undefined) as 'HOD' | 'INVIGILATOR' | 'FACULTY' | undefined,
        department: filterDepartment || undefined,
        search: search || undefined,
        page,
        pageSize: 15
      })
  });

  const createMut = useMutation({
    mutationFn: createFaculty,
    onSuccess: (created) => {
      setEmployeeId('');
      setName('');
      setDepartment('');
      setDesignation('');
      setEmail('');
      setPhone('');
      setPassword('');
      setToastError(null);
      setToastSuccess(`Added faculty member "${created.name}".`);
      setActiveTab('list');
      void queryClient.invalidateQueries({ queryKey: ['faculty'] });
      void queryClient.invalidateQueries({ queryKey: ['overview-stats'] });
    },
    onError: (err) => {
      setToastSuccess(null);
      setToastError(err instanceof ApiError ? err.message : 'Failed to add faculty');
    }
  });

  const updateMut = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Parameters<typeof updateFaculty>[1] }) =>
      updateFaculty(id, body),
    onSuccess: (updated) => {
      setEditingFaculty(null);
      setEditError(null);
      setToastError(null);
      setToastSuccess(`Updated "${updated.name}". Next notifications will use updated contact details.`);
      void queryClient.invalidateQueries({ queryKey: ['faculty'] });
    },
    onError: (err) => {
      setEditError(err instanceof ApiError ? err.message : 'Failed to update faculty');
    }
  });

  const toggleActiveMut = useMutation({
    mutationFn: (f: FacultyItem) => updateFaculty(f.id, { isActive: !f.isActive }),
    onSuccess: (updated) => {
      setToastError(null);
      setToastSuccess(
        updated.isActive ? `Reactivated "${updated.name}".` : `Deactivated "${updated.name}".`
      );
      void queryClient.invalidateQueries({ queryKey: ['faculty'] });
    },
    onError: (err) => {
      setToastSuccess(null);
      setToastError(err instanceof ApiError ? err.message : 'Failed to update status');
    }
  });

  const deleteMut = useMutation({
    mutationFn: deleteFaculty,
    onSuccess: () => {
      const removedName = deletingFaculty?.name ?? 'Faculty member';
      setDeletingFaculty(null);
      setToastError(null);
      setToastSuccess(`Deleted "${removedName}".`);
      void queryClient.invalidateQueries({ queryKey: ['faculty'] });
      void queryClient.invalidateQueries({ queryKey: ['overview-stats'] });
    },
    onError: (err) => {
      setDeletingFaculty(null);
      setToastSuccess(null);
      setToastError(err instanceof ApiError ? err.message : 'Cannot delete faculty');
    }
  });

  const previewMut = useMutation({
    mutationFn: previewFacultyImport,
    onSuccess: (data) => {
      setImportPreview(data);
      setImportSummary(null);
      setToastError(null);
    },
    onError: (err) => {
      setImportPreview(null);
      setToastError(err instanceof ApiError ? err.message : 'Unable to parse file');
    }
  });

  const commitMut = useMutation({
    mutationFn: commitFacultyImport,
    onSuccess: (res) => {
      setImportSummary(res);
      setImportPreview(null);
      setToastError(null);
      setToastSuccess(
        `Faculty import complete: ${res.addedCount} added, ${res.updatedCount} updated, ${res.skippedCount} skipped.`
      );
      void queryClient.invalidateQueries({ queryKey: ['faculty'] });
      void queryClient.invalidateQueries({ queryKey: ['overview-stats'] });
    },
    onError: (err) => {
      setToastError(err instanceof ApiError ? err.message : 'Faculty import failed');
    }
  });

  function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setToastError(null);
    createMut.mutate({
      employeeId: employeeId.trim() || null,
      name,
      department: department.trim() || null,
      designation: designation.trim() || null,
      email,
      phone: phone.trim() || null,
      role,
      branchId: branchId || null,
      password: password.trim() || undefined
    });
  }

  function openEditModal(f: FacultyItem) {
    setEditingFaculty(f);
    setEditEmpId(f.employeeId ?? '');
    setEditName(f.name);
    setEditDepartment(f.department ?? '');
    setEditDesignation(f.designation ?? '');
    setEditEmail(f.email);
    setEditPhone(f.phone ?? '');
    setEditRole(f.role);
    setEditBranchId(f.branchId ?? '');
    setEditIsActive(f.isActive);
    setEditError(null);
  }

  function handleEditSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!editingFaculty) return;
    setEditError(null);
    updateMut.mutate({
      id: editingFaculty.id,
      body: {
        employeeId: editEmpId.trim() || null,
        name: editName.trim(),
        department: editDepartment.trim() || null,
        designation: editDesignation.trim() || null,
        email: editEmail.trim(),
        phone: editPhone.trim() || null,
        role: editRole,
        branchId: editBranchId || null,
        isActive: editIsActive
      }
    });
  }

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setToastError(null);
    setImportSummary(null);

    if (file.size > MAX_UPLOAD_BYTES) {
      setToastError('File is too large. Maximum allowed size is 5 MB.');
      return;
    }

    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.xlsx') && !lower.endsWith('.xls') && !lower.endsWith('.csv')) {
      setToastError('Unsupported file type. Please upload a .xlsx, .xls, or .csv file.');
      return;
    }

    try {
      const b64 = await readFileAsBase64(file);
      setUploadFileName(file.name);
      setUploadFileBase64(b64);
      previewMut.mutate({ fileBase64: b64, fileName: file.name });
    } catch (err) {
      setToastError(err instanceof Error ? err.message : 'Could not read selected file');
    }
  }

  const departmentOptions = facultyQuery.data?.departments ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Faculty &amp; Invigilators</h1>
          <p className="text-sm text-slate-600 mt-1">
            Manage faculty profiles, WhatsApp &amp; email contacts, department assignments, and bulk Excel/CSV imports.
          </p>
        </div>

        {isAdmin && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('list')}
              className={`rounded-lg px-3.5 py-2 text-sm font-semibold border transition-colors ${
                activeTab === 'list'
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              Faculty Directory
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('import')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-semibold border transition-colors ${
                activeTab === 'import'
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              <FileSpreadsheet className="h-4 w-4" />
              Import from Excel/CSV
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('add')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-semibold border transition-colors ${
                activeTab === 'add'
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              <Plus className="h-4 w-4" />
              Add Faculty
            </button>
          </div>
        )}
      </div>

      {toastSuccess && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          <span className="inline-flex items-center gap-2 font-medium">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
            {toastSuccess}
          </span>
          <button
            type="button"
            onClick={() => setToastSuccess(null)}
            className="text-emerald-700 hover:text-emerald-950"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {toastError && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          <span>{toastError}</span>
          <button
            type="button"
            onClick={() => setToastError(null)}
            className="text-red-700 hover:text-red-950"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Tab: Manual Add Faculty */}
      {isAdmin && activeTab === 'add' && (
        <form
          onSubmit={handleCreate}
          className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-4"
        >
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Plus className="h-4 w-4 text-emerald-600" />
            Add Faculty Member Manually
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Employee ID
              </label>
              <input
                type="text"
                placeholder="FAC001"
                value={employeeId}
                onChange={(e) => setEmployeeId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Full Name *</label>
              <input
                type="text"
                required
                placeholder="Dr. A. Kumar"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Department</label>
              <input
                type="text"
                placeholder="CSE / ECE / MECH"
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Designation</label>
              <input
                type="text"
                placeholder="Assistant Professor"
                value={designation}
                onChange={(e) => setDesignation(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Email *</label>
              <input
                type="email"
                required
                placeholder="kumar@college.edu"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Phone (WhatsApp, e.g. +919876543210)
              </label>
              <input
                type="tel"
                placeholder="+91 98765 43210"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Role</label>
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as 'HOD' | 'INVIGILATOR' | 'FACULTY')}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="INVIGILATOR">Invigilator</option>
                <option value="HOD">HOD</option>
                <option value="FACULTY">Faculty</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Branch (for HODs)</label>
              <select
                value={branchId}
                onChange={(e) => setBranchId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="">General / Unassigned</option>
                {branchesQuery.data?.items.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.code} — {b.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Login Password (optional)
              </label>
              <input
                type="password"
                minLength={8}
                placeholder="Min 8 chars for portal"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('list')}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={createMut.isPending}
              className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {createMut.isPending ? 'Saving...' : 'Add Faculty'}
            </button>
          </div>
        </form>
      )}

      {/* Tab: Import from Excel / CSV */}
      {isAdmin && activeTab === 'import' && (
        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-semibold text-slate-900 text-base">
                Import Faculty from Excel or CSV
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Supports .xlsx, .xls, and .csv (max 5 MB). Columns: Employee ID, Name, Department, Designation, Email, Phone (WhatsApp).
              </p>
            </div>
            <button
              type="button"
              onClick={downloadSampleTemplate}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
            >
              <Download className="h-4 w-4" />
              Download sample template
            </button>
          </div>

          <label className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50/60 p-6 cursor-pointer hover:border-emerald-400 hover:bg-emerald-50/30 transition-colors">
            <Upload className="h-7 w-7 text-emerald-600 mb-2" />
            <span className="text-sm font-semibold text-slate-800">
              {uploadFileName ? `Selected: ${uploadFileName}` : 'Click to select .xlsx, .xls, or .csv file'}
            </span>
            <span className="text-xs text-slate-500 mt-1">
              Phones are normalized to E.164 (default +91). Existing Employee IDs are updated after confirmation.
            </span>
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={handleFileSelect}
              className="hidden"
            />
          </label>

          {previewMut.isPending && (
            <p className="text-sm text-slate-500">Parsing and validating rows...</p>
          )}

          {importPreview && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-lg border border-slate-200 p-3">
                  <p className="text-xs text-slate-500">Total Rows</p>
                  <p className="text-xl font-bold text-slate-900">{importPreview.totalRows}</p>
                </div>
                <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-3">
                  <p className="text-xs text-emerald-700">New (Add)</p>
                  <p className="text-xl font-bold text-emerald-700">{importPreview.createCount}</p>
                </div>
                <div className="rounded-lg border border-amber-200 bg-amber-50/50 p-3">
                  <p className="text-xs text-amber-800">Existing (Update)</p>
                  <p className="text-xl font-bold text-amber-800">{importPreview.updateCount}</p>
                </div>
                <div className="rounded-lg border border-red-200 bg-red-50/50 p-3">
                  <p className="text-xs text-red-700">Invalid (Skipped)</p>
                  <p className="text-xl font-bold text-red-700">{importPreview.invalidCount}</p>
                </div>
              </div>

              {importPreview.updateCount > 0 && (
                <label className="flex items-center gap-2 text-xs text-slate-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                  <input
                    type="checkbox"
                    checked={confirmUpsert}
                    onChange={(e) => setConfirmUpsert(e.target.checked)}
                    className="rounded border-amber-400 text-emerald-600"
                  />
                  <span>
                    Confirm updating <strong>{importPreview.updateCount}</strong> existing faculty record(s) matched by Employee ID (uncheck to skip existing records).
                  </span>
                </label>
              )}

              <div className="overflow-x-auto border border-slate-200 rounded-lg max-h-80 overflow-y-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 uppercase text-slate-500 sticky top-0">
                    <tr>
                      <th className="px-3 py-2">Row</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2">Employee ID</th>
                      <th className="px-3 py-2">Name</th>
                      <th className="px-3 py-2">Dept / Designation</th>
                      <th className="px-3 py-2">Email</th>
                      <th className="px-3 py-2">Phone (E.164)</th>
                      <th className="px-3 py-2">Validation</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {importPreview.rows.map((r) => (
                      <tr
                        key={r.rowNumber}
                        className={r.action === 'ERROR' ? 'bg-red-50/50' : ''}
                      >
                        <td className="px-3 py-2 text-slate-500">{r.rowNumber}</td>
                        <td className="px-3 py-2">
                          <span
                            className={`inline-flex px-2 py-0.5 rounded-full font-semibold ${
                              r.action === 'CREATE'
                                ? 'bg-emerald-100 text-emerald-800'
                                : r.action === 'UPDATE'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-red-100 text-red-700'
                            }`}
                          >
                            {r.action === 'CREATE'
                              ? 'Add'
                              : r.action === 'UPDATE'
                              ? 'Update'
                              : 'Invalid'}
                          </span>
                        </td>
                        <td className="px-3 py-2 font-mono font-semibold">{r.employeeId || '—'}</td>
                        <td className="px-3 py-2 font-medium text-slate-900">{r.name || '—'}</td>
                        <td className="px-3 py-2 text-slate-600">
                          {[r.department, r.designation].filter(Boolean).join(' · ') || '—'}
                        </td>
                        <td className="px-3 py-2">{r.email || '—'}</td>
                        <td className="px-3 py-2 font-mono">{r.phone || '—'}</td>
                        <td className="px-3 py-2">
                          {r.errors.length > 0 ? (
                            <span className="text-red-700">{r.errors.join('; ')}</span>
                          ) : (
                            <span className="text-emerald-700">Valid</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  {importPreview.invalidCount > 0 && (
                    <button
                      type="button"
                      onClick={() => downloadErrorReport(importPreview)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-100"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download error report ({importPreview.invalidCount})
                    </button>
                  )}
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setImportPreview(null);
                      setUploadFileName('');
                      setUploadFileBase64('');
                    }}
                    className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Clear
                  </button>
                  <button
                    type="button"
                    disabled={importPreview.validCount === 0 || commitMut.isPending}
                    onClick={() =>
                      commitMut.mutate({
                        fileBase64: uploadFileBase64,
                        fileName: uploadFileName,
                        confirmUpsert
                      })
                    }
                    className="rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
                  >
                    {commitMut.isPending
                      ? 'Importing...'
                      : `Confirm & Import (${
                          confirmUpsert ? importPreview.validCount : importPreview.createCount
                        } valid)`}
                  </button>
                </div>
              </div>
            </div>
          )}

          {importSummary && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900 space-y-1">
              <p className="font-semibold">
                Import Summary: {importSummary.addedCount} added, {importSummary.updatedCount} updated,{' '}
                {importSummary.skippedCount} skipped (out of {importSummary.totalRows} rows).
              </p>
            </div>
          )}
        </div>
      )}

      {/* Faculty Directory Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-wrap gap-3">
          <input
            type="text"
            placeholder="Search name, employee ID, email, phone, department..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            className="flex-1 min-w-[220px] max-w-md rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <select
            value={filterDepartment}
            onChange={(e) => {
              setFilterDepartment(e.target.value);
              setPage(1);
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value="">All Departments</option>
            {departmentOptions.map((dept) => (
              <option key={dept} value={dept}>
                {dept}
              </option>
            ))}
          </select>
          <select
            value={filterRole}
            onChange={(e) => {
              setFilterRole(e.target.value);
              setPage(1);
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value="">All Roles</option>
            <option value="HOD">HOD</option>
            <option value="INVIGILATOR">Invigilator</option>
            <option value="FACULTY">Faculty</option>
          </select>
        </div>

        {facultyQuery.isLoading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading faculty...</div>
        ) : facultyQuery.data?.items.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            <Users className="h-8 w-8 mx-auto mb-2 text-slate-300" />
            No faculty records found.
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Emp ID</th>
                    <th className="px-4 py-3">Name &amp; Designation</th>
                    <th className="px-4 py-3">Department / Branch</th>
                    <th className="px-4 py-3">Email &amp; WhatsApp</th>
                    <th className="px-4 py-3">Role / Status</th>
                    {isAdmin && <th className="px-4 py-3 text-right">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {facultyQuery.data?.items.map((f) => (
                    <tr
                      key={f.id}
                      className={`hover:bg-slate-50/70 ${!f.isActive ? 'opacity-60 bg-slate-50/50' : ''}`}
                    >
                      <td className="px-4 py-3 font-mono text-xs font-semibold text-slate-700">
                        {f.employeeId || '—'}
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-semibold text-slate-900">{f.name}</p>
                        {f.designation && (
                          <p className="text-xs text-slate-500">{f.designation}</p>
                        )}
                      </td>
                      <td className="px-4 py-3 text-slate-700 text-xs">
                        <p className="font-medium">{f.department || f.branch?.code || 'General'}</p>
                        {f.branch && f.department !== f.branch.code && (
                          <p className="text-slate-400">Branch: {f.branch.code}</p>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <p className="text-slate-700">{f.email}</p>
                        <p className="font-mono text-slate-500 mt-0.5">
                          {f.phone ? f.phone : <span className="text-amber-600">No WhatsApp</span>}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${
                              f.role === 'HOD'
                                ? 'bg-indigo-50 text-indigo-700'
                                : f.role === 'INVIGILATOR'
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-slate-100 text-slate-700'
                            }`}
                          >
                            {f.role}
                          </span>
                          <span
                            className={`inline-flex px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                              f.isActive
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-slate-200 text-slate-600'
                            }`}
                          >
                            {f.isActive ? 'Active' : 'Inactive'}
                          </span>
                        </div>
                      </td>
                      {isAdmin && (
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditModal(f)}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                              title="Edit faculty details"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                              Edit
                            </button>
                            <button
                              type="button"
                              disabled={toggleActiveMut.isPending}
                              onClick={() => toggleActiveMut.mutate(f)}
                              className="rounded-md border border-slate-300 px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100"
                            >
                              {f.isActive ? 'Deactivate' : 'Activate'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeletingFaculty(f)}
                              className="p-1.5 text-slate-400 hover:text-red-600 rounded"
                              title="Delete faculty"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <PaginationBar pagination={facultyQuery.data?.pagination} onPageChange={setPage} />
          </>
        )}
      </div>

      {/* Edit Faculty Modal */}
      {editingFaculty && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-xl p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-lg font-bold text-slate-900">Edit Faculty Details</h3>
              <button
                type="button"
                onClick={() => setEditingFaculty(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {editError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {editError}
              </div>
            )}

            <form onSubmit={handleEditSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Employee ID
                  </label>
                  <input
                    type="text"
                    value={editEmpId}
                    onChange={(e) => setEditEmpId(e.target.value)}
                    placeholder="FAC001"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Full Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Department
                  </label>
                  <input
                    type="text"
                    value={editDepartment}
                    onChange={(e) => setEditDepartment(e.target.value)}
                    placeholder="CSE"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Designation
                  </label>
                  <input
                    type="text"
                    value={editDesignation}
                    onChange={(e) => setEditDesignation(e.target.value)}
                    placeholder="Associate Professor"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Email *</label>
                  <input
                    type="email"
                    required
                    value={editEmail}
                    onChange={(e) => setEditEmail(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Phone (WhatsApp)
                  </label>
                  <input
                    type="tel"
                    value={editPhone}
                    onChange={(e) => setEditPhone(e.target.value)}
                    placeholder="+919876543210"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Role</label>
                  <select
                    value={editRole}
                    onChange={(e) =>
                      setEditRole(e.target.value as 'HOD' | 'INVIGILATOR' | 'FACULTY')
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="INVIGILATOR">Invigilator</option>
                    <option value="HOD">HOD</option>
                    <option value="FACULTY">Faculty</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Branch</label>
                  <select
                    value={editBranchId}
                    onChange={(e) => setEditBranchId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="">General / Unassigned</option>
                    {branchesQuery.data?.items.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.code} — {b.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <label className="inline-flex items-center gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={editIsActive}
                  onChange={(e) => setEditIsActive(e.target.checked)}
                  className="rounded border-slate-300 text-emerald-600"
                />
                Active (eligible for invigilation duty &amp; notifications)
              </label>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setEditingFaculty(null)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={updateMut.isPending}
                  className="rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  {updateMut.isPending ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Dialog */}
      <ConfirmDialog
        open={Boolean(deletingFaculty)}
        title={`Delete ${deletingFaculty?.name ?? 'Faculty'}?`}
        description="This permanently removes the faculty record. If this faculty member is assigned to a published seating plan, deletion will be blocked and you should deactivate them instead."
        confirmLabel="Delete Faculty"
        busy={deleteMut.isPending}
        onCancel={() => setDeletingFaculty(null)}
        onConfirm={() => {
          if (deletingFaculty) deleteMut.mutate(deletingFaculty.id);
        }}
      />
    </div>
  );
}
