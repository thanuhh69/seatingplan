import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Plus,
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
  type CsvPreviewResponse
} from '../../lib/adminApi';
import { ApiError } from '../../lib/api';
import { PaginationBar } from '../../components/PaginationBar';

const SAMPLE_CSV = [
  'reg_no,name,branch,section,year_of_study,dob,email',
  '24CSE201,Ananya Verma,CSE,C1,2,2006-05-14,ananya.verma@student.smartseat.edu',
  '24CSE202,Rohan Kulkarni,CSE,C2,2,2006-08-21,rohan.k@student.smartseat.edu'
].join('\n');

export function StudentsPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const queryClient = useQueryClient();

  const [tab, setTab] = useState<'list' | 'import' | 'add'>('list');
  const [selectedYearId, setSelectedYearId] = useState('');
  const [filterBranchId, setFilterBranchId] = useState('');
  const [filterYear, setFilterYear] = useState<string>('');
  const [detainedOnly, setDetainedOnly] = useState(false);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  // CSV Import state
  const [csvText, setCsvText] = useState('');
  const [preview, setPreview] = useState<CsvPreviewResponse | null>(null);
  const [skipErrors, setSkipErrors] = useState(false);
  const [importMessage, setImportMessage] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  // Single student form state
  const [regNo, setRegNo] = useState('');
  const [name, setName] = useState('');
  const [formBranchId, setFormBranchId] = useState('');
  const [formYear, setFormYear] = useState(2);
  const [formSectionId, setFormSectionId] = useState('');
  const [dob, setDob] = useState('');
  const [email, setEmail] = useState('');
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
  }, [yearsQuery.data, selectedYearId]);

  const branchesQuery = useQuery({
    queryKey: ['branches', selectedYearId],
    queryFn: () => fetchBranches({ academicYearId: selectedYearId, page: 1, pageSize: 100 }),
    enabled: Boolean(selectedYearId)
  });

  const sectionsQuery = useQuery({
    queryKey: ['sections', formBranchId, formYear],
    queryFn: () =>
      fetchSections({ branchId: formBranchId, yearOfStudy: formYear, page: 1, pageSize: 50 }),
    enabled: Boolean(formBranchId)
  });

  useEffect(() => {
    if (sectionsQuery.data?.items.length) {
      if (!sectionsQuery.data.items.some((s) => s.id === formSectionId)) {
        setFormSectionId(sectionsQuery.data.items[0].id);
      }
    } else {
      setFormSectionId('');
    }
  }, [sectionsQuery.data, formSectionId]);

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
      setPreview(res);
      setImportError(null);
      setImportMessage(null);
    },
    onError: (err) => {
      setPreview(null);
      setImportError(err instanceof ApiError ? err.message : 'Failed to parse CSV');
    }
  });

  const commitMut = useMutation({
    mutationFn: commitStudentCsv,
    onSuccess: (res) => {
      setImportMessage(
        `Imported ${res.insertedCount} student(s) successfully${
          res.skippedErrorRows > 0 ? ` (${res.skippedErrorRows} error row(s) skipped)` : ''
        }.`
      );
      setImportError(null);
      setPreview(null);
      setCsvText('');
      void queryClient.invalidateQueries({ queryKey: ['students'] });
      void queryClient.invalidateQueries({ queryKey: ['overview-stats'] });
    },
    onError: (err) => {
      setImportError(err instanceof ApiError ? err.message : 'CSV import failed');
    }
  });

  const addStudentMut = useMutation({
    mutationFn: createStudent,
    onSuccess: () => {
      setRegNo('');
      setName('');
      setDob('');
      setEmail('');
      setAddError(null);
      setTab('list');
      void queryClient.invalidateQueries({ queryKey: ['students'] });
      void queryClient.invalidateQueries({ queryKey: ['overview-stats'] });
    },
    onError: (err) => setAddError(err instanceof ApiError ? err.message : 'Failed to create student')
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
    const reader = new FileReader();
    reader.onload = () => {
      setCsvText(String(reader.result ?? ''));
      setPreview(null);
      setImportMessage(null);
      setImportError(null);
    };
    reader.readAsText(file);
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

  function handleCreateStudent(e: React.FormEvent) {
    e.preventDefault();
    setAddError(null);
    addStudentMut.mutate({
      academicYearId: selectedYearId,
      regNo,
      name,
      branchId: formBranchId,
      sectionId: formSectionId,
      yearOfStudy: formYear,
      dob,
      email: email || undefined
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Students</h1>
          <p className="text-sm text-slate-600 mt-1">
            Manage student rosters per academic year or bulk-import via CSV with row-level validation.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select
            value={selectedYearId}
            onChange={(e) => {
              setSelectedYearId(e.target.value);
              setPage(1);
              setPreview(null);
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
                CSV Import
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

      {/* TAB 2: CSV IMPORT WITH PREVIEW AND ROW ERRORS */}
      {tab === 'import' && isAdmin && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-semibold text-slate-900">Bulk CSV Student Import</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Columns: <code className="bg-slate-100 px-1 rounded">reg_no, name, branch, section, year_of_study, dob (YYYY-MM-DD), email (optional)</code>
              </p>
            </div>
            <button
              type="button"
              onClick={downloadSampleCsv}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" />
              Sample CSV
            </button>
          </div>

          {importMessage && (
            <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              {importMessage}
            </div>
          )}

          {importError && (
            <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              {importError}
            </div>
          )}

          <div className="space-y-3">
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={handleFileUpload}
              className="block text-sm text-slate-600 file:mr-4 file:rounded-lg file:border-0 file:bg-indigo-50 file:px-3 file:py-2 file:text-xs file:font-semibold file:text-indigo-700 hover:file:bg-indigo-100"
            />
            <textarea
              rows={6}
              placeholder="Or paste CSV rows here..."
              value={csvText}
              onChange={(e) => {
                setCsvText(e.target.value);
                setPreview(null);
              }}
              className="w-full rounded-lg border border-slate-300 p-3 font-mono text-xs"
            />
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={!csvText.trim() || !selectedYearId || previewMut.isPending}
                onClick={() => previewMut.mutate({ academicYearId: selectedYearId, csvText })}
                className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {previewMut.isPending ? 'Validating...' : 'Preview & Validate'}
              </button>
            </div>
          </div>

          {preview && (
            <div className="space-y-4 pt-4 border-t border-slate-200">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 text-sm">
                  <span className="px-2.5 py-1 rounded-lg bg-slate-100 font-medium">
                    Total: {preview.totalRows}
                  </span>
                  <span className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 font-medium">
                    Valid: {preview.validCount}
                  </span>
                  <span className="px-2.5 py-1 rounded-lg bg-red-50 text-red-700 font-medium">
                    Errors: {preview.errorCount}
                  </span>
                </div>

                <div className="flex items-center gap-3">
                  {preview.errorCount > 0 && preview.validCount > 0 && (
                    <label className="inline-flex items-center gap-2 text-xs text-slate-700">
                      <input
                        type="checkbox"
                        checked={skipErrors}
                        onChange={(e) => setSkipErrors(e.target.checked)}
                        className="rounded border-slate-300 text-indigo-600"
                      />
                      Skip error rows & import {preview.validCount} valid
                    </label>
                  )}
                  <button
                    type="button"
                    disabled={
                      commitMut.isPending ||
                      preview.validCount === 0 ||
                      (preview.errorCount > 0 && !skipErrors)
                    }
                    onClick={() =>
                      commitMut.mutate({ academicYearId: selectedYearId, csvText, skipErrors })
                    }
                    className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-40"
                  >
                    {commitMut.isPending ? 'Importing...' : `Import ${preview.validCount} Students`}
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded-lg max-h-96">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 sticky top-0">
                    <tr>
                      <th className="px-3 py-2">CSV Row</th>
                      <th className="px-3 py-2">Reg. No</th>
                      <th className="px-3 py-2">Name</th>
                      <th className="px-3 py-2">Branch / Sec / Yr</th>
                      <th className="px-3 py-2">DOB</th>
                      <th className="px-3 py-2">Validation</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {preview.rows.map((row) => {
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
          <h2 className="font-semibold text-slate-900">Add Student</h2>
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
                value={regNo}
                onChange={(e) => setRegNo(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Full Name</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Branch</label>
              <select
                required
                value={formBranchId}
                onChange={(e) => setFormBranchId(e.target.value)}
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
                value={formYear}
                onChange={(e) => setFormYear(Number(e.target.value))}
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
                value={formSectionId}
                onChange={(e) => setFormSectionId(e.target.value)}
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
                value={dob}
                onChange={(e) => setDob(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Email (optional)
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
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
