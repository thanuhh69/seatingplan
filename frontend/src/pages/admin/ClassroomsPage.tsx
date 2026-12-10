import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Edit2, Plus, Trash2, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  createClassroom,
  deleteClassroom,
  fetchClassrooms,
  updateClassroom,
  type ClassroomItem
} from '../../lib/adminApi';
import { ApiError } from '../../lib/api';
import { PaginationBar } from '../../components/PaginationBar';

export function ClassroomsPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const queryClient = useQueryClient();

  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);

  // Form state
  const [name, setName] = useState('');
  const [building, setBuilding] = useState('Main Block');
  const [floor, setFloor] = useState(0);
  const [type, setType] = useState<'NORMAL' | 'DRAWING_HALL'>('NORMAL');
  const [benchesPerColumn, setBenchesPerColumn] = useState<number[]>([6, 5, 7]);
  const [defaultRows, setDefaultRows] = useState<number>(6);
  const [studentsPerBench, setStudentsPerBench] = useState<number>(2);
  const [isAvailable, setIsAvailable] = useState(true);
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const classroomsQuery = useQuery({
    queryKey: ['classrooms', search, page],
    queryFn: () => fetchClassrooms({ search: search || undefined, page, pageSize: 15 })
  });

  const effectiveSpb = type === 'DRAWING_HALL' ? 1 : studentsPerBench;
  const totalBenches = benchesPerColumn.reduce((sum, n) => sum + (Number.isFinite(n) ? n : 0), 0);
  const calculatedCapacity = totalBenches * effectiveSpb;

  function resetForm() {
    setEditingId(null);
    setName('');
    setBuilding('Main Block');
    setFloor(0);
    setType('NORMAL');
    setBenchesPerColumn([6, 5, 7]);
    setStudentsPerBench(2);
    setIsAvailable(true);
    setNotes('');
    setFormError(null);
  }

  function startEdit(room: ClassroomItem) {
    setEditingId(room.id);
    setName(room.name);
    setBuilding(room.building);
    setFloor(room.floor);
    setType(room.type);
    setBenchesPerColumn([...room.benchesPerColumn]);
    setStudentsPerBench(room.studentsPerBench);
    setIsAvailable(room.isAvailable);
    setNotes(room.notes ?? '');
    setFormError(null);
  }

  function handleNumColumnsChange(nextCount: number) {
    const clamped = Math.max(1, Math.min(20, nextCount));
    setBenchesPerColumn((prev) => {
      if (clamped === prev.length) return prev;
      if (clamped < prev.length) return prev.slice(0, clamped);
      return [...prev, ...Array(clamped - prev.length).fill(defaultRows)];
    });
  }

  function applyRowsToAllColumns(rows: number) {
    const clamped = Math.max(1, Math.min(50, rows));
    setDefaultRows(clamped);
    setBenchesPerColumn((prev) => prev.map(() => clamped));
  }

  const createMut = useMutation({
    mutationFn: createClassroom,
    onSuccess: () => {
      resetForm();
      void queryClient.invalidateQueries({ queryKey: ['classrooms'] });
      void queryClient.invalidateQueries({ queryKey: ['overview-stats'] });
    },
    onError: (err) => setFormError(err instanceof ApiError ? err.message : 'Failed to save classroom')
  });

  const updateMut = useMutation({
    mutationFn: ({ id, data }: { id: string; data: Parameters<typeof updateClassroom>[1] }) =>
      updateClassroom(id, data),
    onSuccess: () => {
      resetForm();
      void queryClient.invalidateQueries({ queryKey: ['classrooms'] });
    },
    onError: (err) => setFormError(err instanceof ApiError ? err.message : 'Failed to update classroom')
  });

  const deleteMut = useMutation({
    mutationFn: deleteClassroom,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['classrooms'] });
      void queryClient.invalidateQueries({ queryKey: ['overview-stats'] });
    },
    onError: (err) => setFormError(err instanceof ApiError ? err.message : 'Cannot delete classroom')
  });

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    const payload = {
      name,
      building,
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
        <h1 className="text-2xl font-bold text-slate-900">Classrooms</h1>
        <p className="text-sm text-slate-600 mt-1">
          Configure bench columns independently (e.g., 6, 5, 7). Total benches and capacity update automatically.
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
              {editingId ? `Edit Classroom (${name})` : 'Add Classroom'}
            </h2>
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-700"
              >
                <X className="h-3.5 w-3.5" />
                Cancel edit
              </button>
            )}
          </div>

          {formError && (
            <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              {formError}
            </p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Room Name</label>
              <input
                type="text"
                required
                placeholder="A-101"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Building</label>
              <input
                type="text"
                required
                value={building}
                onChange={(e) => setBuilding(e.target.value)}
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
                onChange={(e) => setFloor(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Room Type</label>
              <select
                value={type}
                onChange={(e) => {
                  const next = e.target.value as 'NORMAL' | 'DRAWING_HALL';
                  setType(next);
                  if (next === 'DRAWING_HALL') {
                    setStudentsPerBench(1);
                  } else if (studentsPerBench === 1) {
                    setStudentsPerBench(2);
                  }
                }}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="NORMAL">Normal Classroom</option>
                <option value="DRAWING_HALL">Drawing Hall (1/bench)</option>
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
                  value="1 (Fixed for Drawing Hall)"
                  className="w-full rounded-lg border border-slate-200 bg-slate-100 px-3 py-2 text-sm text-slate-600"
                />
              ) : (
                <select
                  value={studentsPerBench}
                  onChange={(e) => setStudentsPerBench(Number(e.target.value))}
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
                  <label className="text-xs font-semibold text-slate-700">Number of Columns:</label>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={benchesPerColumn.length}
                    onChange={(e) => handleNumColumnsChange(Number(e.target.value))}
                    className="w-20 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <label className="text-xs font-semibold text-slate-700">
                    Number of Rows (per column):
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={50}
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
                Adjust rows (benches) independently per column if columns have unequal lengths:
              </p>
              <div className="flex flex-wrap gap-3">
                {benchesPerColumn.map((count, idx) => (
                  <div key={idx} className="bg-white border border-slate-200 rounded-lg p-2.5 w-28">
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">
                      Col {idx + 1} Rows
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={50}
                      required
                      value={count}
                      onChange={(e) => {
                        const val = Math.max(1, Number(e.target.value));
                        setBenchesPerColumn((prev) =>
                          prev.map((c, i) => (i === idx ? val : c))
                        );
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
                  gridTemplateColumns: `repeat(${benchesPerColumn.length}, minmax(84px, 1fr))`
                }}
              >
                {benchesPerColumn.map((rows, cIdx) => (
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
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-4 flex-1 min-w-[240px]">
              <label className="inline-flex items-center gap-2 text-sm text-slate-700 shrink-0">
                <input
                  type="checkbox"
                  checked={isAvailable}
                  onChange={(e) => setIsAvailable(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600"
                />
                Available for exams
              </label>
              <input
                type="text"
                placeholder="Optional notes (e.g., Lab restrictions)"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>

            <button
              type="submit"
              disabled={createMut.isPending || updateMut.isPending}
              className="rounded-lg bg-indigo-600 px-5 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {editingId ? 'Update Classroom' : 'Save Classroom'}
            </button>
          </div>
        </form>
      )}

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-slate-200">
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
                  {classroomsQuery.data?.items.map((room) => (
                    <tr key={room.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 font-semibold text-slate-900">{room.name}</td>
                      <td className="px-4 py-3 text-slate-600">
                        {room.building}, Floor {room.floor}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${
                            room.type === 'DRAWING_HALL'
                              ? 'bg-amber-50 text-amber-800'
                              : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {room.type === 'DRAWING_HALL' ? 'Drawing Hall' : 'Normal'}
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
                            onClick={() => deleteMut.mutate(room.id)}
                            className="p-1 text-slate-400 hover:text-red-600 rounded"
                            title="Delete classroom"
                          >
                            <Trash2 className="h-4 w-4 inline" />
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <PaginationBar pagination={classroomsQuery.data?.pagination} onPageChange={setPage} />
          </>
        )}
      </div>
    </div>
  );
}
