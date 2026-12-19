import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Layers, Plus, Trash2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  createBranch,
  createSection,
  deleteBranch,
  deleteSection,
  fetchAcademicYears,
  fetchBranches,
  fetchSections
} from '../../lib/adminApi';
import { formatApiError } from '../../lib/api';
import { usePersistentState } from '../../hooks/usePersistentState';
import { ConfirmDialog } from '../../components/ConfirmDialog';

export function BranchesSectionsPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const queryClient = useQueryClient();

  const [selectedYearId, setSelectedYearId] = usePersistentState('branches_year_id', '');
  const [selectedBranchId, setSelectedBranchId] = usePersistentState('branches_branch_id', '');

  // New branch form
  const [branchCode, setBranchCode] = usePersistentState('branches_new_code', '');
  const [branchName, setBranchName] = usePersistentState('branches_new_name', '');
  const [branchError, setBranchError] = useState<string | null>(null);

  // New section form
  const [sectionYear, setSectionYear] = usePersistentState('branches_new_sec_year', 2);
  const [sectionName, setSectionName] = usePersistentState('branches_new_sec_name', '');
  const [sectionError, setSectionError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<
    | { kind: 'branch'; id: string; label: string; confirmText: string; details: string }
    | { kind: 'section'; id: string; label: string; confirmText: string; details: string }
    | null
  >(null);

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

  useEffect(() => {
    if (branchesQuery.data?.items.length) {
      const stillExists = branchesQuery.data.items.some((b) => b.id === selectedBranchId);
      if (!stillExists) {
        setSelectedBranchId(branchesQuery.data.items[0].id);
      }
    } else {
      setSelectedBranchId('');
    }
  }, [branchesQuery.data, selectedBranchId]);

  const sectionsQuery = useQuery({
    queryKey: ['sections', selectedBranchId],
    queryFn: () => fetchSections({ branchId: selectedBranchId, page: 1, pageSize: 100 }),
    enabled: Boolean(selectedBranchId)
  });

  const addBranchMut = useMutation({
    mutationFn: createBranch,
    onSuccess: () => {
      setBranchCode('');
      setBranchName('');
      setBranchError(null);
      void queryClient.invalidateQueries({ queryKey: ['branches'] });
      void queryClient.invalidateQueries({ queryKey: ['overview-stats'] });
    },
    onError: (err) => setBranchError(formatApiError(err, 'Failed to create branch'))
  });

  const delBranchMut = useMutation({
    mutationFn: deleteBranch,
    onSuccess: () => {
      setPendingDelete(null);
      setBranchError(null);
      void queryClient.invalidateQueries({ queryKey: ['branches'] });
      void queryClient.invalidateQueries({ queryKey: ['sections'] });
      void queryClient.invalidateQueries({ queryKey: ['students'] });
      void queryClient.invalidateQueries({ queryKey: ['overview-stats'] });
    },
    onError: (err) => {
      setPendingDelete(null);
      setBranchError(formatApiError(err, 'Cannot delete branch'));
    }
  });

  const addSectionMut = useMutation({
    mutationFn: createSection,
    onSuccess: () => {
      setSectionName('');
      setSectionError(null);
      void queryClient.invalidateQueries({ queryKey: ['sections'] });
      void queryClient.invalidateQueries({ queryKey: ['branches'] });
      void queryClient.invalidateQueries({ queryKey: ['overview-stats'] });
    },
    onError: (err) => setSectionError(formatApiError(err, 'Failed to create section'))
  });

  const delSectionMut = useMutation({
    mutationFn: deleteSection,
    onSuccess: () => {
      setPendingDelete(null);
      setSectionError(null);
      void queryClient.invalidateQueries({ queryKey: ['sections'] });
      void queryClient.invalidateQueries({ queryKey: ['branches'] });
      void queryClient.invalidateQueries({ queryKey: ['students'] });
      void queryClient.invalidateQueries({ queryKey: ['overview-stats'] });
    },
    onError: (err) => {
      setPendingDelete(null);
      setSectionError(formatApiError(err, 'Cannot delete section'));
    }
  });

  function handleAddBranch(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedYearId) return;
    setBranchError(null);
    addBranchMut.mutate({ academicYearId: selectedYearId, code: branchCode, name: branchName });
  }

  function handleAddSection(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedBranchId) return;
    setSectionError(null);
    addSectionMut.mutate({
      branchId: selectedBranchId,
      yearOfStudy: sectionYear,
      name: sectionName
    });
  }

  const activeBranch = branchesQuery.data?.items.find((b) => b.id === selectedBranchId);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Branches & Sections</h1>
          <p className="text-sm text-slate-600 mt-1">
            Configure academic branches (e.g. CSE, ECE) and year-wise sections (e.g. C1, C2, C3).
          </p>
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">Academic Year</label>
          <select
            value={selectedYearId}
            onChange={(e) => setSelectedYearId(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm min-w-[180px]"
          >
            {yearsQuery.data?.items.map((y) => (
              <option key={y.id} value={y.id}>
                {y.name} {y.isActive ? '(Active)' : ''}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Branches Panel */}
        <section className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden flex flex-col">
          <div className="p-4 border-b border-slate-200">
            <h2 className="font-semibold text-slate-900 flex items-center gap-2">
              <Layers className="h-4 w-4 text-indigo-600" />
              Branches
            </h2>
          </div>

          {isAdmin && (
            <form onSubmit={handleAddBranch} className="p-4 bg-slate-50 border-b border-slate-200 space-y-3">
              {branchError && (
                <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded px-2.5 py-1.5">
                  {branchError}
                </p>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="text"
                  required
                  placeholder="Code (e.g. CSE)"
                  value={branchCode}
                  onChange={(e) => setBranchCode(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                />
                <input
                  type="text"
                  required
                  placeholder="Branch full name"
                  value={branchName}
                  onChange={(e) => setBranchName(e.target.value)}
                  className="sm:col-span-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={addBranchMut.isPending || !selectedYearId}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Branch
              </button>
            </form>
          )}

          <div className="divide-y divide-slate-200 flex-1">
            {branchesQuery.isLoading ? (
              <div className="p-6 text-center text-sm text-slate-500">Loading branches...</div>
            ) : branchesQuery.data?.items.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                No branches for this academic year.
              </div>
            ) : (
              branchesQuery.data?.items.map((b) => {
                const selected = b.id === selectedBranchId;
                return (
                  <div
                    key={b.id}
                    onClick={() => setSelectedBranchId(b.id)}
                    className={`px-4 py-3 flex items-center justify-between cursor-pointer transition-colors ${
                      selected ? 'bg-indigo-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-slate-900">{b.code}</span>
                        <span className="text-xs text-slate-500">{b.name}</span>
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {b._count?.sections ?? 0} sections · {b._count?.students ?? 0} students
                      </p>
                    </div>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setPendingDelete({
                            kind: 'branch',
                            id: b.id,
                            label: `${b.code} (${b.name})`,
                            confirmText: b.code,
                            details: `This will permanently delete branch ${b.code} along with its ${b._count?.sections ?? 0} section(s) and ${b._count?.students ?? 0} student(s).`
                          });
                        }}
                        title="Delete branch"
                        className="p-1.5 text-slate-400 hover:text-red-600 rounded"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* Sections Panel */}
        <section className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden flex flex-col">
          <div className="p-4 border-b border-slate-200">
            <h2 className="font-semibold text-slate-900">
              Sections {activeBranch ? `— ${activeBranch.code}` : ''}
            </h2>
          </div>

          {isAdmin && activeBranch && (
            <form onSubmit={handleAddSection} className="p-4 bg-slate-50 border-b border-slate-200 space-y-3">
              {sectionError && (
                <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded px-2.5 py-1.5">
                  {sectionError}
                </p>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <select
                  value={sectionYear}
                  onChange={(e) => setSectionYear(Number(e.target.value))}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  {[1, 2, 3, 4].map((yr) => (
                    <option key={yr} value={yr}>
                      Year {yr}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  required
                  placeholder="Section (e.g. C3)"
                  value={sectionName}
                  onChange={(e) => setSectionName(e.target.value)}
                  className="sm:col-span-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={addSectionMut.isPending}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Section
              </button>
            </form>
          )}

          <div className="divide-y divide-slate-200 flex-1">
            {!activeBranch ? (
              <div className="p-8 text-center text-sm text-slate-500">
                Select a branch on the left to manage its sections.
              </div>
            ) : sectionsQuery.isLoading ? (
              <div className="p-6 text-center text-sm text-slate-500">Loading sections...</div>
            ) : sectionsQuery.data?.items.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                No sections created yet for {activeBranch.code}.
              </div>
            ) : (
              sectionsQuery.data?.items.map((s) => (
                <div key={s.id} className="px-4 py-3 flex items-center justify-between">
                  <div>
                    <span className="inline-flex px-2 py-0.5 rounded bg-slate-100 text-xs font-semibold text-slate-700 mr-2">
                      Year {s.yearOfStudy}
                    </span>
                    <span className="font-semibold text-slate-900">{s.name}</span>
                    <span className="ml-3 text-xs text-slate-500">
                      {s._count?.students ?? 0} students
                    </span>
                  </div>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() =>
                        setPendingDelete({
                          kind: 'section',
                          id: s.id,
                          label: `${activeBranch.code} Year ${s.yearOfStudy} — Section ${s.name}`,
                          confirmText: s.name,
                          details: `This will permanently delete section ${s.name} and its ${s._count?.students ?? 0} student(s).`
                        })
                      }
                      title="Delete section"
                      className="p-1.5 text-slate-400 hover:text-red-600 rounded"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </section>
      </div>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title={
          pendingDelete?.kind === 'branch'
            ? `Delete Branch ${pendingDelete.label}?`
            : `Delete Section ${pendingDelete?.label ?? ''}?`
        }
        description={pendingDelete?.details ?? ''}
        requiredText={pendingDelete?.confirmText}
        requiredLabel={pendingDelete?.kind === 'branch' ? 'branch code' : 'section name'}
        confirmLabel={pendingDelete?.kind === 'branch' ? 'Yes, Delete Branch' : 'Yes, Delete Section'}
        busy={delBranchMut.isPending || delSectionMut.isPending}
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          if (!pendingDelete) return;
          if (pendingDelete.kind === 'branch') {
            delBranchMut.mutate(pendingDelete.id);
          } else {
            delSectionMut.mutate(pendingDelete.id);
          }
        }}
      />
    </div>
  );
}
