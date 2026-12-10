import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Building2,
  Calendar,
  FileSpreadsheet,
  GraduationCap,
  Layers,
  Users
} from 'lucide-react';
import { fetchOverviewStats } from '../lib/api';

export function DashboardPage() {
  const { data: stats, isLoading, isError, error } = useQuery({
    queryKey: ['overview-stats'],
    queryFn: fetchOverviewStats
  });

  const statCards = stats
    ? [
        { label: 'Academic Years', value: stats.academicYears, icon: Calendar, to: '/admin/academic-years' },
        { label: 'Branches', value: stats.branches, icon: Layers, to: '/admin/branches' },
        { label: 'Sections', value: stats.sections, icon: FileSpreadsheet, to: '/admin/branches' },
        { label: 'Students', value: stats.students, icon: GraduationCap, to: '/admin/students' },
        { label: 'Classrooms', value: stats.classrooms, icon: Building2, to: '/admin/classrooms' },
        { label: 'Faculty', value: stats.faculty, icon: Users, to: '/admin/faculty' }
      ]
    : [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">System Overview</h1>
        <p className="text-sm text-slate-600 mt-1">
          Manage college setup records from the sidebar or jump straight into any section below.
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
              <Link
                key={card.label}
                to={card.to}
                className="rounded-xl bg-white border border-slate-200 p-5 flex items-center justify-between shadow-sm hover:border-indigo-300 transition-colors"
              >
                <div>
                  <p className="text-sm text-slate-500">{card.label}</p>
                  <p className="text-2xl font-bold text-slate-900 mt-1">{card.value}</p>
                </div>
                <div className="h-10 w-10 rounded-lg bg-slate-100 text-slate-600 flex items-center justify-center">
                  <Icon className="h-5 w-5" />
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
