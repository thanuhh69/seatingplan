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
  Plus,
  Save,
  Sparkles,
  X
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { fetchFaculty } from '../../lib/adminApi';
import {
  fetchExamDetail,
  fetchPatternPreview,
  generateSeatingPlan,
  updateExamRooms,
  type BenchDirection,
  type ColumnOrder,
  type FloorOrder,
  type PriorityConfig,
  type SeatingPatternId
} from '../../lib/examApi';
import { SeatingPatternSelector } from '../../components/SeatingPatternSelector';
import {
  formatInvigilatorSlotLabel,
  getInvigilatorSlotRole,
  MAX_INVIGILATORS_PER_ROOM
} from '../../lib/invigilatorRules';
import { ApiError } from '../../lib/api';

function padSlotsToMin(current: string[], minSlots: number): string[] {
  const next = [...current];
  while (next.length < minSlots) {
    next.push('');
  }
  return next;
}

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
    queryFn: () => fetchFaculty({ page: 1, pageSize: 200 }),
    enabled: canManage
  });

  const [selectedRoomIds, setSelectedRoomIds] = useState<string[]>([]);
  // Per roomId -> ordered array of facultyIds (empty string '' means unassigned slot)
  const [invigilatorsMap, setInvigilatorsMap] = useState<Record<string, string[]>>({});
  const [floorOrder, setFloorOrder] = useState<FloorOrder>('GROUND_UP');
  const [benchDirection, setBenchDirection] = useState<BenchDirection>('FRONT_TO_BACK');
  const [columnOrder, setColumnOrder] = useState<ColumnOrder>('LEFT_TO_RIGHT');
  const [showRegNos, setShowRegNos] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Seating Pattern selection state
  const [selectedPatternId, setSelectedPatternId] = useState<SeatingPatternId | null>(null);
  const [patternSeed, setPatternSeed] = useState<string>(
    () => `seed-${Math.floor(100000 + Math.random() * 900000)}`
  );
  const [alternateColumnBlocks, setAlternateColumnBlocks] = useState(false);
  const [regNoGapEnabled, setRegNoGapEnabled] = useState(false);
  const [regNoGapThreshold, setRegNoGapThreshold] = useState(10);
  const [regNoMinSeatDistance, setRegNoMinSeatDistance] = useState(3);

  useEffect(() => {
    if (!detailQuery.data) return;
    const orderedIds = detailQuery.data.selectedRooms.map((r) => r.id);
    setSelectedRoomIds(orderedIds);

    const invMap: Record<string, string[]> = {};
    for (const r of detailQuery.data.selectedRooms) {
      const assigned =
        r.invigilators && r.invigilators.length > 0
          ? r.invigilators
              .slice()
              .sort((a, b) => a.slotNo - b.slotNo)
              .map((i) => i.facultyId)
          : r.invigilatorId
          ? [r.invigilatorId]
          : [];
      invMap[r.id] = padSlotsToMin(assigned, r.requiredInvigilators);
    }
    setInvigilatorsMap(invMap);

    const latestPriority = detailQuery.data.plans[0]?.priorityJson;
    if (latestPriority) {
      setFloorOrder(latestPriority.floorOrder ?? 'GROUND_UP');
      setBenchDirection(latestPriority.benchDirection ?? 'FRONT_TO_BACK');
      setColumnOrder(latestPriority.columnOrder ?? 'LEFT_TO_RIGHT');
    }
  }, [detailQuery.data]);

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

  const sortedRoomIdsKey = sortedPreviewRooms.map((r) => r.id).join(',');

  const patternPreviewQuery = useQuery({
    queryKey: ['pattern-preview', id, sortedRoomIdsKey, floorOrder, benchDirection, columnOrder],
    queryFn: () =>
      fetchPatternPreview(id!, {
        roomIds: sortedPreviewRooms.map((r) => r.id),
        priority: {
          floorOrder,
          benchDirection,
          columnOrder,
          customRoomOrder: sortedPreviewRooms.map((r) => r.id)
        }
      }),
    enabled: Boolean(id && sortedPreviewRooms.length > 0)
  });

  // Auto-select recommended pattern when none selected or current selection no longer fits
  useEffect(() => {
    const data = patternPreviewQuery.data;
    if (!data) return;
    const current = data.patterns.find((p) => p.patternId === selectedPatternId);
    if (!current || !current.available || current.fitStatus === 'SHORT') {
      setSelectedPatternId(data.recommendedPatternId);
    }
  }, [patternPreviewQuery.data, selectedPatternId]);

  function buildRoomsPayload() {
    return sortedPreviewRooms.map((r) => {
      const slots = (invigilatorsMap[r.id] ?? []).filter((fid) => fid.trim().length > 0);
      return {
        roomId: r.id,
        invigilatorId: slots[0] ?? null,
        invigilators: slots.map((facultyId, idx) => ({
          facultyId,
          slotNo: idx + 1,
          role: getInvigilatorSlotRole(idx + 1)
        }))
      };
    });
  }

  const saveRoomsMut = useMutation({
    mutationFn: () =>
      updateExamRooms(id!, {
        rooms: buildRoomsPayload(),
        priority: {
          floorOrder,
          benchDirection,
          columnOrder,
          customRoomOrder: sortedPreviewRooms.map((r) => r.id)
        }
      }),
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
        rooms: buildRoomsPayload(),
        priority
      });
      return generateSeatingPlan(id!, {
        priority,
        patternId: selectedPatternId ?? undefined,
        seed: selectedPatternId === 'RANDOMIZED_CONSTRAINED' ? patternSeed : undefined,
        alternateColumnBlocks,
        regNoGapEnabled,
        regNoGapThreshold,
        regNoMinSeatDistance
      });
    },
    onSuccess: (res) => {
      setSaveError(null);
      const patLabel = res.patternConfig?.effectivePatternName
        ? ` using ${res.patternConfig.effectivePatternName}`
        : '';
      const fallbackNote = res.conflictReport?.fellBackToDiagonal
        ? ` (fell back to Diagonal: ${res.conflictReport.fallbackReason})`
        : '';
      setSaveMessage(
        `Generated Version ${res.plan.version}${patLabel}: ${res.allocatedCount} student(s) seated${
          res.validation.valid ? ' (all 6 validations passed).' : ' (validation warnings found).'
        }${fallbackNote}`
      );
      void queryClient.invalidateQueries({ queryKey: ['exam-detail', id] });
    },
    onError: (err) => {
      setSaveMessage(null);
      setSaveError(err instanceof ApiError ? err.message : 'Failed to generate seating plan');
    }
  });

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

  // Track every slot assignment across all selected rooms to detect duplicates
  const facultyOccurrences = new Map<
    string,
    Array<{ roomId: string; roomName: string; slotIdx: number }>
  >();
  for (const r of sortedPreviewRooms) {
    const slots = invigilatorsMap[r.id] ?? [];
    slots.forEach((fid, slotIdx) => {
      if (!fid) return;
      const list = facultyOccurrences.get(fid) ?? [];
      list.push({ roomId: r.id, roomName: r.name, slotIdx });
      facultyOccurrences.set(fid, list);
    });
  }

  // Per-room live invigilator conflict detection
  const liveInvigilatorConflictByRoom = new Map<string, string[]>();
  for (const r of sortedPreviewRooms) {
    const slots = invigilatorsMap[r.id] ?? [];
    const msgs: string[] = [];
    const seenInThisRoom = new Set<string>();

    slots.forEach((fid) => {
      if (!fid) return;
      if (seenInThisRoom.has(fid)) {
        msgs.push('Invigilator conflict: same faculty selected twice in this room');
      } else {
        seenInThisRoom.add(fid);
      }
      const occs = facultyOccurrences.get(fid) ?? [];
      const otherRooms = Array.from(
        new Set(occs.filter((o) => o.roomId !== r.id).map((o) => o.roomName))
      );
      if (otherRooms.length > 0) {
        msgs.push(`Invigilator conflict: also assigned to ${otherRooms.join(', ')}`);
      }
      const ext = busyInvigilators[fid];
      if (ext) {
        msgs.push(`Invigilator conflict: booked in "${ext.examName}" (${ext.roomName})`);
      }
    });

    if (msgs.length > 0) {
      liveInvigilatorConflictByRoom.set(r.id, Array.from(new Set(msgs)));
    }
  }

  // Summary bar counts
  const totalInvigilatorsRequired = sortedPreviewRooms.reduce(
    (sum, r) => sum + r.requiredInvigilators,
    0
  );
  const totalInvigilatorsAssigned = sortedPreviewRooms.reduce((sum, r) => {
    const filled = (invigilatorsMap[r.id] ?? []).filter(Boolean).length;
    return sum + filled;
  }, 0);
  const totalInvigilatorsPending = sortedPreviewRooms.reduce((sum, r) => {
    const filled = (invigilatorsMap[r.id] ?? []).filter(Boolean).length;
    return sum + Math.max(0, r.requiredInvigilators - filled);
  }, 0);

  const freeActiveFacultyCount = (facultyQuery.data?.items ?? []).filter(
    (f) => f.isActive && !busyInvigilators[f.id]
  ).length;
  const facultyShortage = Math.max(0, totalInvigilatorsRequired - freeActiveFacultyCount);

  const liveEffectiveCapacity = sortedPreviewRooms.reduce((s, r) => s + r.effectiveCapacity, 0);
  const livePhysicalCapacity = sortedPreviewRooms.reduce((s, r) => s + r.physicalCapacity, 0);
  const liveShortage = Math.max(0, eligibility.eligibleCount - liveEffectiveCapacity);
  const liveConflicts = sortedPreviewRooms.flatMap((r) => [
    ...r.conflicts.map((c) => `${r.name}: ${c}`),
    ...(liveInvigilatorConflictByRoom.get(r.id) ?? []).map((c) => `${r.name}: ${c}`)
  ]);
  const hasInvigilatorConflicts = liveInvigilatorConflictByRoom.size > 0;
  const selectedPatternRow =
    patternPreviewQuery.data?.patterns.find((p) => p.patternId === selectedPatternId) ?? null;
  const selectedPatternFits = Boolean(
    selectedPatternRow && selectedPatternRow.available && selectedPatternRow.fitStatus !== 'SHORT'
  );
  const canGenerateLive =
    eligibility.eligibleCount > 0 &&
    sortedPreviewRooms.length > 0 &&
    liveShortage === 0 &&
    liveConflicts.length === 0 &&
    selectedPatternFits;

  function toggleRoom(roomId: string) {
    setSaveMessage(null);
    setSaveError(null);
    const room = roomsById.get(roomId);
    setSelectedRoomIds((prev) => {
      if (prev.includes(roomId)) {
        // Free up all invigilators assigned to this room when deselected
        setInvigilatorsMap((invPrev) => {
          const next = { ...invPrev };
          delete next[roomId];
          return next;
        });
        return prev.filter((x) => x !== roomId);
      }
      // Initialize required empty slots for the newly selected room
      setInvigilatorsMap((invPrev) => ({
        ...invPrev,
        [roomId]: padSlotsToMin(invPrev[roomId] ?? [], room?.requiredInvigilators ?? 1)
      }));
      return [...prev, roomId];
    });
  }

  function handleSlotChange(roomId: string, slotIdx: number, facultyId: string) {
    setSaveError(null);
    setInvigilatorsMap((prev) => {
      const room = roomsById.get(roomId);
      const minSlots = room?.requiredInvigilators ?? 0;
      const slots = padSlotsToMin(prev[roomId] ?? [], Math.max(minSlots, slotIdx + 1));
      slots[slotIdx] = facultyId;
      return { ...prev, [roomId]: slots };
    });
  }

  function handleAddSlot(roomId: string) {
    setSaveError(null);
    setInvigilatorsMap((prev) => {
      const room = roomsById.get(roomId);
      const maxSlots = room?.maxInvigilators ?? MAX_INVIGILATORS_PER_ROOM;
      const slots = padSlotsToMin(prev[roomId] ?? [], room?.requiredInvigilators ?? 0);
      if (slots.length >= maxSlots) return prev;
      return { ...prev, [roomId]: [...slots, ''] };
    });
  }

  function handleRemoveSlot(roomId: string, slotIdx: number) {
    setSaveError(null);
    setInvigilatorsMap((prev) => {
      const room = roomsById.get(roomId);
      const minSlots = room?.requiredInvigilators ?? 0;
      const slots = [...(prev[roomId] ?? [])];
      if (slots.length <= minSlots) return prev;
      slots.splice(slotIdx, 1);
      return { ...prev, [roomId]: slots };
    });
  }

  function handleTrimExtraSlots(roomId: string, required: number) {
    setSaveError(null);
    setInvigilatorsMap((prev) => {
      const slots = (prev[roomId] ?? []).slice(0, required);
      return { ...prev, [roomId]: padSlotsToMin(slots, required) };
    });
  }

  function handleClearDuplicateInvigilators() {
    const seen = new Set<string>();
    const next: Record<string, string[]> = {};
    for (const r of sortedPreviewRooms) {
      const slots = invigilatorsMap[r.id] ?? [];
      next[r.id] = slots.map((fid) => {
        if (!fid) return '';
        if (seen.has(fid) || busyInvigilators[fid]) {
          return '';
        }
        seen.add(fid);
        return fid;
      });
    }
    setInvigilatorsMap(next);
    setSaveError(null);
    setSaveMessage(
      'Cleared duplicate/conflicting invigilator selections. Click Save Rooms & Priority to persist.'
    );
  }

  function handleAutoAssignInvigilators() {
    const examBranchCodes = new Set(groups.map((g) => g.branchCode.toUpperCase()));
    const availablePool = (facultyQuery.data?.items ?? []).filter(
      (f) => f.isActive && !busyInvigilators[f.id]
    );

    const usedFaculty = new Set<string>();
    const deptUseCount = new Map<string, number>();
    const next: Record<string, string[]> = {};

    // First preserve valid existing assignments
    for (const r of sortedPreviewRooms) {
      const existing = padSlotsToMin(invigilatorsMap[r.id] ?? [], r.requiredInvigilators);
      const cleaned = existing.map((fid) => {
        if (fid && !usedFaculty.has(fid) && !busyInvigilators[fid]) {
          usedFaculty.add(fid);
          const fObj = availablePool.find((x) => x.id === fid);
          const dept = (fObj?.department || fObj?.branch?.code || 'GENERAL').toUpperCase();
          deptUseCount.set(dept, (deptUseCount.get(dept) ?? 0) + 1);
          return fid;
        }
        return '';
      });
      next[r.id] = cleaned;
    }

    // Fill every empty slot up to requiredInvigilators, spreading across departments and avoiding exam's own branch departments when possible
    let stillMissing = 0;
    for (const r of sortedPreviewRooms) {
      const slots = next[r.id];
      const roomDepts = new Set<string>();
      for (const fid of slots) {
        if (!fid) continue;
        const fObj = availablePool.find((x) => x.id === fid);
        if (fObj) {
          roomDepts.add((fObj.department || fObj.branch?.code || 'GENERAL').toUpperCase());
        }
      }

      for (let idx = 0; idx < r.requiredInvigilators; idx += 1) {
        if (slots[idx]) continue;

        const candidates = availablePool.filter((f) => !usedFaculty.has(f.id));
        if (candidates.length === 0) {
          stillMissing += 1;
          continue;
        }

        // Rank candidates:
        // 1. Prefer department NOT matching exam's subject/branch codes
        // 2. Prefer department NOT already present in this room
        // 3. Prefer least-used department overall
        candidates.sort((a, b) => {
          const deptA = (a.department || a.branch?.code || 'GENERAL').toUpperCase();
          const deptB = (b.department || b.branch?.code || 'GENERAL').toUpperCase();
          const matchA = examBranchCodes.has(deptA) ? 1 : 0;
          const matchB = examBranchCodes.has(deptB) ? 1 : 0;
          if (matchA !== matchB) return matchA - matchB;

          const inRoomA = roomDepts.has(deptA) ? 1 : 0;
          const inRoomB = roomDepts.has(deptB) ? 1 : 0;
          if (inRoomA !== inRoomB) return inRoomA - inRoomB;

          return (deptUseCount.get(deptA) ?? 0) - (deptUseCount.get(deptB) ?? 0);
        });

        const pick = candidates[0];
        const pickDept = (pick.department || pick.branch?.code || 'GENERAL').toUpperCase();
        slots[idx] = pick.id;
        usedFaculty.add(pick.id);
        roomDepts.add(pickDept);
        deptUseCount.set(pickDept, (deptUseCount.get(pickDept) ?? 0) + 1);
      }
    }

    setInvigilatorsMap(next);
    if (stillMissing > 0) {
      setSaveMessage(null);
      setSaveError(
        `Assigned as many free faculty as available, but ${stillMissing} invigilator slot(s) could not be filled due to insufficient free faculty.`
      );
    } else {
      setSaveError(null);
      setSaveMessage(
        'Auto-assigned invigilators across all required slots (spreading departments and avoiding subject-matching departments where possible). Click Save Rooms & Priority to persist.'
      );
    }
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

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold text-slate-900">{exam.name}</h1>
            <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700">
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
          <h2 className="font-semibold text-slate-900 text-sm">Exam Groups &amp; Student Eligibility</h2>
          <button
            type="button"
            onClick={() => setShowRegNos((v) => !v)}
            className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:text-emerald-900"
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

      {/* Room Selection & Multi-Invigilator Assignment */}
      <section className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-semibold text-slate-900 text-sm">
              Room Selection, Capacity &amp; Invigilator Assignment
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

        {/* Invigilator Summary Bar */}
        <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-3 text-slate-700">
            <span>
              Selected rooms: <strong className="text-slate-900">{sortedPreviewRooms.length}</strong>
            </span>
            <span className="text-slate-300">|</span>
            <span>
              Invigilators required:{' '}
              <strong className="text-slate-900">{totalInvigilatorsRequired}</strong>
            </span>
            <span className="text-slate-300">|</span>
            <span>
              Assigned:{' '}
              <strong className="text-emerald-700">{totalInvigilatorsAssigned}</strong>
            </span>
            <span className="text-slate-300">|</span>
            <span>
              Pending:{' '}
              <strong className={totalInvigilatorsPending > 0 ? 'text-amber-700' : 'text-emerald-700'}>
                {totalInvigilatorsPending}
              </strong>
            </span>
          </div>
          {canManage && facultyShortage > 0 && (
            <span className="inline-flex items-center gap-1 rounded-md bg-amber-100 px-2.5 py-1 font-semibold text-amber-900">
              <AlertTriangle className="h-3.5 w-3.5" />
              Only {freeActiveFacultyCount} free faculty available ({facultyShortage} short of required {totalInvigilatorsRequired})
            </span>
          )}
        </div>

        {hasInvigilatorConflicts && (
          <div className="mx-4 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-800">
            <div className="flex items-center gap-2 font-semibold">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              Invigilator conflict detected: each faculty member can only supervise one room per exam date &amp; session (and cannot occupy two slots in the same room).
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
                <th className="px-4 py-3 min-w-[290px]">Invigilators</th>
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

                const rawSlots = invigilatorsMap[room.id] ?? [];
                const displaySlots = isChecked
                  ? padSlotsToMin(rawSlots, room.requiredInvigilators)
                  : [];
                const assignedCount = displaySlots.filter(Boolean).length;
                const missingInvCount = isChecked
                  ? Math.max(0, room.requiredInvigilators - assignedCount)
                  : 0;
                const maxAllowed = room.maxInvigilators ?? MAX_INVIGILATORS_PER_ROOM;
                const hasExcessOverRequired =
                  isChecked &&
                  room.seatedCount !== null &&
                  assignedCount > room.requiredInvigilators &&
                  room.requiredInvigilators < rawSlots.filter(Boolean).length;

                return (
                  <tr
                    key={room.id}
                    className={
                      room.hasBlockingConflict || roomInvConflicts.length > 0
                        ? 'bg-red-50/50'
                        : isChecked
                        ? 'bg-emerald-50/30'
                        : ''
                    }
                  >
                    <td className="px-4 py-2.5 align-top">
                      <input
                        type="checkbox"
                        disabled={!canManage || room.hasBlockingConflict}
                        checked={isChecked}
                        onChange={() => toggleRoom(room.id)}
                        className="mt-1 rounded border-slate-300 text-emerald-600 disabled:opacity-40"
                      />
                    </td>
                    <td className="px-4 py-2.5 align-top font-semibold text-slate-900">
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
                    <td className="px-4 py-2.5 align-top text-slate-600">
                      {room.building}, F{room.floor}
                    </td>
                    <td className="px-4 py-2.5 align-top">{room.physicalCapacity}</td>
                    <td className="px-4 py-2.5 align-top font-semibold text-emerald-700">
                      {room.effectiveCapacity}{' '}
                      <span className="text-xs font-normal text-slate-500">
                        ({room.effectivePerBench}/bench)
                      </span>
                      {room.seatedCount !== null && (
                        <p className="text-[11px] font-normal text-slate-500">
                          Seated: {room.seatedCount} (max {room.actualMaxPerBench}/bench)
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-2.5 align-top">
                      {!isChecked ? (
                        <span className="text-xs text-slate-400">Select room to assign</span>
                      ) : (
                        <div className="space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <span
                              className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                                missingInvCount > 0
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-emerald-100 text-emerald-800'
                              }`}
                            >
                              Invigilators {assignedCount}/{room.requiredInvigilators} assigned
                            </span>
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                              {room.requiredReason}
                            </span>
                          </div>

                          {hasExcessOverRequired && canManage && (
                            <div className="flex items-center justify-between gap-2 rounded bg-amber-50 border border-amber-200 px-2 py-1 text-[11px] text-amber-900">
                              <span>
                                Required count is now {room.requiredInvigilators} (keeping extra assignments).
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  handleTrimExtraSlots(room.id, room.requiredInvigilators)
                                }
                                className="underline font-semibold whitespace-nowrap"
                              >
                                Trim to {room.requiredInvigilators}
                              </button>
                            </div>
                          )}

                          {displaySlots.map((selectedFacId, slotIdx) => {
                            const slotNo = slotIdx + 1;
                            const isExtraSlot = slotIdx >= room.requiredInvigilators;
                            return (
                              <div key={slotIdx} className="flex items-center gap-1.5">
                                <span className="text-[11px] font-medium text-slate-600 w-28 shrink-0">
                                  {formatInvigilatorSlotLabel(slotNo)}
                                </span>
                                <select
                                  disabled={!canManage}
                                  value={selectedFacId}
                                  onChange={(e) =>
                                    handleSlotChange(room.id, slotIdx, e.target.value)
                                  }
                                  className={`flex-1 min-w-0 rounded border px-2 py-1 text-xs disabled:opacity-40 ${
                                    roomInvConflicts.length > 0 && selectedFacId
                                      ? 'border-red-400 bg-red-50 text-red-900'
                                      : 'border-slate-300 bg-white'
                                  }`}
                                >
                                  <option value="">Unassigned</option>
                                  {facultyQuery.data?.items
                                    .filter((f) => f.isActive || f.id === selectedFacId)
                                    .map((f) => {
                                      const occs = facultyOccurrences.get(f.id) ?? [];
                                      const otherSlot = occs.find(
                                        (o) => !(o.roomId === room.id && o.slotIdx === slotIdx)
                                      );
                                      const externalBooking = busyInvigilators[f.id];
                                      const isDisabled =
                                        Boolean(otherSlot) ||
                                        (Boolean(externalBooking) && f.id !== selectedFacId);
                                      const suffix = otherSlot
                                        ? ` — Already assigned to ${otherSlot.roomName}`
                                        : externalBooking
                                        ? ` — Booked in ${externalBooking.examName} (${externalBooking.roomName})`
                                        : f.department
                                        ? ` (${f.department})`
                                        : '';
                                      return (
                                        <option key={f.id} value={f.id} disabled={isDisabled}>
                                          {f.name}
                                          {suffix}
                                        </option>
                                      );
                                    })}
                                </select>
                                {canManage && isExtraSlot && (
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveSlot(room.id, slotIdx)}
                                    title="Remove extra invigilator slot"
                                    className="p-1 text-slate-400 hover:text-red-600 rounded"
                                  >
                                    <X className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                            );
                          })}

                          {canManage && displaySlots.length < maxAllowed && (
                            <button
                              type="button"
                              onClick={() => handleAddSlot(room.id)}
                              className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 hover:text-emerald-900"
                            >
                              <Plus className="h-3 w-3" />
                              Add invigilator (max {maxAllowed})
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2.5 align-top text-xs space-y-1">
                      {allRoomConflicts.map((c, i) => (
                        <p key={i} className="text-red-700 font-medium">
                          {c}
                        </p>
                      ))}
                      {isChecked && allRoomConflicts.length === 0 && missingInvCount > 0 && (
                        <p className="text-amber-700 font-medium">
                          Needs {missingInvCount} more invigilator{missingInvCount > 1 ? 's' : ''}
                        </p>
                      )}
                      {isChecked && allRoomConflicts.length === 0 && missingInvCount === 0 && (
                        <p className="text-emerald-700 font-medium">Invigilators complete</p>
                      )}
                      {room.warnings.map((w, i) => (
                        <p key={i} className="text-amber-700">
                          {w}
                        </p>
                      ))}
                      {!isChecked && allRoomConflicts.length === 0 && room.warnings.length === 0 && (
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
        <h2 className="font-semibold text-slate-900 text-sm">Priority &amp; Seating Direction</h2>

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
                  <span className="font-bold text-emerald-700">#{idx + 1}</span>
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
                        className="p-0.5 text-slate-500 hover:text-emerald-700 disabled:opacity-30"
                        title="Move earlier"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === sortedPreviewRooms.length - 1}
                        onClick={() => moveCustomRoom(idx, 1)}
                        className="p-0.5 text-slate-500 hover:text-emerald-700 disabled:opacity-30"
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
          <SeatingPatternSelector
            preview={patternPreviewQuery.data}
            loading={patternPreviewQuery.isFetching}
            selectedPatternId={selectedPatternId}
            onSelectPattern={setSelectedPatternId}
            seed={patternSeed}
            onSeedChange={setPatternSeed}
            onRegenerateSeed={() =>
              setPatternSeed(`seed-${Math.floor(100000 + Math.random() * 900000)}`)
            }
            alternateColumnBlocks={alternateColumnBlocks}
            onAlternateColumnBlocksChange={setAlternateColumnBlocks}
            regNoGapEnabled={regNoGapEnabled}
            onRegNoGapEnabledChange={setRegNoGapEnabled}
            regNoGapThreshold={regNoGapThreshold}
            onRegNoGapThresholdChange={setRegNoGapThreshold}
            regNoMinSeatDistance={regNoMinSeatDistance}
            onRegNoMinSeatDistanceChange={setRegNoMinSeatDistance}
            subjectLabels={Array.from(new Set(groups.map((g) => g.subjectCode)))}
            disabled={!canManage}
          />
        )}

        {canManage && (
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200">
            <button
              type="button"
              disabled={saveRoomsMut.isPending || hasInvigilatorConflicts}
              onClick={() => saveRoomsMut.mutate()}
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
                  ? `Generate seating plan with ${selectedPatternRow?.name ?? 'selected pattern'}`
                  : 'Select a seating pattern that fits and resolve any conflicts first'
              }
              className="rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {generateMut.isPending
                ? 'Generating...'
                : selectedPatternRow
                ? `Generate with ${selectedPatternRow.name}`
                : 'Generate Seating Plan'}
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
                  className="rounded-lg bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100"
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
