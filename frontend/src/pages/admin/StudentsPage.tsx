import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Upload
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  commitStudentCsv,
  createStudent,
  deleteStudent,
  fetchAcademicYears,
  fetchBranches,
  fetchSections,
  fetchStudents,
  previewStudentCsv,
  type CsvCommitResponse,
  type CsvPreviewResponse
} from '../../lib/adminApi';
import { formatApiError } from '../../lib/api';
import { PaginationBar } from '../../components/PaginationBar';
import { usePersistentState } from '../../hooks/usePersistentState';

const SAMPLE_CSV = [
  'reg_no,name,branch,section,year_of_study,dob,email',
  '24CSE201,Ananya Verma,CSE,C1,2,2006-05-14,ananya.verma@student.smartseat.edu',
  '24CSE202,Rohan Kulkarni,CSE,C2,2,2006-08-21,rohan.k@student.smartseat.edu'
].join('\n');

interface ImportDraftState {
  fileName: string | null;
  csvText: string;
  fileBase64: string | null;
  preview: CsvPreviewResponse | null;
  skipErrors: boolean;
  lastCommit: CsvCommitResponse | null;
}

interface AddStudentDraft {
  regNo: string;
  name: string;
  formBranchId: string;
  formYear: number;
  formSectionId: string;
  dob: string;
  email: string;
}

const INITIAL_IMPORT: ImportDraftState = {
  fileName: null,
  csvText: '',
  fileBase64: null,
  preview: null,
  skipErrors: false,
  lastCommit: null
};

const INITIAL_ADD: AddStudentDraft = {
  regNo: '',
  name: '',
  formBranchId: '',
  formYear: 2,
  formSectionId: '',
  dob: '',
  email: ''
};

