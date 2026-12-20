import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Archive,
  Ban,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  RefreshCw,
  Search,
  Unlock,
  UserMinus,
  UserPlus
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  approvePlan,
  fetchPlanNotificationSummary,
  fetchPlanOverview,
  fetchRoomLayout,
  manualAssignSeat,
  manualBlockBench,
  manualRemoveSeat,
  manualReplaceSeat,
  manualUnblockBench,
  publishPlan,
  resendPlanNotifications,
  retryNotificationLog,
  searchRollInPlan,
  type BenchCell
} from '../../lib/layoutApi';
import { generateSeatingPlan } from '../../lib/examApi';
import { ApiError, downloadApiFile } from '../../lib/api';

export function PlanLayoutPage() {
  const { planId } = useParams<{ planId: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const canEditRole = user?.role === 'ADMIN' || user?.role === 'EXAM_CELL';
  const queryClient = useQueryClient();

  const [activeRoomId, setActiveRoomId] = useState<string>('');
  const [selectedBenchCoord, setSelectedBenchCoord] = useState<{
    columnNo: number;
    benchNo: number;
  } | null>(null);
  const [highlightCoord, setHighlightCoord] = useState<{
    roomId: string;
    columnNo: number;
    benchNo: number;
  } | null>(null);

  const [searchInput, setSearchInput] = useState('');
  const [searchError, setSearchError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<'APPROVE' | 'PUBLISH' | null>(null);
  const [assignRegNo, setAssignRegNo] = useState('');
  const [replaceMap, setReplaceMap] = useState<Record<string, string>>({});
  const [blockReason, setBlockReason] = useState('Maintenance / Broken bench');

  const overviewQuery = useQuery({
    queryKey: ['plan-overview', planId],
    queryFn: () => fetchPlanOverview(planId!),
    enabled: Boolean(planId)
  });

  useEffect(() => {
    if (!activeRoomId && overviewQuery.data?.rooms.length) {
      setActiveRoomId(overviewQuery.data.rooms[0].roomId);
    }
  }, [overviewQuery.data, activeRoomId]);

  const layoutQuery = useQuery({
    queryKey: ['room-layout', planId, activeRoomId],
    queryFn: () => fetchRoomLayout(planId!, activeRoomId),
    enabled: Boolean(planId && activeRoomId)
  });

  const isPublishedPlan = overviewQuery.data?.plan.status === 'PUBLISHED';
  const notifSummaryQuery = useQuery({
    queryKey: ['plan-notification-summary', planId],
    queryFn: () => fetchPlanNotificationSummary(planId!),
    enabled: Boolean(planId && isPublishedPlan && canEditRole),
    refetchInterval: (q) => {
      const data = q.state.data;
      if (!data) return 2000;
      const hasPending = data.email.pending > 0 || data.whatsapp.pending > 0;
      return hasPending ? 2000 : false;
    }
  });

  const resendNotifMut = useMutation({
    mutationFn: (notificationId: string) => retryNotificationLog(notificationId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['plan-notification-summary', planId] });
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
    onError: (err) => setActionError(err instanceof ApiError ? err.message : 'Resend failed')
  });

  const resendAllPlanNotifMut = useMutation({
    mutationFn: () => resendPlanNotifications(planId!),
    onSuccess: () => {
      setStatusNotice('Invigilator notifications (Email & WhatsApp) dispatched.');
      void queryClient.invalidateQueries({ queryKey: ['plan-notification-summary', planId] });
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
    onError: (err) => setActionError(err instanceof ApiError ? err.message : 'Dispatch failed')
  });

  const regenSeedMut = useMutation({
    mutationFn: () => {
      const ov = overviewQuery.data;
      if (!ov) throw new Error('Plan not loaded');
      const cfg = ov.plan.patternConfig;
      return generateSeatingPlan(ov.exam.id, {
        patternId: cfg?.patternId ?? 'RANDOMIZED_CONSTRAINED',
        seed: `seed-${Math.floor(100000 + Math.random() * 900000)}`,
        alternateColumnBlocks: cfg?.alternateColumnBlocks ?? false,
        regNoGapEnabled: cfg?.regNoGapEnabled ?? false,
        regNoGapThreshold: cfg?.regNoGapThreshold ?? 10,
        regNoMinSeatDistance: cfg?.regNoMinSeatDistance ?? 3
      });
    },
    onSuccess: (res) => {
      setStatusNotice(`Regenerated Version ${res.plan.version} with new seed.`);
      navigate(`/plans/${res.plan.id}/layout`);
    },
    onError: (err) => setActionError(err instanceof ApiError ? err.message : 'Regeneration failed')
  });

  const invalidateAll = () => {
    setActionError(null);
    void queryClient.invalidateQueries({ queryKey: ['plan-overview', planId] });
    void queryClient.invalidateQueries({ queryKey: ['room-layout', planId, activeRoomId] });
    void queryClient.invalidateQueries({ queryKey: ['plan-notification-summary', planId] });
  };

  const assignMut = useMutation({
    mutationFn: (body: { roomId: string; columnNo: number; benchNo: number; regNo: string }) =>
      manualAssignSeat(planId!, body),
    onSuccess: () => {
      setAssignRegNo('');
      invalidateAll();
    },
    onError: (err) => setActionError(err instanceof ApiError ? err.message : 'Assign failed')
  });

  const removeMut = useMutation({
    mutationFn: (allocationId: string) => manualRemoveSeat(planId!, allocationId),
    onSuccess: invalidateAll,
    onError: (err) => setActionError(err instanceof ApiError ? err.message : 'Remove failed')
  });

  const replaceMut = useMutation({
    mutationFn: ({ allocationId, newRegNo }: { allocationId: string; newRegNo: string }) =>
      manualReplaceSeat(planId!, allocationId, newRegNo),
    onSuccess: (_res, vars) => {
      setReplaceMap((prev) => ({ ...prev, [vars.allocationId]: '' }));
      invalidateAll();
    },
    onError: (err) => setActionError(err instanceof ApiError ? err.message : 'Replace failed')
  });

  const blockMut = useMutation({
    mutationFn: (body: { roomId: string; columnNo: number; benchNo: number; reason?: string }) =>
      manualBlockBench(planId!, body),
    onSuccess: invalidateAll,
    onError: (err) => setActionError(err instanceof ApiError ? err.message : 'Block failed')
  });

  const unblockMut = useMutation({
    mutationFn: (body: { roomId: string; columnNo: number; benchNo: number }) =>
      manualUnblockBench(planId!, body),
    onSuccess: invalidateAll,
    onError: (err) => setActionError(err instanceof ApiError ? err.message : 'Unblock failed')
  });

  const approveMut = useMutation({
    mutationFn: () => approvePlan(planId!),
    onSuccess: () => {
      setConfirmAction(null);
      setStatusNotice('Plan approved. You can now publish it to students, HODs, and faculty.');
      invalidateAll();
    },
    onError: (err) => {
      setConfirmAction(null);
      setActionError(err instanceof ApiError ? err.message : 'Approval failed');
    }
  });

  const publishMut = useMutation({
    mutationFn: () => publishPlan(planId!),
    onSuccess: (res) => {
      setConfirmAction(null);
      setStatusNotice(
        res.replacesVersion
          ? `Version ${res.plan.version} published (superseded Version ${res.replacesVersion}).`
          : `Version ${res.plan.version} published permanently.`
      );
      invalidateAll();
    },
    onError: (err) => {
      setConfirmAction(null);
      setActionError(err instanceof ApiError ? err.message : 'Publishing failed');
    }
  });

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    if (!searchInput.trim() || !planId) return;
    setSearchError(null);
    try {
      const match = await searchRollInPlan(planId, searchInput.trim());
      setActiveRoomId(match.room.id);
      setSelectedBenchCoord({ columnNo: match.columnNo, benchNo: match.benchNo });
      setHighlightCoord({
        roomId: match.room.id,
        columnNo: match.columnNo,
        benchNo: match.benchNo
      });
    } catch (err) {
      setHighlightCoord(null);
      setSearchError(err instanceof ApiError ? err.message : 'Roll number not found');
    }
  }

  if (overviewQuery.isLoading) {
    return <div className="p-8 text-sm text-slate-500">Loading seating layout...</div>;
  }
  if (overviewQuery.isError || !overviewQuery.data) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-700">
        Unable to load seating plan layout.
      </div>
    );
  }

  const { plan, exam, rooms, unseatedStudents } = overviewQuery.data;
  const isDraftEditable = canEditRole && plan.status === 'DRAFT';

  const layout = layoutQuery.data;
  let selectedBench: BenchCell | null = null;
  if (layout && selectedBenchCoord) {
    const col = layout.columns.find((c) => c.columnNo === selectedBenchCoord.columnNo);
    selectedBench = col?.benches.find((b) => b.benchNo === selectedBenchCoord.benchNo) ?? null;
  }

  const validation = layout?.validation ?? plan.validationJson;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold text-slate-900">{exam.name}</h1>
            <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-indigo-50 text-indigo-700">
              Version {plan.version} · {plan.status}
            </span>
            {plan.patternConfig && (
              <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200">
                Pattern: {plan.patternConfig.effectivePatternName || plan.patternConfig.patternName}
                {plan.patternConfig.seed ? ` · Seed: ${plan.patternConfig.seed}` : ''}
              </span>
            )}
          </div>
          <p className="text-sm text-slate-600 mt-1">
            {exam.date.slice(0, 10)} · {exam.session} ({exam.startTime}–{exam.endTime}) ·{' '}
            {exam.subjectMode === 'SAME_SUBJECT' ? 'Same Subject (2/bench)' : 'Mixed Subjects (3/bench)'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canEditRole && plan.status === 'DRAFT' && (
            <button
              type="button"
              disabled={!validation?.valid || approveMut.isPending}
              onClick={() => setConfirmAction('APPROVE')}
              className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-40"
            >
              Approve Plan
            </button>
          )}
          {canEditRole && plan.status === 'APPROVED' && (
            <button
              type="button"
              disabled={!validation?.valid || publishMut.isPending}
              onClick={() => setConfirmAction('PUBLISH')}
              className="rounded-lg bg-emerald-600 px-3.5 py-1.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
            >
              Publish Plan
            </button>
          )}
          <Link
            to={`/exams/${exam.id}`}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Back to Exam
          </Link>
        </div>
      </div>

      {statusNotice && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">
          {statusNotice}
        </div>
      )}

      {/* Anti-Copy Conflict Checker Summary */}
      {plan.conflictReport && (
        <div
          className={`rounded-xl border p-4 space-y-2 ${
            plan.conflictReport.adjacentSameSubjectPairs === 0 &&
            plan.conflictReport.regNoGapViolations === 0 &&
            plan.conflictReport.unseatedCount === 0 &&
            !plan.conflictReport.fellBackToDiagonal
              ? 'border-emerald-200 bg-emerald-50/50'
              : 'border-amber-300 bg-amber-50/70'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <span className="font-bold text-slate-900 uppercase tracking-wide">
                Anti-Copy Conflict Check
              </span>
              <span
                className={`px-2 py-0.5 rounded-full font-semibold ${
                  plan.conflictReport.adjacentSameSubjectPairs === 0
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-red-100 text-red-700'
                }`}
              >
                Same-subject adjacent pairs: {plan.conflictReport.adjacentSameSubjectPairs}
              </span>
              <span
                className={`px-2 py-0.5 rounded-full font-semibold ${
                  plan.conflictReport.regNoGapViolations === 0
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-red-100 text-red-700'
                }`}
              >
                Reg-no gap violations: {plan.conflictReport.regNoGapViolations}
              </span>
              <span
                className={`px-2 py-0.5 rounded-full font-semibold ${
                  plan.conflictReport.unseatedCount === 0
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-red-100 text-red-700'
                }`}
              >
                Unseated students: {plan.conflictReport.unseatedCount}
              </span>
            </div>

            {canEditRole && plan.status === 'DRAFT' && (
              <div className="flex flex-wrap items-center gap-2">
                <Link
                  to={`/exams/${exam.id}`}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Try another pattern
                </Link>
                {plan.patternConfig?.patternId === 'RANDOMIZED_CONSTRAINED' && (
                  <button
                    type="button"
                    disabled={regenSeedMut.isPending}
                    onClick={() => regenSeedMut.mutate()}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    <RefreshCw className="h-3 w-3" />
                    {regenSeedMut.isPending ? 'Regenerating...' : 'Regenerate with new seed'}
                  </button>
                )}
              </div>
            )}
          </div>

          {plan.conflictReport.fellBackToDiagonal && plan.conflictReport.fallbackReason && (
            <p className="text-xs font-medium text-amber-900">
              ⚠ {plan.conflictReport.fallbackReason}
            </p>
          )}
          {plan.conflictReport.warnings.map((w, idx) => (
            <p key={idx} className="text-xs text-amber-900">
              ⚠ {w}
            </p>
          ))}
          {plan.conflictReport.samples.length > 0 && (
            <div className="text-[11px] text-red-800 bg-white/80 rounded border border-red-200 px-2.5 py-1.5 space-y-0.5">
              {plan.conflictReport.samples.map((s, idx) => (
                <p key={idx}>• {s}</p>
              ))}
            </div>
          )}
        </div>
      )}

      {(plan.approvedBy || plan.publishedBy) && (
        <div className="rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-600 flex flex-wrap gap-4">
          {plan.approvedBy && (
            <span>
              Approved by <strong className="text-slate-900">{plan.approvedBy.name}</strong> on{' '}
              {plan.approvedAt ? new Date(plan.approvedAt).toLocaleString() : ''}
            </span>
          )}
          {plan.publishedBy && (
            <span>
              Published by <strong className="text-slate-900">{plan.publishedBy.name}</strong> on{' '}
              {plan.publishedAt ? new Date(plan.publishedAt).toLocaleString() : ''}
            </span>
          )}
        </div>
      )}

      {confirmAction && (
        <div className="rounded-xl border-2 border-indigo-300 bg-indigo-50 p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="text-sm text-indigo-950">
            <strong>
              {confirmAction === 'APPROVE'
                ? `Confirm Approval of Version ${plan.version}?`
                : `Confirm Publishing Version ${plan.version}?`}
            </strong>
            <p className="text-xs text-indigo-800 mt-0.5">
              {confirmAction === 'APPROVE'
                ? 'Approved plans are locked against manual edits.'
                : 'Publishing makes seats visible on Student Seat Lookup, marks any older version Superseded, and sends HOD & faculty email notifications.'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setConfirmAction(null)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() =>
                confirmAction === 'APPROVE' ? approveMut.mutate() : publishMut.mutate()
              }
              disabled={approveMut.isPending || publishMut.isPending}
              className="rounded-lg bg-indigo-700 px-4 py-1.5 text-xs font-semibold text-white hover:bg-indigo-800"
            >
              {approveMut.isPending || publishMut.isPending ? 'Working...' : 'Confirm'}
            </button>
          </div>
        </div>
      )}

      {/* Reports Download Bar (respects faculty permissions) */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
          Reports & Exports (v{plan.version})
        </span>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() =>
              void downloadApiFile(
                `/plans/${plan.id}/reports/master?format=pdf`,
                `master-report-v${plan.version}.pdf`
              ).catch((e) => setActionError(e.message))
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" />
            Master PDF
          </button>
          <button
            type="button"
            onClick={() =>
              void downloadApiFile(
                `/plans/${plan.id}/reports/classroom-pdf${activeRoomId ? `?roomId=${activeRoomId}` : ''}`,
                `room-layout-v${plan.version}.pdf`
              ).catch((e) => setActionError(e.message))
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" />
            Current Room PDF
          </button>
          <button
            type="button"
            onClick={() =>
              void downloadApiFile(
                `/plans/${plan.id}/reports/attendance-pdf`,
                `attendance-sheets-v${plan.version}.pdf`
              ).catch((e) => setActionError(e.message))
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" />
            Attendance PDF
          </button>
          <button
            type="button"
            onClick={() =>
              void downloadApiFile(
                `/plans/${plan.id}/reports/student-wise?format=pdf`,
                `student-wise-v${plan.version}.pdf`
              ).catch((e) => setActionError(e.message))
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" />
            Student-wise PDF
          </button>
          <button
            type="button"
            onClick={() =>
              void downloadApiFile(
                `/plans/${plan.id}/reports/excel`,
                `smartseat-reports-v${plan.version}.xlsx`
              ).catch((e) => setActionError(e.message))
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Excel (.xlsx)
          </button>
          <button
            type="button"
            onClick={() =>
              void downloadApiFile(
                `/plans/${plan.id}/reports/bulk-zip`,
                `smartseat-bulk-v${plan.version}.zip`
              ).catch((e) => setActionError(e.message))
            }
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
          >
            <Archive className="h-3.5 w-3.5" />
            Bulk Download (.zip)
          </button>
        </div>
      </div>

      {/* Room Tabs + Roll Number Search */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap gap-2">
          {rooms.map((r) => (
            <button
              key={r.roomId}
              type="button"
              onClick={() => {
                setActiveRoomId(r.roomId);
                setSelectedBenchCoord(null);
                setActionError(null);
              }}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold border transition-colors ${
                activeRoomId === r.roomId
                  ? 'bg-indigo-600 text-white border-indigo-600'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              {r.name} ({r.seatedCount}/{r.effectiveCapacity})
            </button>
          ))}
        </div>

        <form onSubmit={handleSearch} className="flex items-center gap-2">
          <div className="relative">
            <Search className="h-4 w-4 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search roll number..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className="rounded-lg border border-slate-300 pl-8 pr-3 py-1.5 text-sm w-48"
            />
          </div>
          <button
            type="submit"
            className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
          >
            Find
          </button>
        </form>
      </div>

      {searchError && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">
          {searchError}
        </div>
      )}

      {/* Post-Publish Invigilator Notification Summary (Email + WhatsApp) */}
      {isPublishedPlan && canEditRole && notifSummaryQuery.data && notifSummaryQuery.data.invigilatorCount > 0 && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-sm text-emerald-950 font-semibold">
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
              <span>
                Notified {notifSummaryQuery.data.invigilatorCount} invigilator(s) — Email:{' '}
                {notifSummaryQuery.data.email.sent} ✓
                {notifSummaryQuery.data.email.failed > 0
                  ? `, ${notifSummaryQuery.data.email.failed} failed`
                  : ''}
                {notifSummaryQuery.data.email.skipped > 0
                  ? `, ${notifSummaryQuery.data.email.skipped} skipped`
                  : ''}{' '}
                | WhatsApp: {notifSummaryQuery.data.whatsapp.sent} ✓
                {notifSummaryQuery.data.whatsapp.failed > 0
                  ? `, ${notifSummaryQuery.data.whatsapp.failed} failed`
                  : ''}
                {notifSummaryQuery.data.whatsapp.skipped > 0
                  ? `, ${notifSummaryQuery.data.whatsapp.skipped} skipped`
                  : ''}
              </span>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                disabled={resendAllPlanNotifMut.isPending}
                onClick={() => resendAllPlanNotifMut.mutate()}
                className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-white px-2.5 py-1 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
              >
                <RefreshCw className="h-3 w-3" />
                {resendAllPlanNotifMut.isPending ? 'Sending...' : 'Resend to Invigilators'}
              </button>
              <Link
                to="/notifications"
                className="text-xs font-semibold text-emerald-800 underline hover:text-emerald-950"
              >
                View full delivery log
              </Link>
            </div>
          </div>

          {(notifSummaryQuery.data.deliveryMode?.email === 'console' ||
            notifSummaryQuery.data.deliveryMode?.whatsapp === 'console') && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
              <strong>Demo Mode Active:</strong>{' '}
              {notifSummaryQuery.data.deliveryMode?.email === 'console' &&
              notifSummaryQuery.data.deliveryMode?.whatsapp === 'console'
                ? 'SMTP (Email) and WhatsApp credentials are not configured in .env yet.'
                : notifSummaryQuery.data.deliveryMode?.email === 'console'
                ? 'SMTP (Email) credentials are not configured in .env yet.'
                : 'WhatsApp provider credentials (Twilio/Meta) are not configured in .env yet.'}{' '}
              Messages were printed to the backend terminal instead of sent to real inboxes/phones. Add your credentials in <code>.env</code>, restart the backend, and click <strong>Resend to Invigilators</strong>.
            </div>
          )}

          {notifSummaryQuery.data.warnings.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 space-y-0.5">
              {notifSummaryQuery.data.warnings.map((w, idx) => (
                <p key={idx}>⚠ {w}</p>
              ))}
            </div>
          )}

          {notifSummaryQuery.data.logs.some((l) => l.status === 'FAILED') && (
            <div className="space-y-1.5 pt-1">
              {notifSummaryQuery.data.logs
                .filter((l) => l.status === 'FAILED')
                .map((log) => (
                  <div
                    key={log.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200 bg-white px-3 py-2 text-xs"
                  >
                    <div>
                      <span className="font-bold text-red-700">[{log.channel}]</span>{' '}
                      <span className="font-semibold text-slate-900">
                        {log.faculty?.name || log.recipientRole}
                      </span>{' '}
                      <span className="text-slate-500">
                        ({log.channel === 'WHATSAPP' ? log.recipientPhone || 'No phone' : log.recipientEmail})
                      </span>
                      {log.errorMessage && (
                        <span className="text-red-600 ml-2">— {log.errorMessage}</span>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={resendNotifMut.isPending}
                      onClick={() => resendNotifMut.mutate(log.id)}
                      className="inline-flex items-center gap-1 rounded bg-red-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                    >
                      <RefreshCw className="h-3 w-3" />
                      Resend
                    </button>
                  </div>
                ))}
            </div>
          )}
        </div>
      )}

      {/* Strictly TWO-COLOUR Legend + Counters */}
      {layout && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="bg-white rounded-xl border border-slate-200 p-3.5">
            <p className="text-xs text-slate-500">Allocated Benches (Green)</p>
            <p className="text-xl font-bold text-emerald-700 mt-0.5">
              {layout.counters.allocatedBenches}
            </p>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 p-3.5">
            <p className="text-xs text-slate-500">Not Allocated Benches (Red)</p>
            <p className="text-xl font-bold text-red-700 mt-0.5">
              {layout.counters.notAllocatedBenches}
            </p>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 p-3.5">
            <p className="text-xs text-slate-500">Empty Seats</p>
            <p className="text-xl font-bold text-slate-900 mt-0.5">
              {layout.counters.emptySeats}
            </p>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 p-3.5">
            <p className="text-xs text-slate-500">Legend (2 colours only)</p>
            <div className="flex items-center gap-3 mt-1.5 text-xs font-semibold">
              <span className="inline-flex items-center gap-1">
                <span className="h-3.5 w-3.5 rounded bg-emerald-500 inline-block" /> Allocated
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-3.5 w-3.5 rounded bg-red-500 inline-block" /> Not Allocated / Blocked
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Main Grid + Details Panel */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-start">
        {/* Movie-Ticket-Booking Style Bench & Seat Map (2/3 width) */}
        <section className="xl:col-span-2 bg-white rounded-xl border border-slate-200 p-5 shadow-sm overflow-x-auto">
          {layoutQuery.isLoading || !layout ? (
            <div className="py-12 text-center text-sm text-slate-500">Loading room benches...</div>
          ) : (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                <div>
                  <h2 className="font-bold text-slate-900 text-lg">
                    Room {layout.room.name} — {layout.room.building}, Floor {layout.room.floor}
                    {plan.patternConfig && (
                      <span className="ml-2 text-xs font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 align-middle">
                        Pattern: {plan.patternConfig.effectivePatternName || plan.patternConfig.patternName}
                      </span>
                    )}
                  </h2>
                  <p className="text-xs text-slate-500">
                    {layout.room.type === 'DRAWING_HALL'
                      ? 'Drawing Hall'
                      : layout.room.type === 'SEMINAR_HALL'
                      ? 'Seminar Hall'
                      : 'Normal Classroom'}{' '}
                    ·{' '}
                    {layout.columns.length} Columns ·{' '}
                    Max {Math.max(...layout.columns.map((c) => c.benchCount))} Rows ·{' '}
                    {layout.room.effectivePerBench} seat(s)/bench · Invigilators:{' '}
                    {layout.room.invigilators && layout.room.invigilators.length > 0
                      ? layout.room.invigilators
                          .slice()
                          .sort((a, b) => a.slotNo - b.slotNo)
                          .map((i) => `${i.name}${i.role === 'CHIEF_INVIGILATOR' ? ' (Chief)' : ''}`)
                          .join(', ')
                      : layout.room.invigilatorName ?? 'Unassigned'}
                  </p>
                </div>
                <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-slate-100 text-slate-700">
                  Click any bench to inspect or edit seats
                </span>
              </div>

              {/* Cinema / Exam Hall Front Screen Bar */}
              <div className="max-w-lg mx-auto text-center">
                <div className="h-2.5 rounded-t-full bg-slate-800 mx-4" />
                <div className="rounded-b-xl bg-slate-100 border border-t-0 border-slate-300 py-1 text-[11px] font-bold tracking-widest uppercase text-slate-700">
                  Blackboard / Invigilator Desk (Front)
                </div>
              </div>

              {/* Aisle-Separated Bench Columns with Individual Movie-Ticket Seat Slots */}
              <div
                className="grid gap-4"
                style={{
                  gridTemplateColumns: `repeat(${layout.columns.length}, minmax(${
                    layout.room.effectivePerBench >= 3
                      ? 295
                      : layout.room.effectivePerBench === 2
                      ? 230
                      : 165
                  }px, 1fr))`
                }}
              >
                {layout.columns.map((col) => (
                  <div key={col.columnNo} className="space-y-2.5">
                    <div className="text-center text-xs font-bold text-slate-700 uppercase bg-slate-100 py-1.5 rounded-lg border border-slate-200">
                      Column {col.columnNo} · {col.benchCount} Rows
                    </div>

                    {col.benches.map((bench) => {
                      const isSelected =
                        selectedBenchCoord?.columnNo === bench.columnNo &&
                        selectedBenchCoord?.benchNo === bench.benchNo;
                      const isHighlighted =
                        highlightCoord?.roomId === activeRoomId &&
                        highlightCoord?.columnNo === bench.columnNo &&
                        highlightCoord?.benchNo === bench.benchNo;

                      const slotCount = Math.max(
                        1,
                        bench.blocked ? layout.room.effectivePerBench : bench.capacity
                      );
                      const studentBySeat = new Map(bench.students.map((s) => [s.seatNo, s]));

                      // STRICTLY TWO COLOURS: GREEN (allocated) or RED (not allocated / blocked)
                      const benchFrameClasses =
                        bench.color === 'GREEN'
                          ? 'bg-emerald-50/70 border-emerald-500 hover:bg-emerald-100/70'
                          : 'bg-red-50/70 border-red-400 hover:bg-red-100/70';

                      return (
                        <button
                          key={`${bench.columnNo}-${bench.benchNo}`}
                          type="button"
                          onClick={() => {
                            setSelectedBenchCoord({
                              columnNo: bench.columnNo,
                              benchNo: bench.benchNo
                            });
                            setActionError(null);
                          }}
                          className={`w-full text-left rounded-xl border-2 p-2 transition-all ${benchFrameClasses} ${
                            isHighlighted
                              ? 'ring-4 ring-slate-900 ring-offset-1'
                              : isSelected
                              ? 'ring-2 ring-slate-800'
                              : ''
                          }`}
                        >
                          <div className="flex items-center justify-between text-[11px] font-bold text-slate-700 mb-1.5 px-0.5">
                            <span>Row {bench.benchNo} (Bench {bench.benchNo})</span>
                            <span>
                              {bench.students.length}/{bench.capacity}
                            </span>
                          </div>

                          {/* Individual Side-by-Side Movie-Style Seat Slots */}
                          <div
                            className="grid gap-1.5"
                            style={{
                              gridTemplateColumns: `repeat(${slotCount}, minmax(0, 1fr))`
                            }}
                          >
                            {Array.from({ length: slotCount }, (_, idx) => {
                              const seatNo = idx + 1;
                              const occupant = studentBySeat.get(seatNo);
                              const seatOccupied = Boolean(occupant);

                              return (
                                <div
                                  key={seatNo}
                                  title={
                                    occupant
                                      ? `${occupant.regNo} — ${occupant.name} (${occupant.branchCode}-${occupant.sectionName}${
                                          occupant.subjectCode ? `, ${occupant.subjectCode}` : ''
                                        })`
                                      : `Seat ${seatNo}: Empty`
                                  }
                                  className={`rounded-lg border px-1.5 py-1.5 text-center transition-colors min-w-0 ${
                                    seatOccupied
                                      ? 'bg-emerald-500 border-emerald-700 text-white shadow-sm'
                                      : 'bg-red-500 border-red-700 text-white/95'
                                  }`}
                                >
                                  <div className="text-[9px] font-bold uppercase opacity-90 border-b border-white/25 pb-0.5 mb-0.5">
                                    Seat {seatNo}
                                  </div>
                                  {occupant ? (
                                    <>
                                      <div
                                        className="font-mono font-extrabold leading-tight break-all whitespace-normal"
                                        style={{ fontSize: 'clamp(10px, 0.78vw, 12px)' }}
                                      >
                                        {occupant.regNo}
                                      </div>
                                      <div className="text-[9px] opacity-90 break-words leading-tight mt-0.5">
                                        {occupant.branchCode}
                                        {occupant.subjectCode ? `·${occupant.subjectCode}` : ''}
                                      </div>
                                    </>
                                  ) : (
                                    <div className="text-[10px] font-medium py-1 opacity-90">
                                      Empty
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Right Column: Bench Details Panel + 6-Rule Validator */}
        <aside className="space-y-4">
          <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-4">
            <h3 className="font-semibold text-slate-900 text-sm">Bench Details & Manual Actions</h3>

            {actionError && (
              <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">
                {actionError}
              </div>
            )}

            {!selectedBench || !layout ? (
              <p className="text-xs text-slate-500">
                Click any bench in the grid to inspect classroom, column, bench number, capacity, roll numbers, free seats, or run manual actions.
              </p>
            ) : (
              <div className="space-y-4 text-sm">
                <div className="grid grid-cols-2 gap-2 text-xs bg-slate-50 rounded-lg p-3 border border-slate-200">
                  <div>
                    <span className="text-slate-500">Classroom:</span>{' '}
                    <strong>{layout.room.name}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500">Position:</span>{' '}
                    <strong>
                      Col {selectedBench.columnNo}, Bench {selectedBench.benchNo}
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-500">Capacity:</span>{' '}
                    <strong>{selectedBench.capacity}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500">Free Seats:</span>{' '}
                    <strong>{selectedBench.freeSeats}</strong>
                  </div>
                  <div className="col-span-2">
                    <span className="text-slate-500">Status:</span>{' '}
                    {selectedBench.blocked ? (
                      <span className="font-bold text-red-700">
                        Blocked {selectedBench.blockReason ? `(${selectedBench.blockReason})` : ''}
                      </span>
                    ) : selectedBench.students.length > 0 ? (
                      <span className="font-bold text-emerald-700">Allocated</span>
                    ) : (
                      <span className="font-bold text-red-700">Not Allocated</span>
                    )}
                  </div>
                </div>

                {/* Seated students with Remove & Replace */}
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-slate-700">Seated Roll Numbers</p>
                  {selectedBench.students.length === 0 ? (
                    <p className="text-xs text-slate-400">No students assigned to this bench.</p>
                  ) : (
                    selectedBench.students.map((st) => (
                      <div
                        key={st.allocationId}
                        className="rounded-lg border border-slate-200 p-2.5 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p
                              className="font-mono text-xs font-bold text-slate-900 break-all"
                              title={`${st.regNo} — ${st.name} (${st.branchCode}-${st.sectionName}${
                                st.subjectCode ? `, ${st.subjectCode}` : ''
                              })`}
                            >
                              Seat {st.seatNo}: {st.regNo}
                            </p>
                            <p className="text-xs text-slate-600 break-words">
                              {st.name} · {st.branchCode}-{st.sectionName} (Y{st.yearOfStudy})
                              {st.subjectCode ? ` · ${st.subjectCode}` : ''}
                            </p>
                          </div>
                          {isDraftEditable && (
                            <button
                              type="button"
                              onClick={() => removeMut.mutate(st.allocationId)}
                              disabled={removeMut.isPending}
                              className="inline-flex items-center gap-1 rounded border border-red-200 px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
                            >
                              <UserMinus className="h-3.5 w-3.5" />
                              Remove
                            </button>
                          )}
                        </div>
                        {isDraftEditable && (
                          <div className="flex gap-1.5">
                            <input
                              type="text"
                              placeholder="Replace with reg no..."
                              value={replaceMap[st.allocationId] ?? ''}
                              onChange={(e) =>
                                setReplaceMap((prev) => ({
                                  ...prev,
                                  [st.allocationId]: e.target.value
                                }))
                              }
                              className="flex-1 rounded border border-slate-300 px-2 py-1 text-xs"
                            />
                            <button
                              type="button"
                              disabled={!replaceMap[st.allocationId]?.trim() || replaceMut.isPending}
                              onClick={() =>
                                replaceMut.mutate({
                                  allocationId: st.allocationId,
                                  newRegNo: replaceMap[st.allocationId].trim()
                                })
                              }
                              className="inline-flex items-center gap-1 rounded bg-slate-800 px-2.5 py-1 text-xs font-medium text-white hover:bg-slate-700 disabled:opacity-40"
                            >
                              <RefreshCw className="h-3 w-3" />
                              Replace
                            </button>
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>

                {/* Assign student */}
                {isDraftEditable && !selectedBench.blocked && selectedBench.freeSeats > 0 && (
                  <div className="space-y-2 pt-2 border-t border-slate-200">
                    <p className="text-xs font-semibold text-slate-700">Assign Student to Bench</p>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        list="unseated-students-list"
                        placeholder="Enter register number..."
                        value={assignRegNo}
                        onChange={(e) => setAssignRegNo(e.target.value)}
                        className="flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                      />
                      <datalist id="unseated-students-list">
                        {unseatedStudents.map((u) => (
                          <option key={u.id} value={u.regNo}>
                            {u.name} ({u.branch.code}-{u.section.name})
                          </option>
                        ))}
                      </datalist>
                      <button
                        type="button"
                        disabled={!assignRegNo.trim() || assignMut.isPending}
                        onClick={() =>
                          assignMut.mutate({
                            roomId: activeRoomId,
                            columnNo: selectedBench!.columnNo,
                            benchNo: selectedBench!.benchNo,
                            regNo: assignRegNo.trim()
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-40"
                      >
                        <UserPlus className="h-3.5 w-3.5" />
                        Assign
                      </button>
                    </div>
                  </div>
                )}

                {/* Block / Unblock bench */}
                {isDraftEditable && (
                  <div className="pt-2 border-t border-slate-200 space-y-2">
                    {selectedBench.blocked ? (
                      <button
                        type="button"
                        disabled={unblockMut.isPending}
                        onClick={() =>
                          unblockMut.mutate({
                            roomId: activeRoomId,
                            columnNo: selectedBench!.columnNo,
                            benchNo: selectedBench!.benchNo
                          })
                        }
                        className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <Unlock className="h-3.5 w-3.5" />
                        Unblock Bench
                      </button>
                    ) : (
                      <div className="space-y-2">
                        <input
                          type="text"
                          value={blockReason}
                          onChange={(e) => setBlockReason(e.target.value)}
                          placeholder="Block reason..."
                          className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                        />
                        <button
                          type="button"
                          disabled={blockMut.isPending || selectedBench.students.length > 0}
                          onClick={() =>
                            blockMut.mutate({
                              roomId: activeRoomId,
                              columnNo: selectedBench!.columnNo,
                              benchNo: selectedBench!.benchNo,
                              reason: blockReason.trim() || undefined
                            })
                          }
                          className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-red-300 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:opacity-40"
                        >
                          <Ban className="h-3.5 w-3.5" />
                          Block Bench
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 6-Check Validator Panel */}
          {validation && (
            <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-semibold text-slate-900 text-sm">Mandatory Validation (6 Rules)</h3>
                <span
                  className={`text-xs font-semibold px-2 py-0.5 rounded-full ${
                    validation.valid
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-red-50 text-red-700'
                  }`}
                >
                  {validation.valid ? 'ALL PASSED' : 'ISSUES FOUND'}
                </span>
              </div>
              <ul className="space-y-2 text-xs">
                {validation.checks.map((chk) => (
                  <li
                    key={chk.id}
                    className={`rounded-lg p-2.5 border ${
                      chk.passed
                        ? 'bg-emerald-50/50 border-emerald-200 text-emerald-900'
                        : 'bg-red-50 border-red-200 text-red-900'
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      {chk.passed ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
                      ) : (
                        <AlertTriangle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
                      )}
                      <div>
                        <p className="font-semibold">
                          {chk.id}. {chk.name}
                        </p>
                        <p className="opacity-85 mt-0.5">{chk.message}</p>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
