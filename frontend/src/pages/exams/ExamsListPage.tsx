import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarDays, Plus, Search, Trash2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { deleteExam, fetchExams } from '../../lib/examApi';
import { PaginationBar } from '../../components/PaginationBar';

export function ExamsListPage() {
  const { user } = useAuth();
  const canManage = user?.role === 'ADMIN' || user?.role === 'EXAM_CELL';
  const queryClient = useQueryClient();

  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');

  const examsQuery = useQuery({
    queryKey: ['exams', page, search],
    queryFn: () => fetchExams({ page, pageSize: 15, search: search || undefined })
  });

  const delMut = useMutation({
    mutationFn: deleteExam,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['exams'] });
      void queryClient.invalidateQueries({ queryKey: ['overview-stats'] });
    }
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Examinations</h1>
          <p className="text-sm text-slate-600 mt-1">
            Create exams with mixed-year groups, allocate classrooms, generate & publish seating plans.
          </p>
        </div>

        {canManage && (
          <Link
            to="/exams/new"
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            <Plus className="h-4 w-4" />
            Create Exam
          </Link>
        )}
      </div>

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-slate-200">
          <div className="relative max-w-sm">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search exam name..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2 text-sm"
            />
          </div>
        </div>

        {examsQuery.isLoading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading exams...</div>
        ) : examsQuery.data?.items.length === 0 ? (
          <div className="p-12 text-center text-sm text-slate-500">
            <CalendarDays className="h-8 w-8 mx-auto mb-2 text-slate-300" />
            No exams created yet.
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Exam</th>
                    <th className="px-4 py-3">Date & Session</th>
                    <th className="px-4 py-3">Pattern</th>
                    <th className="px-4 py-3">Groups</th>
                    <th className="px-4 py-3">Rooms</th>
                    <th className="px-4 py-3">Latest Plan</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {examsQuery.data?.items.map((ex) => {
                    const latestPlan = ex.plans[0];
                    return (
                      <tr key={ex.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3">
                          <Link
                            to={`/exams/${ex.id}`}
                            className="font-semibold text-indigo-700 hover:underline"
                          >
                            {ex.name}
                          </Link>
                          <p className="text-xs text-slate-500">
                            {ex.type} · {ex.academicYear.name}
                          </p>
                        </td>
                        <td className="px-4 py-3 text-slate-700 whitespace-nowrap">
                          {ex.date.slice(0, 10)} · <strong>{ex.session}</strong>
                          <p className="text-xs text-slate-500">
                            {ex.startTime}–{ex.endTime}
                          </p>
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${
                              ex.subjectMode === 'SAME_SUBJECT'
                                ? 'bg-blue-50 text-blue-700'
                                : 'bg-purple-50 text-purple-700'
                            }`}
                          >
                            {ex.subjectMode === 'SAME_SUBJECT'
                              ? 'Same Subject (2/bench)'
                              : 'Mixed Subjects (3/bench)'}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-600">
                          {ex.groups.map((g) => `${g.branch.code} Y${g.yearOfStudy} (${g.subjectCode})`).join(', ')}
                        </td>
                        <td className="px-4 py-3">{ex._count.rooms}</td>
                        <td className="px-4 py-3">
                          {latestPlan ? (
                            <span
                              className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${
                                latestPlan.status === 'PUBLISHED'
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : latestPlan.status === 'APPROVED'
                                  ? 'bg-indigo-50 text-indigo-700'
                                  : 'bg-amber-50 text-amber-800'
                              }`}
                            >
                              v{latestPlan.version} · {latestPlan.status}
                            </span>
                          ) : (
                            <span className="text-xs text-slate-400">Not generated</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap space-x-2">
                          <Link
                            to={`/exams/${ex.id}`}
                            className="text-xs font-semibold text-indigo-600 hover:text-indigo-800"
                          >
                            Open
                          </Link>
                          {canManage && latestPlan?.status !== 'PUBLISHED' && (
                            <button
                              type="button"
                              onClick={() => delMut.mutate(ex.id)}
                              className="p-1 text-slate-400 hover:text-red-600"
                              title="Delete draft exam"
                            >
                              <Trash2 className="h-4 w-4 inline" />
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <PaginationBar pagination={examsQuery.data?.pagination} onPageChange={setPage} />
          </>
        )}
      </div>
    </div>
  );
}