export function StudentsPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const queryClient = useQueryClient();

  const [tab, setTab] = usePersistentState<'list' | 'import' | 'add'>('students_tab', 'list');
  const [selectedYearId, setSelectedYearId] = usePersistentState('students_year_id', '');
  const [filterBranchId, setFilterBranchId] = usePersistentState('students_filter_branch', '');
  const [filterYear, setFilterYear] = usePersistentState('students_filter_year', '');
  const [detainedOnly, setDetainedOnly] = usePersistentState('students_filter_detained', false);
  const [search, setSearch] = usePersistentState('students_search', '');
  const [page, setPage] = useState(1);

  // Persisted CSV / Excel Import state (survives navigating to Branches & back!)
  const [importDraft, setImportDraft, resetImportDraft] = usePersistentState<ImportDraftState>(
    'students_import_draft',
    INITIAL_IMPORT
  );
  const [importError, setImportError] = useState<string | null>(null);

  // Persisted single student form state
  const [addDraft, setAddDraft, resetAddDraft] = usePersistentState<AddStudentDraft>(
    'students_add_draft',
    INITIAL_ADD
  );
  const [addError, setAddError] = useState<string | null>(null);

  const yearsQuery = useQuery({
    queryKey: ['academic-years', 'all'],
    queryFn: () => fetchAcademicYears({ page: 1, pageSize: 50 })
  });

  useEffect(() => {
    if (!selectedYearId && yearsQuery.data?.items.length) {
      const active = yearsQuery.data.items.find((y) => y.isActive) ?? yearsQuery.data.items[0];
      setSelectedYearId(active.id);
    }
  }, [yearsQuery.data, selectedYearId, setSelectedYearId]);

  const branchesQuery = useQuery({
    queryKey: ['branches', selectedYearId],
    queryFn: () => fetchBranches({ academicYearId: selectedYearId, page: 1, pageSize: 200 }),
    enabled: Boolean(selectedYearId)
  });

  const sectionsQuery = useQuery({
    queryKey: ['sections', addDraft.formBranchId, addDraft.formYear],
    queryFn: () =>
      fetchSections({
        branchId: addDraft.formBranchId,
        yearOfStudy: addDraft.formYear,
        page: 1,
        pageSize: 100
      }),
    enabled: Boolean(addDraft.formBranchId)
  });

  useEffect(() => {
    if (sectionsQuery.data?.items.length) {
      if (!sectionsQuery.data.items.some((s) => s.id === addDraft.formSectionId)) {
        setAddDraft((prev) => ({ ...prev, formSectionId: sectionsQuery.data!.items[0].id }));
      }
    } else if (addDraft.formBranchId && sectionsQuery.isFetched) {
      setAddDraft((prev) => ({ ...prev, formSectionId: '' }));
    }
  }, [sectionsQuery.data, sectionsQuery.isFetched, addDraft.formBranchId, addDraft.formSectionId, setAddDraft]);

  const studentsQuery = useQuery({
    queryKey: ['students', selectedYearId, filterBranchId, filterYear, detainedOnly, search, page],
    queryFn: () =>
      fetchStudents({
        academicYearId: selectedYearId || undefined,
        branchId: filterBranchId || undefined,
        yearOfStudy: filterYear ? Number(filterYear) : undefined,
        detainedOnly: detainedOnly || undefined,
        search: search || undefined,
        page,
        pageSize: 20
      }),
    enabled: Boolean(selectedYearId)
  });

  const previewMut = useMutation({
    mutationFn: previewStudentCsv,
    onSuccess: (res) => {
      setImportDraft((prev) => ({ ...prev, preview: res, lastCommit: null }));
      setImportError(null);
    },
    onError: (err) => {
      setImportDraft((prev) => ({ ...prev, preview: null }));
      setImportError(formatApiError(err, 'Failed to parse student file'));
    }
  });

  const commitMut = useMutation({
    mutationFn: commitStudentCsv,
    onSuccess: (res) => {
      setImportDraft({
        ...INITIAL_IMPORT,
        lastCommit: res
      });
      setImportError(null);
      void queryClient.invalidateQueries({ queryKey: ['students'] });
      void queryClient.invalidateQueries({ queryKey: ['overview-stats'] });
    },
    onError: (err) => {
      setImportError(formatApiError(err, 'Student import failed'));
    }
  });

  const addStudentMut = useMutation({
    mutationFn: createStudent,
    onSuccess: () => {
      resetAddDraft();
      setAddError(null);
      setTab('list');
      void queryClient.invalidateQueries({ queryKey: ['students'] });
      void queryClient.invalidateQueries({ queryKey: ['overview-stats'] });
    },
    onError: (err) => setAddError(formatApiError(err, 'Failed to create student'))
  });

  const delStudentMut = useMutation({
    mutationFn: deleteStudent,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['students'] });
      void queryClient.invalidateQueries({ queryKey: ['overview-stats'] });
    }
  });

  function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError(null);

    const lower = file.name.toLowerCase();
    const reader = new FileReader();

    if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
      reader.onload = () => {
        const dataUrl = String(reader.result ?? '');
        const b64 = dataUrl.includes(',') ? dataUrl.split(',').pop() ?? '' : dataUrl;
        setImportDraft((prev) => ({
          ...prev,
          fileName: file.name,
          fileBase64: b64,
          csvText: '',
          preview: null,
          lastCommit: null
        }));
        if (selectedYearId) {
          previewMut.mutate({
            academicYearId: selectedYearId,
            fileBase64: b64,
            fileName: file.name
          });
        }
      };
      reader.readAsDataURL(file);
    } else {
      reader.onload = () => {
        const text = String(reader.result ?? '');
        setImportDraft((prev) => ({
          ...prev,
          fileName: file.name,
          csvText: text,
          fileBase64: null,
          preview: null,
          lastCommit: null
        }));
        if (selectedYearId && text.trim()) {
          previewMut.mutate({ academicYearId: selectedYearId, csvText: text });
        }
      };
      reader.readAsText(file);
    }
  }

  function runPreview() {
    if (!selectedYearId) return;
    if (importDraft.fileBase64 && importDraft.fileName) {
      previewMut.mutate({
        academicYearId: selectedYearId,
        fileBase64: importDraft.fileBase64,
        fileName: importDraft.fileName
      });
    } else if (importDraft.csvText.trim()) {
      previewMut.mutate({ academicYearId: selectedYearId, csvText: importDraft.csvText });
    }
  }

  function runCommit() {
    if (!selectedYearId) return;
    if (importDraft.fileBase64 && importDraft.fileName) {
      commitMut.mutate({
        academicYearId: selectedYearId,
        fileBase64: importDraft.fileBase64,
        fileName: importDraft.fileName,
        skipErrors: importDraft.skipErrors
      });
    } else if (importDraft.csvText.trim()) {
      commitMut.mutate({
        academicYearId: selectedYearId,
        csvText: importDraft.csvText,
        skipErrors: importDraft.skipErrors
      });
    }
  }

  function downloadSampleCsv() {
    const blob = new Blob([SAMPLE_CSV], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'smartseat_students_sample.csv';
    a.click();
    URL.revokeObjectURL(url);
  }

  function downloadErrorReport() {
    const errRows = (importDraft.preview?.rows ?? []).filter((r) => r.errors.length > 0);
    if (errRows.length === 0) return;
    const header = 'row_number,reg_no,name,branch,section,year_of_study,dob,errors';
    const lines = errRows.map((r) =>
      [
        r.rowNumber,
        r.regNo,
        `"${(r.name || '').replace(/"/g, '""')}"`,
        r.branchCode,
        r.sectionName,
        r.yearOfStudy,
        r.dob,
        `"${r.errors.join('; ').replace(/"/g, '""')}"`
      ].join(',')
    );
    const blob = new Blob([[header, ...lines].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'student_import_errors.csv';
    a.click();
    URL.revokeObjectURL(url);
  }

  function handleCreateStudent(e: React.FormEvent) {
    e.preventDefault();
    setAddError(null);
    addStudentMut.mutate({
      academicYearId: selectedYearId,
      regNo: addDraft.regNo,
      name: addDraft.name,
      branchId: addDraft.formBranchId,
      sectionId: addDraft.formSectionId,
      yearOfStudy: addDraft.formYear,
      dob: addDraft.dob,
      email: addDraft.email || undefined
    });
  }

  const hasUploadPayload = Boolean(importDraft.csvText.trim() || importDraft.fileBase64);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Students</h1>
          <p className="text-sm text-slate-600 mt-1">
            Manage student rosters per academic year or bulk-import via CSV / Excel (.xlsx) with row-level verification.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select
            value={selectedYearId}
            onChange={(e) => {
              setSelectedYearId(e.target.value);
              setPage(1);
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            {yearsQuery.data?.items.map((y) => (
              <option key={y.id} value={y.id}>
                {y.name} {y.isActive ? '(Active)' : ''}
              </option>
            ))}
          </select>

          {isAdmin && (
            <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5 text-xs font-medium">
              <button
                type="button"
                onClick={() => setTab('list')}
                className={`px-3 py-1.5 rounded-md ${
                  tab === 'list' ? 'bg-indigo-600 text-white' : 'text-slate-700 hover:bg-slate-50'
                }`}
              >
                Roster
              </button>
              <button
                type="button"
                onClick={() => setTab('import')}
                className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-md ${
                  tab === 'import' ? 'bg-indigo-600 text-white' : 'text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Upload className="h-3.5 w-3.5" />
                CSV / Excel Import
                {hasUploadPayload && (
                  <span className="ml-1 h-2 w-2 rounded-full bg-amber-400" title="Unsaved import draft" />
                )}
              </button>
              <button
                type="button"
                onClick={() => setTab('add')}
                className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-md ${
                  tab === 'add' ? 'bg-indigo-600 text-white' : 'text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Plus className="h-3.5 w-3.5" />
                Add Single
              </button>
            </div>
          )}
        </div>
      </div>

      {/* TAB 1: STUDENT LIST */}
      {tab === 'list' && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search register number or name..."
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2 text-sm"
              />
            </div>

            <select
              value={filterBranchId}
              onChange={(e) => {
                setFilterBranchId(e.target.value);
                setPage(1);
              }}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="">All Branches</option>
              {branchesQuery.data?.items.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.code}
                </option>
              ))}
            </select>

            <select
              value={filterYear}
              onChange={(e) => {
                setFilterYear(e.target.value);
                setPage(1);
              }}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="">All Years</option>
              {[1, 2, 3, 4].map((yr) => (
                <option key={yr} value={yr}>
                  Year {yr}
                </option>
              ))}
            </select>

            <label className="inline-flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={detainedOnly}
                onChange={(e) => {
                  setDetainedOnly(e.target.checked);
                  setPage(1);
                }}
                className="rounded border-slate-300 text-indigo-600"
              />
              Detained only
            </label>
          </div>

          {studentsQuery.isLoading ? (
            <div className="p-8 text-center text-sm text-slate-500">Loading students...</div>
          ) : studentsQuery.data?.items.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              No students match the current filter.
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-3">Reg. No</th>
                      <th className="px-4 py-3">Name</th>
                      <th className="px-4 py-3">Branch / Sec</th>
                      <th className="px-4 py-3">Year</th>
                      <th className="px-4 py-3">DOB</th>
                      <th className="px-4 py-3">Status</th>
                      {isAdmin && <th className="px-4 py-3 text-right">Action</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {studentsQuery.data?.items.map((st) => {
                      const isDetained = st.detentions.length > 0;
                      return (
                        <tr key={st.id} className="hover:bg-slate-50/70">
                          <td className="px-4 py-2.5 font-mono font-semibold text-slate-900">
                            {st.regNo}
                          </td>
                          <td className="px-4 py-2.5 text-slate-800">{st.name}</td>
                          <td className="px-4 py-2.5 text-slate-600">
                            {st.branch.code} — {st.section.name}
                          </td>
                          <td className="px-4 py-2.5">Year {st.yearOfStudy}</td>
                          <td className="px-4 py-2.5 text-slate-600">{st.dob.slice(0, 10)}</td>
                          <td className="px-4 py-2.5">
                            {isDetained ? (
                              <span className="inline-flex px-2 py-0.5 rounded-full text-xs font-medium bg-red-50 text-red-700">
                                Detained
                              </span>
                            ) : (
                              <span className="inline-flex px-2 py-0.5 rounded-full text-xs font-medium bg-emerald-50 text-emerald-700">
                                Eligible
                              </span>
                            )}
                          </td>
                          {isAdmin && (
                            <td className="px-4 py-2.5 text-right">
                              <button
                                type="button"
                                onClick={() => delStudentMut.mutate(st.id)}
                                className="p-1 text-slate-400 hover:text-red-600 rounded"
                                title="Delete student"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <PaginationBar pagination={studentsQuery.data?.pagination} onPageChange={setPage} />
            </>
          )}
        </div>
      )}

      {/* TAB 2: CSV / EXCEL IMPORT WITH PERSISTED PREVIEW AND VERIFICATION */}
      {tab === 'import' && isAdmin && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-semibold text-slate-900">Bulk CSV / Excel (.xlsx) Student Import</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Columns: <code className="bg-slate-100 px-1 rounded">reg_no, name, branch, section, year_of_study, dob (YYYY-MM-DD), email (optional)</code>. Your uploaded file and preview stay saved if you navigate to Branches &amp; Sections.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {hasUploadPayload && (
                <button
                  type="button"
                  onClick={() => {
                    resetImportDraft();
                    setImportError(null);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Clear Draft
                </button>
              )}
              <button
                type="button"
                onClick={downloadSampleCsv}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Download className="h-3.5 w-3.5" />
                Sample CSV
              </button>
            </div>
          </div>

          {importDraft.lastCommit && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 space-y-2 text-sm text-emerald-900">
              <div className="flex items-center gap-2 font-semibold">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
                Import Completed &amp; Verified in Database
              </div>
              <div className="flex flex-wrap gap-3 text-xs">
                <span>Total Rows: <strong>{importDraft.lastCommit.totalRows}</strong></span>
                <span>Inserted: <strong>{importDraft.lastCommit.insertedCount}</strong></span>
                {importDraft.lastCommit.verifiedCount !== undefined && (
                  <span>Verified in DB: <strong>{importDraft.lastCommit.verifiedCount}</strong></span>
                )}
                <span>Failed / Skipped: <strong>{importDraft.lastCommit.skippedErrorRows}</strong></span>
              </div>
              {importDraft.lastCommit.failedRows && importDraft.lastCommit.failedRows.length > 0 && (
                <ul className="list-disc pl-5 text-xs text-red-700 space-y-0.5 pt-1">
                  {importDraft.lastCommit.failedRows.slice(0, 10).map((fr) => (
                    <li key={fr.rowNumber}>
                      Row #{fr.rowNumber} ({fr.regNo || 'No RegNo'}): {fr.errors.join('; ')}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {importError && (
            <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              {importError}
            </div>
          )}

          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <input
                type="file"
                accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                onChange={handleFileUpload}
                className="block text-sm text-slate-600 file:mr-4 file:rounded-lg file:border-0 file:bg-indigo-50 file:px-3 file:py-2 file:text-xs file:font-semibold file:text-indigo-700 hover:file:bg-indigo-100"
              />
              {importDraft.fileName && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 border border-indigo-200 px-3 py-1 text-xs font-medium text-indigo-800">
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  Loaded file: {importDraft.fileName}
                </span>
              )}
            </div>

            {!importDraft.fileBase64 && (
              <textarea
                rows={5}
                placeholder="Or paste CSV rows here..."
                value={importDraft.csvText}
                onChange={(e) =>
                  setImportDraft((prev) => ({
                    ...prev,
                    csvText: e.target.value,
                    preview: null,
                    lastCommit: null
                  }))
                }
                className="w-full rounded-lg border border-slate-300 p-3 font-mono text-xs"
              />
            )}

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={!hasUploadPayload || !selectedYearId || previewMut.isPending}
                onClick={runPreview}
                className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {previewMut.isPending ? 'Validating...' : 'Re-Validate & Preview'}
              </button>
              <span className="text-xs text-slate-500">
                Tip: If a branch or section is missing, create it in Branches &amp; Sections and click &ldquo;Re-Validate &amp; Preview&rdquo; — your uploaded file stays loaded.
              </span>
            </div>
          </div>

          {importDraft.preview && (
            <div className="space-y-4 pt-4 border-t border-slate-200">
              {importDraft.preview.detectedColumns && importDraft.preview.detectedColumns.length > 0 && (
                <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
                  <p className="text-xs font-semibold text-slate-700 mb-1.5">
                    Detected Column Mapping (Uploaded File → Database Field):
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {importDraft.preview.detectedColumns.map((col, idx) => (
                      <span
                        key={idx}
                        className="inline-flex items-center gap-1 rounded bg-white border border-slate-200 px-2 py-0.5 text-[11px] font-mono text-slate-700"
                      >
                        {col.sourceHeader} → <strong className="text-indigo-700">{col.mappedField}</strong>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="px-2.5 py-1 rounded-lg bg-slate-100 font-medium">
                    Total: {importDraft.preview.totalRows}
                  </span>
                  <span className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 font-medium">
                    Valid: {importDraft.preview.validCount}
                  </span>
                  <span className="px-2.5 py-1 rounded-lg bg-red-50 text-red-700 font-medium">
                    Failed: {importDraft.preview.errorCount}
                  </span>
                  {(importDraft.preview.duplicateCount ?? 0) > 0 && (
                    <span className="px-2.5 py-1 rounded-lg bg-amber-50 text-amber-800 font-medium">
                      Duplicates: {importDraft.preview.duplicateCount}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  {importDraft.preview.errorCount > 0 && (
                    <button
                      type="button"
                      onClick={downloadErrorReport}
                      className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-100"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download Error CSV
                    </button>
                  )}
                  {importDraft.preview.errorCount > 0 && importDraft.preview.validCount > 0 && (
                    <label className="inline-flex items-center gap-2 text-xs text-slate-700">
                      <input
                        type="checkbox"
                        checked={importDraft.skipErrors}
                        onChange={(e) =>
                          setImportDraft((prev) => ({ ...prev, skipErrors: e.target.checked }))
                        }
                        className="rounded border-slate-300 text-indigo-600"
                      />
                      Skip error rows &amp; import {importDraft.preview.validCount} valid
                    </label>
                  )}
                  <button
                    type="button"
                    disabled={
                      commitMut.isPending ||
                      importDraft.preview.validCount === 0 ||
                      (importDraft.preview.errorCount > 0 && !importDraft.skipErrors)
                    }
                    onClick={runCommit}
                    className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-40"
                  >
                    {commitMut.isPending
                      ? 'Importing...'
                      : `Import ${importDraft.preview.validCount} Students`}
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded-lg max-h-96">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 sticky top-0">
                    <tr>
                      <th className="px-3 py-2">Row #</th>
                      <th className="px-3 py-2">Reg. No</th>
                      <th className="px-3 py-2">Name</th>
                      <th className="px-3 py-2">Branch / Sec / Yr</th>
                      <th className="px-3 py-2">DOB</th>
                      <th className="px-3 py-2">Validation</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {importDraft.preview.rows.map((row) => {
                      const hasErr = row.errors.length > 0;
                      return (
                        <tr key={row.rowNumber} className={hasErr ? 'bg-red-50/70' : 'bg-white'}>
                          <td className="px-3 py-2 font-mono text-slate-500">#{row.rowNumber}</td>
                          <td className="px-3 py-2 font-mono font-semibold">{row.regNo || '—'}</td>
                          <td className="px-3 py-2">{row.name || '—'}</td>
                          <td className="px-3 py-2">
                            {row.branchCode} / {row.sectionName} / Y{row.yearOfStudy || '?'}
                          </td>
                          <td className="px-3 py-2">{row.dob || '—'}</td>
                          <td className="px-3 py-2">
                            {hasErr ? (
                              <ul className="list-disc pl-4 text-red-700 space-y-0.5">
                                {row.errors.map((err, i) => (
                                  <li key={i}>{err}</li>
                                ))}
                              </ul>
                            ) : (
                              <span className="text-emerald-700 font-medium">Ready</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: ADD SINGLE STUDENT */}
      {tab === 'add' && isAdmin && (
        <form
          onSubmit={handleCreateStudent}
          className="bg-white rounded-xl border border-slate-200 shadow-sm p-6 space-y-4 max-w-2xl"
        >
          <div className="flex items-center justify-between">
            <h2 className="font-semibold text-slate-900">Add Student</h2>
            <button
              type="button"
              onClick={() => {
                resetAddDraft();
                setAddError(null);
              }}
              className="text-xs text-slate-500 hover:text-slate-700 inline-flex items-center gap-1"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset
            </button>
          </div>
          {addError && (
            <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              {addError}
            </p>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Register Number</label>
              <input
                type="text"
                required
                placeholder="24CSE101"
                value={addDraft.regNo}
                onChange={(e) => setAddDraft((p) => ({ ...p, regNo: e.target.value }))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Full Name</label>
              <input
                type="text"
                required
                value={addDraft.name}
                onChange={(e) => setAddDraft((p) => ({ ...p, name: e.target.value }))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Branch</label>
              <select
                required
                value={addDraft.formBranchId}
                onChange={(e) => setAddDraft((p) => ({ ...p, formBranchId: e.target.value }))}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="">Select branch...</option>
                {branchesQuery.data?.items.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.code} — {b.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Year of Study</label>
              <select
                value={addDraft.formYear}
                onChange={(e) => setAddDraft((p) => ({ ...p, formYear: Number(e.target.value) }))}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {[1, 2, 3, 4].map((yr) => (
                  <option key={yr} value={yr}>
                    Year {yr}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Section</label>
              <select
                required
                value={addDraft.formSectionId}
                onChange={(e) => setAddDraft((p) => ({ ...p, formSectionId: e.target.value }))}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="">Select section...</option>
                {sectionsQuery.data?.items.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Date of Birth</label>
              <input
                type="date"
                required
                value={addDraft.dob}
                onChange={(e) => setAddDraft((p) => ({ ...p, dob: e.target.value }))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Email (optional)
              </label>
              <input
                type="email"
                value={addDraft.email}
                onChange={(e) => setAddDraft((p) => ({ ...p, email: e.target.value }))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={addStudentMut.isPending}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            {addStudentMut.isPending ? 'Saving...' : 'Save Student'}
          </button>
        </form>
      )}
    </div>
  );
}
