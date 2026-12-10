import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Building2,
  Calendar,
  CalendarDays,
  FileSpreadsheet,
  GraduationCap,
  Layers,
  RotateCcw,
  Users
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiFetch, ApiError, fetchOverviewStats } from '../lib/api';

export function DashboardPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const queryClient = useQueryClient();

  const [confirmReset, setConfirmReset] = useState(false);
  const [resetMsg, setResetMsg] = useState<string | null>(null);
  const [resetErr, setResetErr] = useState<string | null>(null);

  const { data: stats, isLoading, isError, error } = useQuery({
    queryKey: ['overview-stats'],
    queryFn: fetchOverviewStats
  });

  const resetMut = useMutation({
    mutationFn: () =>
      apiFetch<{ reset: boolean; summary: { students: number; classrooms: number; faculty: number } }>(
        '/admin/demo-reset',
        { method: 'POST', body: JSON.stringify({ confirmed: true }) }
      ),
    onSuccess: (res) => {
      setConfirmReset(false);
      setResetErr(null);
      setResetMsg(
        `Demo database reset complete: ${res.summary.students} students, ${res.summary.classrooms} classrooms, ${res.summary.faculty} faculty restored.`
      );
      void queryClient.invalidateQueries();
    },
    onError: (err) => {
      setConfirmReset(false);
      setResetErr(err instanceof ApiError ? err.message : 'Demo reset failed');
    }
  });

  const statCards = stats
    ? [
        { label: 'Academic Years', value: stats.academicYears, icon: Calendar, to: '/admin/academic-years' },
        { label: 'Branches', value: stats.branches, icon: Layers, to: '/admin/branches' },
        { label: 'Sections', value: stats.sections, icon: FileSpreadsheet, to: '/admin/branches' },
        { label: 'Students', value: stats.students, icon: GraduationCap, to: '/admin/students' },
        { label: 'Classrooms', value: stats.classrooms, icon: Building2, to: '/admin/classrooms' },
        { label: 'Faculty', value: stats.faculty, icon: Users, to: '/admin/faculty' },
        { label: 'Exams', value: stats.exams, icon: CalendarDays, to: '/exams' }
      ]
    : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">System Overview</h1>
          <p className="text-sm text-slate-600 mt-1">
            Manage college setup records, create exams, generate validated seating layouts, and publish reports.
          </p>
        </div>

        {isAdmin && (
          <button
            type="button"
            onClick={() => {
              setResetMsg(null);
              setResetErr(null);
              setConfirmReset(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Demo Data
          </button>
        )}
      </div>

      {resetMsg && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {resetMsg}
        </div>
      )}
      {resetErr && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {resetErr}
        </div>
      )}

      {confirmReset && (
        <div className="rounded-xl border-2 border-amber-300 bg-amber-50 p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="text-sm text-amber-950">
            <strong>Reset database back to the clean SmartSeat demo seed?</strong>
            <p className="text-xs text-amber-800 mt-0.5">
              This clears all exams, plans, and custom edits and restores 300 students, 8 classrooms, and 10 faculty.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setConfirmReset(false)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={resetMut.isPending}
              onClick={() => resetMut.mutate()}
              className="rounded-lg bg-amber-700 px-4 py-1.5 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-50"
            >
              {resetMut.isPending ? 'Resetting...' : 'Confirm Demo Reset'}
            </button>
          </div>
        </div>
      )}

      {isLoading && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 7 }).map((_, idx) => (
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
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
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
