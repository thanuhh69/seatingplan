import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Armchair, ArrowRight, CalendarDays, Plus } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { fetchExams } from '../../lib/examApi';

export function SeatingPlansIndexPage() {
  const { user } = useAuth();
  const canManage = user?.role === 'ADMIN' || user?.role === 'EXAM_CELL';

  const examsQuery = useQuery({
    queryKey: ['exams', 'seating-plans-hub'],
    queryFn: () => fetchExams({ page: 1, pageSize: 50 })
  });

  const examsWithPlans = (examsQuery.data?.items ?? []).filter((e) => e.plans.length > 0);
  const examsWithoutPlans = (examsQuery.data?.items ?? []).filter((e) => e.plans.length === 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Seating Plans</h1>
          <p className="text-sm text-slate-600 mt-1">
            Open any generated seating plan to view the interactive bench-and-seat map, search roll numbers, or download reports.
          </p>
        </div>

        {canManage && (
          <Link
            to="/exams/new"
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            <Plus className="h-4 w-4" />
            New Exam & Plan
          </Link>
        )}
      </div>

      {examsQuery.isLoading ? (
        <div className="p-8 text-center text-sm text-slate-500">Loading seating plans...</div>
      ) : examsWithPlans.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 p-10 text-center space-y-3">
          <Armchair className="h-10 w-10 mx-auto text-slate-300" />
          <p className="text-sm font-medium text-slate-700">No seating plans generated yet.</p>
          <p className="text-xs text-slate-500">
            Create an exam, select classrooms, and click Generate Seating Plan.
          </p>
          {canManage && (
            <Link
              to="/exams/new"
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
            >
              <Plus className="h-4 w-4" />
              Create First Exam
            </Link>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {examsWithPlans.map((ex) => {
            const latest = ex.plans[0];
            return (
              <div
                key={ex.id}
                className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm flex flex-col justify-between gap-4 hover:border-indigo-300 transition-colors"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <h2 className="font-bold text-slate-900">{ex.name}</h2>
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-xs font-semibold shrink-0 ${
                        latest.status === 'PUBLISHED'
                          ? 'bg-emerald-50 text-emerald-700'
                          : latest.status === 'APPROVED'
                          ? 'bg-indigo-50 text-indigo-700'
                          : 'bg-amber-50 text-amber-800'
                      }`}
                    >
                      v{latest.version} · {latest.status}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 flex items-center gap-1.5">
                    <CalendarDays className="h-3.5 w-3.5 text-slate-400" />
                    {ex.date.slice(0, 10)} · {ex.session} ({ex.startTime}–{ex.endTime}) ·{' '}
                    {ex._count.rooms} room(s)
                  </p>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {ex.groups.map((g) => (
                      <span
                        key={g.id}
                        className="px-2 py-0.5 rounded bg-slate-100 text-[11px] font-medium text-slate-700"
                      >
                        {g.branch.code} Y{g.yearOfStudy} ({g.subjectCode})
                      </span>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between pt-3 border-t border-slate-100">
                  <Link
                    to={`/exams/${ex.id}`}
                    className="text-xs font-medium text-slate-600 hover:text-slate-900"
                  >
                    Exam & Room Setup
                  </Link>
                  <Link
                    to={`/plans/${latest.id}/layout`}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
                  >
                    <Armchair className="h-3.5 w-3.5" />
                    Open Seat Map
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {examsWithoutPlans.length > 0 && (
        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3">
          <h3 className="text-sm font-semibold text-slate-900">
            Exams Awaiting Seating Plan Generation ({examsWithoutPlans.length})
          </h3>
          <div className="divide-y divide-slate-200">
            {examsWithoutPlans.map((ex) => (
              <div key={ex.id} className="py-2.5 flex items-center justify-between text-sm">
                <div>
                  <span className="font-medium text-slate-900">{ex.name}</span>
                  <span className="ml-2 text-xs text-slate-500">
                    {ex.date.slice(0, 10)} · {ex.session}
                  </span>
                </div>
                <Link
                  to={`/exams/${ex.id}`}
                  className="text-xs font-semibold text-indigo-600 hover:text-indigo-800"
                >
                  Configure & Generate →
                </Link>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
