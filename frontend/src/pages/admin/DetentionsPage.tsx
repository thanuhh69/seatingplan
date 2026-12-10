import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Plus, Search, ShieldAlert } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  createDetention,
  fetchAcademicYears,
  fetchDetentions,
  releaseDetention
} from '../../lib/adminApi';
import { ApiError } from '../../lib/api';
import { PaginationBar } from '../../components/PaginationBar';

export function DetentionsPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const queryClient = useQueryClient();

  const [selectedYearId, setSelectedYearId] = useState('');
  const [status, setStatus] = useState<'active' | 'inactive' | 'all'>('active');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [regNo, setRegNo] = useState('');
  const [fromDate, setFromDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [reason, setReason] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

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

  const detentionsQuery = useQuery({
    queryKey: ['detentions', selectedYearId, status, search, page],
    queryFn: () =>
      fetchDetentions({
        academicYearId: selectedYearId || undefined,
        status,
        search: search || undefined,
        page,
        pageSize: 20
      }),
    enabled: Boolean(selectedYearId)
  });

  const addMut = useMutation({
    mutationFn: createDetention,
    onSuccess: () => {
      setRegNo('');
      setReason('');
      setFormError(null);
      void queryClient.invalidateQueries({ queryKey: ['detentions'] });
      void queryClient.invalidateQueries({ queryKey: ['students'] });
    },
    onError: (err) => setFormError(err instanceof ApiError ? err.message : 'Failed to add detention')
  });

  const releaseMut = useMutation({
    mutationFn: (id: string) => releaseDetention(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['detentions'] });
      void queryClient.invalidateQueries({ queryKey: ['students'] });
    }
  });

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedYearId) return;
    setFormError(null);
    addMut.mutate({ academicYearId: selectedYearId, regNo: regNo.trim(), fromDate, reason });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Detained List</h1>
          <p className="text-sm text-slate-600 mt-1">
            Detained students are excluded from seating generation while preserving full detention history.
          </p>
        </div>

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
      </div>

      {isAdmin && (
        <form
          onSubmit={handleSubmit}
          className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-4"
        >
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Plus className="h-4 w-4 text-red-600" />
            Add Student to Detained List
          </div>
          {formError && (
            <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              {formError}
            </p>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Register Number
              </label>
              <input
                type="text"
                required
                placeholder="24CSE005"
                value={regNo}
                onChange={(e) => setRegNo(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">From Date</label>
              <input
                type="date"
                required
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="sm:col-span-2 flex gap-2 items-end">
              <div className="flex-1">
                <label className="block text-xs font-medium text-slate-700 mb-1">Reason</label>
                <input
                  type="text"
                  required
                  placeholder="Attendance shortage below 75%"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={addMut.isPending}
                className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                {addMut.isPending ? 'Saving...' : 'Detain'}
              </button>
            </div>
          </div>
        </form>
      )}

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search register number, student name, or reason..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2 text-sm"
            />
          </div>
          <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5 text-xs font-medium">
            {(['active', 'inactive', 'all'] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => {
                  setStatus(s);
                  setPage(1);
                }}
                className={`px-3 py-1.5 rounded-md capitalize ${
                  status === s ? 'bg-indigo-600 text-white' : 'text-slate-700 hover:bg-slate-50'
                }`}
              >
                {s === 'inactive' ? 'Released History' : s}
              </button>
            ))}
          </div>
        </div>

        {detentionsQuery.isLoading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading detention records...</div>
        ) : detentionsQuery.data?.items.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            <ShieldAlert className="h-8 w-8 mx-auto mb-2 text-slate-300" />
            No detention records found for this filter.
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Reg. No</th>
                    <th className="px-4 py-3">Student</th>
                    <th className="px-4 py-3">Branch / Year</th>
                    <th className="px-4 py-3">From / To</th>
                    <th className="px-4 py-3">Reason</th>
                    <th className="px-4 py-3">Status</th>
                    {isAdmin && <th className="px-4 py-3 text-right">Action</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {detentionsQuery.data?.items.map((d) => (
                    <tr key={d.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 font-mono font-semibold text-slate-900">
                        {d.student.regNo}
                      </td>
                      <td className="px-4 py-3 text-slate-800">{d.student.name}</td>
                      <td className="px-4 py-3 text-slate-600">
                        {d.student.branch.code}-{d.student.section.name} (Y{d.student.yearOfStudy})
                      </td>
                      <td className="px-4 py-3 text-slate-600 whitespace-nowrap">
                        {d.fromDate.slice(0, 10)}
                        {d.toDate ? ` → ${d.toDate.slice(0, 10)}` : ''}
                      </td>
                      <td className="px-4 py-3 text-slate-700">{d.reason}</td>
                      <td className="px-4 py-3">
                        {d.active ? (
                          <span className="inline-flex px-2.5 py-0.5 rounded-full text-xs font-medium bg-red-50 text-red-700">
                            Active
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-slate-100 text-slate-600">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Released
                          </span>
                        )}
                      </td>
                      {isAdmin && (
                        <td className="px-4 py-3 text-right">
                          {d.active && (
                            <button
                              type="button"
                              disabled={releaseMut.isPending}
                              onClick={() => releaseMut.mutate(d.id)}
                              className="text-xs font-medium text-indigo-600 hover:text-indigo-800"
                            >
                              Release
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <PaginationBar pagination={detentionsQuery.data?.pagination} onPageChange={setPage} />
          </>
        )}
      </div>
    </div>
  );
}
