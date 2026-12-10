import { useQuery } from '@tanstack/react-query';
import {
  Building2,
  Calendar,
  FileSpreadsheet,
  GraduationCap,
  Layers,
  LogOut,
  Users
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { fetchOverviewStats } from '../lib/api';

const ROLE_LABELS: Record<string, string> = {
  ADMIN: 'Administrator',
  EXAM_CELL: 'Examination Cell',
  FACULTY: 'Faculty'
};

export function DashboardPage() {
  const { user, logout } = useAuth();

  const { data: stats, isLoading, isError, error } = useQuery({
    queryKey: ['overview-stats'],
    queryFn: fetchOverviewStats
  });

  const statCards = stats
    ? [
        { label: 'Academic Years', value: stats.academicYears, icon: Calendar },
        { label: 'Branches', value: stats.branches, icon: Layers },
        { label: 'Sections', value: stats.sections, icon: FileSpreadsheet },
        { label: 'Students', value: stats.students, icon: GraduationCap },
        { label: 'Classrooms', value: stats.classrooms, icon: Building2 },
        { label: 'Faculty', value: stats.faculty, icon: Users }
      ]
    : [];

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="bg-white border-b border-slate-200">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-lg bg-indigo-600 text-white flex items-center justify-center">
              <GraduationCap className="h-5 w-5" />
            </div>
            <div>
              <span className="font-bold text-slate-900">SmartSeat</span>
              <span className="ml-2 text-xs font-medium px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700">
                {user ? ROLE_LABELS[user.role] : ''}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-4">
            <div className="text-right hidden sm:block">
              <p className="text-sm font-medium text-slate-900">{user?.name}</p>
              <p className="text-xs text-slate-500">{user?.email}</p>
            </div>
            <button
              onClick={logout}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100"
            >
              <LogOut className="h-4 w-4" />
              Sign out
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-8">
        <div className="mb-6">
          <h1 className="text-2xl font-bold text-slate-900">System Overview</h1>
          <p className="text-sm text-slate-600 mt-1">
            Phase 1 foundation is active. Role-based access and seeded PostgreSQL data are live.
          </p>
        </div>

        {isLoading && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div
                key={idx}
                className="h-24 rounded-xl bg-white border border-slate-200 p-5 animate-pulse"
              >
                <div className="h-4 w-24 bg-slate-200 rounded mb-3" />
                <div className="h-7 w-16 bg-slate-200 rounded" />
              </div>
            ))}
          </div>
        )}

        {isError && (
          <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            Failed to load overview stats: {(error as Error).message}
          </div>
        )}

        {!isLoading && !isError && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {statCards.map((card) => {
              const Icon = card.icon;
              return (
                <div
                  key={card.label}
                  className="rounded-xl bg-white border border-slate-200 p-5 flex items-center justify-between shadow-sm"
                >
                  <div>
                    <p className="text-sm text-slate-500">{card.label}</p>
                    <p className="text-2xl font-bold text-slate-900 mt-1">{card.value}</p>
                  </div>
                  <div className="h-10 w-10 rounded-lg bg-slate-100 text-slate-600 flex items-center justify-center">
                    <Icon className="h-5 w-5" />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
