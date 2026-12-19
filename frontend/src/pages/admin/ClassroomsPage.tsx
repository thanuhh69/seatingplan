import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Edit2, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  createClassroom,
  deleteClassroom,
  fetchClassrooms,
  updateClassroom,
  type ClassroomItem,
  type ClassroomTypeValue
} from '../../lib/adminApi';
import { formatApiError } from '../../lib/api';
import { PaginationBar } from '../../components/PaginationBar';
import { usePersistentState } from '../../hooks/usePersistentState';
import { ConfirmDialog } from '../../components/ConfirmDialog';

interface ClassroomDraft {
  editingId: string | null;
  name: string;
  building: string;
  floor: number;
  type: ClassroomTypeValue;
  benchesPerColumn: number[];
  defaultRows: number;
  studentsPerBench: number;
  isAvailable: boolean;
  notes: string;
}

const INITIAL_DRAFT: ClassroomDraft = {
  editingId: null,
  name: '',
  building: 'Main Block',
  floor: 0,
  type: 'NORMAL',
  benchesPerColumn: [6, 5, 7],
  defaultRows: 6,
  studentsPerBench: 2,
  isAvailable: true,
  notes: ''
};

function roomTypeBadge(type: ClassroomTypeValue): { label: string; cls: string } {
  if (type === 'DRAWING_HALL') {
    return { label: 'Drawing Hall', cls: 'bg-amber-50 text-amber-800 border border-amber-200' };
  }
  if (type === 'SEMINAR_HALL') {
    return { label: 'Seminar Hall', cls: 'bg-purple-50 text-purple-800 border border-purple-200' };
  }
  return { label: 'Normal Classroom', cls: 'bg-slate-100 text-slate-700 border border-slate-200' };
}

