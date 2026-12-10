import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Calendar, CheckCircle2, Plus } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  createAcademicYear,
  fetchAcademicYears,
  updateAcademicYear
} from '../../lib/adminApi';
import { ApiError } from '../../lib/api';
import { PaginationBar } from '../../components/PaginationBar';

export function AcademicYearsPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const queryClient = useQueryClient();

  const [page, setPage] = useState(1);
  const [name, setName] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [isActive, setIsActive] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['academic-years', page],
    queryFn: () => fetchAcademicYears({ page, pageSize: 15 })
  });

  const createMutation = useMutation({
    mutationFn: createAcademicYear,
    onSuccess: () => {
      setName('');
      setStartDate('');
      setEndDate('');
      setIsActive(false);
      setFormError(null);
      void queryClient.invalidateQueries({ queryKey: ['academic-years'] });
      void queryClient.invalidateQueries({ queryKey: ['overview-stats'] });
    },
    onError: (err) => {
      setFormError(err instanceof ApiError ? err.message : 'Failed to create academic year');
    }
  });

  const activateMutation = useMutation({
    mutationFn: (id: string) => updateAcademicYear(id, { isActive: true }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['academic-years'] });
    }
  });

  function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    createMutation.mutate({ name, startDate, endDate, isActive });
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Academic Years</h1>
        <p className="text-sm text-slate-600 mt-1">
          Each academic year keeps separate branches, students, and exams. Previous years are never overwritten.
        </p>
      </div>

      {isAdmin && (
        <form
          onSubmit={handleCreate}
          className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-4"
        >
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Plus className="h-4 w-4 text-indigo-600" />
            Add Academic Year
          </div>
          {formError && (
            <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              {formError}
            </p>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Year Label</label>
              <input
                type="text"
                required
                placeholder="2026-2027"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Start Date</label>
              <input
                type="date"
                required
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">End Date</label>
              <input
                type="date"
                required
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex items-end justify-between gap-3">
              <label className="inline-flex items-center gap-2 text-sm text-slate-700 pb-2">
                <input
                  type="checkbox"
                  checked={isActive}
                  onChange={(e) => setIsActive(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600"
                />
                Set Active
              </label>
              <button
                type="submit"
                disabled={createMutation.isPending}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {createMutation.isPending ? 'Saving...' : 'Create'}
              </button>
            </div>
          </div>
        </form>
      )}

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        {isLoading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading academic years...</div>
        ) : isError ? (
          <div className="p-6 text-sm text-red-700">{(error as Error).message}</div>
        ) : data && data.items.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            <Calendar className="h-8 w-8 mx-auto mb-2 text-slate-300" />
            No academic years configured yet.
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Academic Year</th>
                    <th className="px-4 py-3">Period</th>
                    <th className="px-4 py-3">Branches</th>
                    <th className="px-4 py-3">Students</th>
                    <th className="px-4 py-3">Exams</th>
                    <th className="px-4 py-3">Status</th>
                    {isAdmin && <th className="px-4 py-3 text-right">Action</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {data?.items.map((y) => (
                    <tr key={y.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 font-semibold text-slate-900">{y.name}</td>
                      <td className="px-4 py-3 text-slate-600">
                        {y.startDate.slice(0, 10)} → {y.endDate.slice(0, 10)}
                      </td>
                      <td className="px-4 py-3">{y._count?.branches ?? 0}</td>
                      <td className="px-4 py-3">{y._count?.students ?? 0}</td>
                      <td className="px-4 py-3">{y._count?.exams ?? 0}</td>
                      <td className="px-4 py-3">
                        {y.isActive ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-emerald-50 text-emerald-700">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Active
                          </span>
                        ) : (
                          <span className="inline-flex px-2.5 py-0.5 rounded-full text-xs font-medium bg-slate-100 text-slate-600">
                            Archived
                          </span>
                        )}
                      </td>
                      {isAdmin && (
                        <td className="px-4 py-3 text-right">
                          {!y.isActive && (
                            <button
                              type="button"
                              onClick={() => activateMutation.mutate(y.id)}
                              disabled={activateMutation.isPending}
                              className="text-xs font-medium text-indigo-600 hover:text-indigo-800"
                            >
                              Set Active
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <PaginationBar pagination={data?.pagination} onPageChange={setPage} />
          </>
        )}
      </div>
    </div>
  );
}
