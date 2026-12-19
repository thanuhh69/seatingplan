import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Save,
  Sparkles
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { fetchFaculty } from '../../lib/adminApi';
import {
  fetchExamDetail,
  generateSeatingPlan,
  updateExamRooms,
  type BenchDirection,
  type ColumnOrder,
  type FloorOrder,
  type PriorityConfig
} from '../../lib/examApi';
import { ApiError } from '../../lib/api';

export function ExamDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const canManage = user?.role === 'ADMIN' || user?.role === 'EXAM_CELL';
  const queryClient = useQueryClient();

  const detailQuery = useQuery({
    queryKey: ['exam-detail', id],
    queryFn: () => fetchExamDetail(id!),
    enabled: Boolean(id)
  });

  const facultyQuery = useQuery({
    queryKey: ['faculty', 'invigilators'],
    queryFn: () => fetchFaculty({ page: 1, pageSize: 100 }),
    enabled: canManage
  });

  const [selectedRoomIds, setSelectedRoomIds] = useState<string[]>([]);
  const [invigilatorMap, setInvigilatorMap] = useState<Record<string, string>>({});
  const [floorOrder, setFloorOrder] = useState<FloorOrder>('GROUND_UP');
  const [benchDirection, setBenchDirection] = useState<BenchDirection>('FRONT_TO_BACK');
  const [columnOrder, setColumnOrder] = useState<ColumnOrder>('LEFT_TO_RIGHT');
  const [showRegNos, setShowRegNos] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (!detailQuery.data) return;
    const orderedIds = detailQuery.data.selectedRooms.map((r) => r.id);
    setSelectedRoomIds(orderedIds);
    const inv: Record<string, string> = {};
    for (const r of detailQuery.data.selectedRooms) {
      if (r.invigilatorId) inv[r.id] = r.invigilatorId;
    }
    setInvigilatorMap(inv);
    const latestPriority = detailQuery.data.plans[0]?.priorityJson;
    if (latestPriority) {
      setFloorOrder(latestPriority.floorOrder ?? 'GROUND_UP');
      setBenchDirection(latestPriority.benchDirection ?? 'FRONT_TO_BACK');
      setColumnOrder(latestPriority.columnOrder ?? 'LEFT_TO_RIGHT');
    }
  }, [detailQuery.data]);

  const saveRoomsMut = useMutation({
    mutationFn: (payload: {
      rooms: Array<{ roomId: string; invigilatorId?: string | null }>;
      priority: PriorityConfig;
    }) => updateExamRooms(id!, payload),
    onSuccess: () => {
      setSaveError(null);
      setSaveMessage('Rooms, invigilators, and priority order saved.');
      void queryClient.invalidateQueries({ queryKey: ['exam-detail', id] });
    },
    onError: (err) => {
      setSaveMessage(null);
      setSaveError(err instanceof ApiError ? err.message : 'Failed to save rooms');
    }
  });

  const generateMut = useMutation({
    mutationFn: async () => {
      const priority: PriorityConfig = {
        floorOrder,
        benchDirection,
        columnOrder,
        customRoomOrder: sortedPreviewRooms.map((r) => r.id)
      };
      await updateExamRooms(id!, {
        rooms: sortedPreviewRooms.map((r) => ({
          roomId: r.id,
          invigilatorId: invigilatorMap[r.id] || null
        })),
        priority
      });
      return generateSeatingPlan(id!, { priority });
    },
    onSuccess: (res) => {
      setSaveError(null);
      setSaveMessage(
        `Generated Version ${res.plan.version}: ${res.allocatedCount} student(s) seated${
          res.validation.valid ? ' (all 6 validations passed).' : ' (validation warnings found).'
        }`
      );
      void queryClient.invalidateQueries({ queryKey: ['exam-detail', id] });
    },
    onError: (err) => {
      setSaveMessage(null);
      setSaveError(err instanceof ApiError ? err.message : 'Failed to generate seating plan');
    }
  });

  const roomsById = useMemo(() => {
    const map = new Map<string, NonNullable<typeof detailQuery.data>['rooms'][number]>();
    for (const r of detailQuery.data?.rooms ?? []) {
      map.set(r.id, r);
    }
    return map;
  }, [detailQuery.data]);

  const sortedPreviewRooms = useMemo(() => {
    const chosen = selectedRoomIds
      .map((rid) => roomsById.get(rid))
      .filter((r): r is NonNullable<typeof r> => Boolean(r));

    if (floorOrder === 'CUSTOM') {
      return chosen;
    }
    return [...chosen].sort((a, b) => {
      if (a.floor !== b.floor) {
        return floorOrder === 'TOP_DOWN' ? b.floor - a.floor : a.floor - b.floor;
      }
      const bCmp = a.building.localeCompare(b.building);
      return bCmp !== 0 ? bCmp : a.name.localeCompare(b.name);
    });
  }, [selectedRoomIds, roomsById, floorOrder]);

  if (detailQuery.isLoading) {
    return <div className="p-8 text-sm text-slate-500">Loading exam details...</div>;
  }

  if (detailQuery.isError || !detailQuery.data) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-700">
        Failed to load exam details.
      </div>
    );
  }

  const { exam, groups, eligibility, rooms, plans, busyInvigilators = {} } = detailQuery.data;

  // Map invigilatorId -> list of selected room names currently using that invigilator
  const invigilatorAssignedRooms = new Map<string, Array<{ roomId: string; roomName: string }>>();
  for (const r of sortedPreviewRooms) {
    const invId = invigilatorMap[r.id];
    if (!invId) continue;
    const list = invigilatorAssignedRooms.get(invId) ?? [];
    list.push({ roomId: r.id, roomName: r.name });
    invigilatorAssignedRooms.set(invId, list);
  }

  // Per-room live invigilator conflicts (intra-exam duplicates or cross-exam same-slot clashes)
  const liveInvigilatorConflictByRoom = new Map<string, string[]>();
  for (const r of sortedPreviewRooms) {
    const invId = invigilatorMap[r.id];
    if (!invId) continue;
    const msgs: string[] = [];
    const sameExamRooms = invigilatorAssignedRooms.get(invId) ?? [];
    if (sameExamRooms.length > 1) {
      const others = sameExamRooms.filter((x) => x.roomId !== r.id).map((x) => x.roomName);
      msgs.push(`Invigilator conflict: also assigned to ${others.join(', ')}`);
    }
    const ext = busyInvigilators[invId];
    if (ext) {
      msgs.push(`Invigilator conflict: booked in "${ext.examName}" (${ext.roomName})`);
    }
    if (msgs.length > 0) {
      liveInvigilatorConflictByRoom.set(r.id, msgs);
    }
  }

  const liveEffectiveCapacity = sortedPreviewRooms.reduce((s, r) => s + r.effectiveCapacity, 0);
  const livePhysicalCapacity = sortedPreviewRooms.reduce((s, r) => s + r.physicalCapacity, 0);
  const liveShortage = Math.max(0, eligibility.eligibleCount - liveEffectiveCapacity);
  const liveConflicts = sortedPreviewRooms.flatMap((r) => [
    ...r.conflicts.map((c) => `${r.name}: ${c}`),
    ...(liveInvigilatorConflictByRoom.get(r.id) ?? []).map((c) => `${r.name}: ${c}`)
  ]);
  const hasInvigilatorConflicts = liveInvigilatorConflictByRoom.size > 0;
  const canGenerateLive =
    eligibility.eligibleCount > 0 &&
    sortedPreviewRooms.length > 0 &&
    liveShortage === 0 &&
    liveConflicts.length === 0;

  function toggleRoom(roomId: string) {
    setSaveMessage(null);
    setSaveError(null);
    setSelectedRoomIds((prev) => {
      if (prev.includes(roomId)) {
        // Free up the invigilator when the room is unselected
        setInvigilatorMap((invPrev) => {
          const next = { ...invPrev };
          delete next[roomId];
          return next;
        });
        return prev.filter((x) => x !== roomId);
      }
      return [...prev, roomId];
    });
  }

  function handleClearDuplicateInvigilators() {
    const seen = new Set<string>();
    const next: Record<string, string> = { ...invigilatorMap };
    for (const r of sortedPreviewRooms) {
      const invId = next[r.id];
      if (!invId) continue;
      if (seen.has(invId) || busyInvigilators[invId]) {
        delete next[r.id];
      } else {
        seen.add(invId);
      }
    }
    setInvigilatorMap(next);
    setSaveError(null);
    setSaveMessage('Cleared duplicate/conflicting invigilator selections. Click Save Rooms & Priority to persist.');
  }

  function handleAutoAssignInvigilators() {
    const activeFaculty = (facultyQuery.data?.items ?? []).filter(
      (f) => f.isActive && !busyInvigilators[f.id]
    );
    const used = new Set<string>();
    const next: Record<string, string> = { ...invigilatorMap };

    // Keep valid existing assignments first
    for (const r of sortedPreviewRooms) {
      const current = next[r.id];
      if (current && !used.has(current) && !busyInvigilators[current]) {
        used.add(current);
      } else if (current) {
        delete next[r.id];
      }
    }

    // Assign remaining available faculty 1-per-room
    let poolIdx = 0;
    for (const r of sortedPreviewRooms) {
      if (next[r.id]) continue;
      while (poolIdx < activeFaculty.length && used.has(activeFaculty[poolIdx].id)) {
        poolIdx += 1;
      }
      if (poolIdx < activeFaculty.length) {
        next[r.id] = activeFaculty[poolIdx].id;
        used.add(activeFaculty[poolIdx].id);
        poolIdx += 1;
      }
    }

    setInvigilatorMap(next);
    setSaveError(null);
    setSaveMessage('Auto-assigned available invigilators (one per room). Click Save Rooms & Priority to persist.');
  }

  function moveCustomRoom(index: number, delta: -1 | 1) {
    setFloorOrder('CUSTOM');
    setSelectedRoomIds((prev) => {
      const next = [...prev];
      const target = index + delta;
      if (target < 0 || target >= next.length) return prev;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  function handleSaveRooms() {
    saveRoomsMut.mutate({
      rooms: sortedPreviewRooms.map((r) => ({
        roomId: r.id,
        invigilatorId: invigilatorMap[r.id] || null
      })),
      priority: {
        floorOrder,
        benchDirection,
        columnOrder,
        customRoomOrder: sortedPreviewRooms.map((r) => r.id)
      }
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold text-slate-900">{exam.name}</h1>
            <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-indigo-50 text-indigo-700">
              {exam.subjectMode === 'SAME_SUBJECT'
                ? 'SAME_SUBJECT · 2/bench'
                : 'DIFFERENT_SUBJECTS · 3/bench'}
            </span>
          </div>
          <p className="text-sm text-slate-600 mt-1">
            {exam.type} · {exam.date.slice(0, 10)} · {exam.session} ({exam.startTime}–{exam.endTime}) ·{' '}
            {exam.academicYear.name}
          </p>
        </div>
        <Link
          to="/exams"
          className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          Back to Exams
        </Link>
      </div>

      {/* Eligibility summary */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500 uppercase">Total Group Students</p>
          <p className="text-2xl font-bold text-slate-900 mt-1">{eligibility.totalCount}</p>
        </div>
        <div className="bg-white rounded-xl border border-red-200 p-4">
          <p className="text-xs font-medium text-red-600 uppercase">Detained / Excluded</p>
          <p className="text-2xl font-bold text-red-700 mt-1">{eligibility.detainedCount}</p>
        </div>
        <div className="bg-white rounded-xl border border-emerald-200 p-4">
          <p className="text-xs font-medium text-emerald-700 uppercase">Eligible to Seat</p>
          <p className="text-2xl font-bold text-emerald-700 mt-1">{eligibility.eligibleCount}</p>
        </div>
      </section>

      {/* Group Breakdown & Register Numbers */}
      <section className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="font-semibold text-slate-900 text-sm">Exam Groups & Student Eligibility</h2>
          <button
            type="button"
            onClick={() => setShowRegNos((v) => !v)}
            className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-800"
          >
            {showRegNos ? (
              <>
                <ChevronUp className="h-3.5 w-3.5" /> Hide register numbers
              </>
            ) : (
              <>
                <ChevronDown className="h-3.5 w-3.5" /> Show exact register numbers
              </>
            )}
          </button>
        </div>
        <div className="divide-y divide-slate-200">
          {groups.map((g) => (
            <div key={g.id} className="p-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <div>
                  <span className="font-semibold text-slate-900">
                    {g.branchCode} Year {g.yearOfStudy}
                  </span>{' '}
                  <span className="text-slate-600">
                    ({g.sections.map((s) => s.name).join(', ')})
                  </span>{' '}
                  — <span className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">{g.subjectCode}</span>{' '}
                  <span className="text-slate-700">{g.subjectName}</span>
                </div>
                <div className="flex items-center gap-3 text-xs">
                  <span>Total: <strong>{g.totalCount}</strong></span>
                  <span className="text-red-700">Detained: <strong>{g.detainedCount}</strong></span>
                  <span className="text-emerald-700">Eligible: <strong>{g.eligibleCount}</strong></span>
                </div>
              </div>
              {showRegNos && (
                <div className="text-xs space-y-1 bg-slate-50 rounded-lg p-3">
                  {g.detainedRegNos.length > 0 && (
                    <p className="text-red-700">
                      <strong>Detained:</strong> {g.detainedRegNos.join(', ')}
                    </p>
                  )}
                  <p className="text-slate-700 break-words">
                    <strong>Eligible ({g.eligibleRegNos.length}):</strong>{' '}
                    {g.eligibleRegNos.join(', ') || 'None'}
                  </p>
                </div>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* Room Selection & Conflict Checks */}
      <section className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-semibold text-slate-900 text-sm">
              Room Selection, Capacity & Conflict Checks
            </h2>
            <p className="text-xs text-slate-500">
              Selected: <strong>{sortedPreviewRooms.length}</strong> rooms · Physical:{' '}
              <strong>{livePhysicalCapacity}</strong> · Effective:{' '}
              <strong className={liveShortage > 0 ? 'text-red-700' : 'text-emerald-700'}>
                {liveEffectiveCapacity}
              </strong>{' '}
              (Required: {eligibility.eligibleCount})
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canManage && sortedPreviewRooms.length > 0 && (
              <button
                type="button"
                onClick={handleAutoAssignInvigilators}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Auto-assign invigilators
              </button>
            )}
            {liveShortage > 0 ? (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-red-50 text-red-700 text-xs font-semibold">
                <AlertTriangle className="h-4 w-4" />
                Shortage: {liveShortage} seat(s) — select more rooms
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-emerald-50 text-emerald-700 text-xs font-semibold">
                <CheckCircle2 className="h-4 w-4" />
                Capacity sufficient ({liveEffectiveCapacity - eligibility.eligibleCount} buffer seats)
              </span>
            )}
          </div>
        </div>

        {hasInvigilatorConflicts && (
          <div className="mx-4 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-800">
            <div className="flex items-center gap-2 font-semibold">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              Invigilator conflict detected: each invigilator can only supervise one room per exam date &amp; session.
            </div>
            {canManage && (
              <button
                type="button"
                onClick={handleClearDuplicateInvigilators}
                className="rounded-md bg-red-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-red-700"
              >
                Clear duplicate selections
              </button>
            )}
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Select</th>
                <th className="px-4 py-3">Room</th>
                <th className="px-4 py-3">Location</th>
                <th className="px-4 py-3">Physical Cap.</th>
                <th className="px-4 py-3">Effective Cap.</th>
                <th className="px-4 py-3">Invigilator</th>
                <th className="px-4 py-3">Checks</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {rooms.map((room) => {
                const isChecked = selectedRoomIds.includes(room.id);
                const roomInvConflicts = liveInvigilatorConflictByRoom.get(room.id) ?? [];
                const allRoomConflicts = Array.from(
                  new Set([...room.conflicts, ...roomInvConflicts])
                );
                const currentInvId = invigilatorMap[room.id] ?? '';
                return (
                  <tr
                    key={room.id}
                    className={
                      room.hasBlockingConflict || roomInvConflicts.length > 0
                        ? 'bg-red-50/50'
                        : isChecked
                        ? 'bg-indigo-50/40'
                        : ''
                    }
                  >
                    <td className="px-4 py-2.5">
                      <input
                        type="checkbox"
                        disabled={!canManage || room.hasBlockingConflict}
                        checked={isChecked}
                        onChange={() => toggleRoom(room.id)}
                        className="rounded border-slate-300 text-indigo-600 disabled:opacity-40"
                      />
                    </td>
                    <td className="px-4 py-2.5 font-semibold text-slate-900">
                      {room.name}
                      {room.type === 'DRAWING_HALL' && (
                        <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
                          Drawing Hall
                        </span>
                      )}
                      {room.type === 'SEMINAR_HALL' && (
                        <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-purple-100 text-purple-800">
                          Seminar Hall
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-slate-600">
                      {room.building}, F{room.floor}
                    </td>
                    <td className="px-4 py-2.5">{room.physicalCapacity}</td>
                    <td className="px-4 py-2.5 font-semibold text-indigo-700">
                      {room.effectiveCapacity}{' '}
                      <span className="text-xs font-normal text-slate-500">
                        ({room.effectivePerBench}/bench)
                      </span>
                    </td>
                    <td className="px-4 py-2.5">
                      <select
                        disabled={!canManage || !isChecked}
                        value={currentInvId}
                        onChange={(e) => {
                          setSaveError(null);
                          setInvigilatorMap((prev) => ({ ...prev, [room.id]: e.target.value }));
                        }}
                        className={`rounded border px-2 py-1 text-xs disabled:opacity-40 ${
                          roomInvConflicts.length > 0
                            ? 'border-red-400 bg-red-50 text-red-900'
                            : 'border-slate-300 bg-white'
                        }`}
                      >
                        <option value="">Unassigned</option>
                        {facultyQuery.data?.items
                          .filter((f) => f.isActive || f.id === currentInvId)
                          .map((f) => {
                            const otherAssigned = (invigilatorAssignedRooms.get(f.id) ?? []).find(
                              (x) => x.roomId !== room.id
                            );
                            const externalBooking = busyInvigilators[f.id];
                            const isDisabled =
                              Boolean(otherAssigned) ||
                              (Boolean(externalBooking) && f.id !== currentInvId);
                            const suffix = otherAssigned
                              ? ` — Already assigned to ${otherAssigned.roomName}`
                              : externalBooking
                              ? ` — Booked in ${externalBooking.examName} (${externalBooking.roomName})`
                              : '';
                            return (
                              <option key={f.id} value={f.id} disabled={isDisabled}>
                                {f.name} ({f.role})
                                {suffix}
                              </option>
                            );
                          })}
                      </select>
                    </td>
                    <td className="px-4 py-2.5 text-xs">
                      {allRoomConflicts.map((c, i) => (
                        <p key={i} className="text-red-700 font-medium">
                          {c}
                        </p>
                      ))}
                      {room.warnings.map((w, i) => (
                        <p key={i} className="text-amber-700">
                          {w}
                        </p>
                      ))}
                      {allRoomConflicts.length === 0 && room.warnings.length === 0 && (
                        <span className="text-emerald-700">Ready</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Priority Settings & Sorted Room Preview */}
      <section className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-4">
        <h2 className="font-semibold text-slate-900 text-sm">Priority & Seating Direction</h2>

        {saveMessage && (
          <p className="text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
            {saveMessage}
          </p>
        )}
        {saveError && (
          <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
            {saveError}
          </p>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Floor Order</label>
            <select
              disabled={!canManage}
              value={floorOrder}
              onChange={(e) => setFloorOrder(e.target.value as FloorOrder)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="GROUND_UP">Ground Floor Upward</option>
              <option value="TOP_DOWN">Top Floor Downward</option>
              <option value="CUSTOM">Custom Order</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Bench Direction</label>
            <select
              disabled={!canManage}
              value={benchDirection}
              onChange={(e) => setBenchDirection(e.target.value as BenchDirection)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="FRONT_TO_BACK">Front to Back</option>
              <option value="BACK_TO_FRONT">Back to Front</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Column Order</label>
            <select
              disabled={!canManage}
              value={columnOrder}
              onChange={(e) => setColumnOrder(e.target.value as ColumnOrder)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="LEFT_TO_RIGHT">Left to Right (Col 1 → N)</option>
              <option value="RIGHT_TO_LEFT">Right to Left (Col N → 1)</option>
            </select>
          </div>
        </div>

        {/* Sorted room order preview */}
        <div>
          <p className="text-xs font-medium text-slate-600 mb-2">
            Sorted Room Fill Order ({sortedPreviewRooms.length} selected):
          </p>
          {sortedPreviewRooms.length === 0 ? (
            <p className="text-xs text-slate-400">Select rooms above to see fill order.</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {sortedPreviewRooms.map((r, idx) => (
                <div
                  key={r.id}
                  className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs"
                >
                  <span className="font-bold text-indigo-700">#{idx + 1}</span>
                  <span className="font-semibold text-slate-900">{r.name}</span>
                  <span className="text-slate-500">
                    (F{r.floor}, eff. {r.effectiveCapacity})
                  </span>
                  {canManage && (
                    <span className="inline-flex gap-0.5 ml-1">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => moveCustomRoom(idx, -1)}
                        className="p-0.5 text-slate-500 hover:text-indigo-700 disabled:opacity-30"
                        title="Move earlier"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === sortedPreviewRooms.length - 1}
                        onClick={() => moveCustomRoom(idx, 1)}
                        className="p-0.5 text-slate-500 hover:text-indigo-700 disabled:opacity-30"
                        title="Move later"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {canManage && (
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200">
            <button
              type="button"
              disabled={saveRoomsMut.isPending || hasInvigilatorConflicts}
              onClick={handleSaveRooms}
              title={
                hasInvigilatorConflicts
                  ? 'Resolve invigilator conflicts before saving'
                  : 'Save room selection and priority'
              }
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Save className="h-4 w-4" />
              {saveRoomsMut.isPending ? 'Saving...' : 'Save Rooms & Priority'}
            </button>

            <button
              type="button"
              disabled={!canGenerateLive || generateMut.isPending}
              onClick={() => generateMut.mutate()}
              title={
                canGenerateLive
                  ? 'Generate a new versioned seating plan'
                  : 'Resolve capacity shortage or room conflicts first'
              }
              className="rounded-lg bg-indigo-600 px-5 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {generateMut.isPending ? 'Generating...' : 'Generate Seating Plan'}
            </button>
          </div>
        )}
      </section>

      {plans.length > 0 && (
        <section className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
          <h2 className="font-semibold text-slate-900 text-sm mb-3">Seating Plan Versions</h2>
          <div className="space-y-2 text-sm">
            {plans.map((p) => (
              <div
                key={p.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 px-4 py-2.5"
              >
                <div>
                  <span className="font-semibold">Version {p.version}</span> ·{' '}
                  <span className="text-xs font-medium px-2 py-0.5 rounded bg-slate-100">
                    {p.status}
                  </span>{' '}
                  · {p._count.allocations} students seated
                  {p.approvedBy && (
                    <span className="text-xs text-slate-500 ml-2">
                      Approved by {p.approvedBy.name}
                    </span>
                  )}
                </div>
                <Link
                  to={`/plans/${p.id}/layout`}
                  className="rounded-lg bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                >
                  Open Bench Layout
                </Link>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