export function ClassroomsPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const queryClient = useQueryClient();

  const [page, setPage] = useState(1);
  const [search, setSearch] = usePersistentState('classrooms_search', '');
  const [filterType, setFilterType] = usePersistentState<string>('classrooms_filter_type', '');
  const [draft, setDraft, resetDraft] = usePersistentState<ClassroomDraft>(
    'classrooms_form_draft',
    INITIAL_DRAFT
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [pendingDeleteRoom, setPendingDeleteRoom] = useState<ClassroomItem | null>(null);

  const {
    editingId,
    name,
    building,
    floor,
    type,
    benchesPerColumn,
    defaultRows,
    studentsPerBench,
    isAvailable,
    notes
  } = draft;

  const patchDraft = (patch: Partial<ClassroomDraft>) =>
    setDraft((prev) => ({ ...prev, ...patch }));

  const classroomsQuery = useQuery({
    queryKey: ['classrooms', search, filterType, page],
    queryFn: () =>
      fetchClassrooms({
        search: search || undefined,
        type: (filterType as ClassroomTypeValue) || undefined,
        page,
        pageSize: 15
      })
  });

  const effectiveSpb = type === 'DRAWING_HALL' ? 1 : studentsPerBench;
  const totalBenches = benchesPerColumn.reduce((sum, n) => sum + (Number.isFinite(n) ? n : 0), 0);
  const calculatedCapacity = totalBenches * effectiveSpb;

  function startEdit(room: ClassroomItem) {
    setDraft({
      editingId: room.id,
      name: room.name,
      building: room.building,
      floor: room.floor,
      type: room.type,
      benchesPerColumn: [...room.benchesPerColumn],
      defaultRows: room.benchesPerColumn[0] ?? 6,
      studentsPerBench: room.studentsPerBench,
      isAvailable: room.isAvailable,
      notes: room.notes ?? ''
    });
    setFormError(null);
  }

  function handleTypeChange(next: ClassroomTypeValue) {
    if (next === 'DRAWING_HALL') {
      patchDraft({ type: next, studentsPerBench: 1 });
    } else if (next === 'SEMINAR_HALL') {
      patchDraft({
        type: next,
        studentsPerBench: studentsPerBench < 2 ? 3 : studentsPerBench,
        benchesPerColumn:
          benchesPerColumn.length < 5 ? [10, 10, 10, 10, 10, 10] : benchesPerColumn,
        defaultRows: benchesPerColumn.length < 5 ? 10 : defaultRows
      });
    } else {
      patchDraft({
        type: next,
        studentsPerBench: studentsPerBench === 2 || studentsPerBench === 3 ? studentsPerBench : 2
      });
    }
  }

  function handleNumColumnsChange(nextCount: number) {
    const clamped = Math.max(1, Math.min(40, nextCount));
    setDraft((prev) => {
      if (clamped === prev.benchesPerColumn.length) return prev;
      const nextCols =
        clamped < prev.benchesPerColumn.length
          ? prev.benchesPerColumn.slice(0, clamped)
          : [
              ...prev.benchesPerColumn,
              ...Array(clamped - prev.benchesPerColumn.length).fill(prev.defaultRows)
            ];
      return { ...prev, benchesPerColumn: nextCols };
    });
  }

  function applyRowsToAllColumns(rows: number) {
    const clamped = Math.max(1, Math.min(100, rows));
    setDraft((prev) => ({
      ...prev,
      defaultRows: clamped,
      benchesPerColumn: prev.benchesPerColumn.map(() => clamped)
    }));
  }

  const createMut = useMutation({
    mutationFn: createClassroom,
    onSuccess: () => {
      resetDraft();
      setFormError(null);
      void queryClient.invalidateQueries({ queryKey: ['classrooms'] });
      void queryClient.invalidateQueries({ queryKey: ['overview-stats'] });
    },
    onError: (err) => setFormError(formatApiError(err, 'Failed to save classroom'))
  });

  const updateMut = useMutation({
    mutationFn: ({ id, data }: { id: string; data: Parameters<typeof updateClassroom>[1] }) =>
      updateClassroom(id, data),
    onSuccess: () => {
      resetDraft();
      setFormError(null);
      void queryClient.invalidateQueries({ queryKey: ['classrooms'] });
    },
    onError: (err) => setFormError(formatApiError(err, 'Failed to update classroom'))
  });

  const deleteMut = useMutation({
    mutationFn: deleteClassroom,
    onSuccess: () => {
      setPendingDeleteRoom(null);
      setFormError(null);
      void queryClient.invalidateQueries({ queryKey: ['classrooms'] });
      void queryClient.invalidateQueries({ queryKey: ['overview-stats'] });
    },
    onError: (err) => {
      setPendingDeleteRoom(null);
      setFormError(formatApiError(err, 'Cannot delete classroom'));
    }
  });

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    const payload = {
      name: name.trim(),
      building: building.trim(),
      floor,
      type,
      benchesPerColumn,
      studentsPerBench: effectiveSpb,
      isAvailable,
      notes: notes.trim() || undefined
    };

    if (editingId) {
      updateMut.mutate({ id: editingId, data: payload });
    } else {
      createMut.mutate(payload);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Classrooms &amp; Examination Halls</h1>
        <p className="text-sm text-slate-600 mt-1">
          Configure Normal Classrooms, Drawing Halls, and large Seminar Halls with independent column and bench counts.
        </p>
      </div>

      {isAdmin && (
        <form
          onSubmit={handleSubmit}
          className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Plus className="h-4 w-4 text-indigo-600" />
              {editingId ? `Edit Room (${name})` : 'Add Classroom / Hall'}
            </h2>
            <button
              type="button"
              onClick={() => {
                resetDraft();
                setFormError(null);
              }}
              className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-700"
            >
              {editingId ? <X className="h-3.5 w-3.5" /> : <RotateCcw className="h-3.5 w-3.5" />}
              {editingId ? 'Cancel edit' : 'Reset form'}
            </button>
          </div>

          {formError && (
            <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              {formError}
            </p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Room / Hall Name</label>
              <input
                type="text"
                required
                placeholder="A-101 or Seminar Hall 1"
                value={name}
                onChange={(e) => patchDraft({ name: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Building</label>
              <input
                type="text"
                required
                value={building}
                onChange={(e) => patchDraft({ building: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Floor (0 = Ground)</label>
              <input
                type="number"
                required
                min={-2}
                max={30}
                value={floor}
                onChange={(e) => patchDraft({ floor: Number(e.target.value) })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Hall Type</label>
              <select
                value={type}
                onChange={(e) => handleTypeChange(e.target.value as ClassroomTypeValue)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="NORMAL">Normal Classroom</option>
                <option value="DRAWING_HALL">Drawing Hall</option>
                <option value="SEMINAR_HALL">Seminar Hall (Large)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Students / Bench
              </label>
              {type === 'DRAWING_HALL' ? (
                <input
                  type="text"
                  disabled
                  value="1 (Drawing Hall)"
                  className="w-full rounded-lg border border-slate-200 bg-slate-100 px-3 py-2 text-sm text-slate-600"
                />
              ) : type === 'SEMINAR_HALL' ? (
                <select
                  value={studentsPerBench}
                  onChange={(e) => patchDraft({ studentsPerBench: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  {[1, 2, 3, 4, 5, 6].map((n) => (
                    <option key={n} value={n}>
                      {n} per bench
                    </option>
                  ))}
                </select>
              ) : (
                <select
                  value={studentsPerBench}
                  onChange={(e) => patchDraft({ studentsPerBench: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value={2}>2 per bench</option>
                  <option value={3}>3 per bench</option>
                </select>
              )}
            </div>
          </div>

          {/* Independent column & row (benches per column) configuration */}
          <div className="rounded-lg bg-slate-50 border border-slate-200 p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-4">
                <div className="flex items-center gap-2">
                  <label className="text-xs font-semibold text-slate-700">Columns (up to 40):</label>
                  <input
                    type="number"
                    min={1}
                    max={40}
                    value={benchesPerColumn.length}
                    onChange={(e) => handleNumColumnsChange(Number(e.target.value))}
                    className="w-20 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <label className="text-xs font-semibold text-slate-700">
                    Rows / Benches per column (up to 100):
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={defaultRows}
                    onChange={(e) => applyRowsToAllColumns(Number(e.target.value))}
                    className="w-20 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                  />
                </div>
              </div>

              <div className="flex items-center gap-4 text-sm">
                <span className="text-slate-600">
                  Max Rows: <strong className="text-slate-900">{Math.max(...benchesPerColumn)}</strong>
                </span>
                <span className="text-slate-600">
                  Total Benches: <strong className="text-slate-900">{totalBenches}</strong>
                </span>
                <span className="text-slate-600">
                  Physical Capacity:{' '}
                  <strong className="text-indigo-700">{calculatedCapacity} seats</strong>
                </span>
              </div>
            </div>

            <div>
              <p className="text-xs text-slate-500 mb-2">
                Adjust benches independently per column if columns have unequal lengths:
              </p>
              <div className="flex flex-wrap gap-3">
                {benchesPerColumn.map((count, idx) => (
                  <div key={idx} className="bg-white border border-slate-200 rounded-lg p-2.5 w-28">
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">
                      Col {idx + 1} Benches
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      required
                      value={count}
                      onChange={(e) => {
                        const val = Math.max(1, Math.min(100, Number(e.target.value)));
                        setDraft((prev) => ({
                          ...prev,
                          benchesPerColumn: prev.benchesPerColumn.map((c, i) =>
                            i === idx ? val : c
                          )
                        }));
                      }}
                      className="w-full rounded border border-slate-300 px-2 py-1 text-sm font-semibold text-center"
                    />
                  </div>
                ))}
              </div>
            </div>

            {/* Miniature Live Classroom Preview */}
            <div className="rounded-lg bg-white border border-slate-200 p-3 overflow-x-auto">
              <div className="text-center text-[10px] font-bold tracking-widest uppercase text-slate-500 border-b-2 border-slate-300 rounded-b-xl pb-1 mb-3 max-w-xs mx-auto">
                Blackboard / Front of Hall
              </div>
              <div
                className="grid gap-3 min-w-max"
                style={{
                  gridTemplateColumns: `repeat(${Math.min(benchesPerColumn.length, 12)}, minmax(84px, 1fr))`
                }}
              >
                {benchesPerColumn.slice(0, 12).map((rows, cIdx) => (
                  <div key={cIdx} className="space-y-1">
                    <div className="text-[10px] font-semibold text-center text-slate-500">
                      Col {cIdx + 1} ({rows} rows)
                    </div>
                    {Array.from({ length: Math.min(rows, 10) }, (_, rIdx) => (
                      <div
                        key={rIdx}
                        className="flex items-center justify-center gap-1 rounded border border-slate-200 bg-slate-50 px-1.5 py-1"
                      >
                        <span className="text-[9px] font-mono text-slate-400 mr-0.5">
                          R{rIdx + 1}
                        </span>
                        {Array.from({ length: effectiveSpb }, (_, sIdx) => (
                          <span
                            key={sIdx}
                            className="h-3 w-4 rounded-sm bg-indigo-200 border border-indigo-400 inline-block"
                            title={`Col ${cIdx + 1}, Row ${rIdx + 1}, Seat ${sIdx + 1}`}
                          />
                        ))}
                      </div>
                    ))}
                    {rows > 10 && (
                      <div className="text-[10px] text-center text-slate-400">
                        +{rows - 10} more rows
                      </div>
                    )}
                  </div>
                ))}
              </div>
              {benchesPerColumn.length > 12 && (
                <p className="text-[11px] text-center text-slate-500 mt-2">
                  Showing first 12 of {benchesPerColumn.length} columns in preview.
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-4 flex-1 min-w-[240px]">
              <label className="inline-flex items-center gap-2 text-sm text-slate-700 shrink-0">
                <input
                  type="checkbox"
                  checked={isAvailable}
                  onChange={(e) => patchDraft({ isAvailable: e.target.checked })}
                  className="rounded border-slate-300 text-indigo-600"
                />
                Available for exams
              </label>
              <input
                type="text"
                placeholder="Optional notes (e.g., Projector hall, Lab restrictions)"
                value={notes}
                onChange={(e) => patchDraft({ notes: e.target.value })}
                className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>

            <button
              type="submit"
              disabled={createMut.isPending || updateMut.isPending}
              className="rounded-lg bg-indigo-600 px-5 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {editingId ? 'Update Hall' : 'Save Hall'}
            </button>
          </div>
        </form>
      )}

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-wrap gap-3">
          <input
            type="text"
            placeholder="Filter by room name or building..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            className="w-full max-w-sm rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <select
            value={filterType}
            onChange={(e) => {
              setFilterType(e.target.value);
              setPage(1);
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value="">All Hall Types</option>
            <option value="NORMAL">Normal Classroom</option>
            <option value="DRAWING_HALL">Drawing Hall</option>
            <option value="SEMINAR_HALL">Seminar Hall</option>
          </select>
        </div>

        {classroomsQuery.isLoading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading classrooms...</div>
        ) : classroomsQuery.data?.items.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            <Building2 className="h-8 w-8 mx-auto mb-2 text-slate-300" />
            No classrooms configured yet.
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Room</th>
                    <th className="px-4 py-3">Location</th>
                    <th className="px-4 py-3">Type</th>
                    <th className="px-4 py-3">Cols × Rows (Benches)</th>
                    <th className="px-4 py-3">Benches</th>
                    <th className="px-4 py-3">Capacity</th>
                    <th className="px-4 py-3">Status</th>
                    {isAdmin && <th className="px-4 py-3 text-right">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {classroomsQuery.data?.items.map((room) => {
                    const badge = roomTypeBadge(room.type);
                    return (
                      <tr key={room.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3 font-semibold text-slate-900">{room.name}</td>
                        <td className="px-4 py-3 text-slate-600">
                          {room.building}, Floor {room.floor}
                        </td>
                        <td className="px-4 py-3">
                          <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${badge.cls}`}>
                            {badge.label}
                          </span>
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-slate-700">
                          {room.numColumns} cols · Rows [{room.benchesPerColumn.join(', ')}] ×{' '}
                          {room.studentsPerBench}/bench
                        </td>
                        <td className="px-4 py-3 font-medium">{room.totalBenches}</td>
                        <td className="px-4 py-3 font-semibold text-indigo-700">{room.capacity}</td>
                        <td className="px-4 py-3">
                          <span
                            className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${
                              room.isAvailable
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-red-50 text-red-700'
                            }`}
                          >
                            {room.isAvailable ? 'Available' : 'Unavailable'}
                          </span>
                        </td>
                        {isAdmin && (
                          <td className="px-4 py-3 text-right whitespace-nowrap space-x-2">
                            <button
                              type="button"
                              onClick={() => startEdit(room)}
                              className="p-1 text-slate-500 hover:text-indigo-600 rounded"
                              title="Edit classroom"
                            >
                              <Edit2 className="h-4 w-4 inline" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setPendingDeleteRoom(room)}
                              className="p-1 text-slate-400 hover:text-red-600 rounded"
                              title="Delete classroom"
                            >
                              <Trash2 className="h-4 w-4 inline" />
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <PaginationBar pagination={classroomsQuery.data?.pagination} onPageChange={setPage} />
          </>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(pendingDeleteRoom)}
        title={`Delete Classroom ${pendingDeleteRoom?.name ?? ''}?`}
        description={
          pendingDeleteRoom
            ? `Are you sure you want to permanently delete ${pendingDeleteRoom.name} (${pendingDeleteRoom.building}, Floor ${pendingDeleteRoom.floor}, capacity ${pendingDeleteRoom.capacity})? Any exam room links or seat allocations in this room will also be removed.`
            : ''
        }
        confirmLabel="Yes, Delete Classroom"
        busy={deleteMut.isPending}
        onCancel={() => setPendingDeleteRoom(null)}
        onConfirm={() => {
          if (pendingDeleteRoom) {
            deleteMut.mutate(pendingDeleteRoom.id);
          }
        }}
      />
    </div>
  );
}
