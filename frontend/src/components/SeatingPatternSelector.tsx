import { AlertTriangle, CheckCircle2, RefreshCw, ShieldCheck, Star } from 'lucide-react';
import type { PatternPreviewResponse, SeatingPatternId } from '../lib/examApi';

interface SeatingPatternSelectorProps {
  preview: PatternPreviewResponse | undefined;
  loading: boolean;
  selectedPatternId: SeatingPatternId | null;
  onSelectPattern: (id: SeatingPatternId) => void;
  seed: string;
  onSeedChange: (seed: string) => void;
  onRegenerateSeed: () => void;
  alternateColumnBlocks: boolean;
  onAlternateColumnBlocksChange: (val: boolean) => void;
  regNoGapEnabled: boolean;
  onRegNoGapEnabledChange: (val: boolean) => void;
  regNoGapThreshold: number;
  onRegNoGapThresholdChange: (val: number) => void;
  regNoMinSeatDistance: number;
  onRegNoMinSeatDistanceChange: (val: number) => void;
  subjectLabels: string[];
  disabled?: boolean;
}

const SUBJECT_PALETTE = [
  'bg-emerald-500 text-white border-emerald-700',
  'bg-sky-500 text-white border-sky-700',
  'bg-amber-500 text-white border-amber-700',
  'bg-violet-500 text-white border-violet-700'
];

function buildMiniPreviewGrid(
  patternId: SeatingPatternId | null,
  labels: string[],
  alternateBlocks: boolean
): Array<Array<{ label: string; colorIdx: number } | null>> {
  const subjects =
    labels.length >= 3
      ? labels.slice(0, 3)
      : labels.length === 2
      ? [labels[0], labels[1], labels[0]]
      : labels.length === 1
      ? [labels[0], labels[0], labels[0]]
      : ['SUB-A', 'SUB-B', 'SUB-C'];

  const rows = 4;
  const cols = 3;
  const grid: Array<Array<{ label: string; colorIdx: number } | null>> = [];

  for (let r = 0; r < rows; r += 1) {
    const rowCells: Array<{ label: string; colorIdx: number } | null> = [];
    for (let c = 0; c < cols; c += 1) {
      if (patternId === 'CHECKERBOARD') {
        if ((r + c) % 2 !== 0) {
          rowCells.push(null);
        } else {
          const idx = (r + c) % subjects.length;
          rowCells.push({ label: subjects[idx], colorIdx: idx % SUBJECT_PALETTE.length });
        }
      } else if (patternId === 'ALTERNATE_BENCH') {
        if (r % 2 !== 0) {
          rowCells.push(null);
        } else {
          const idx = c % subjects.length;
          rowCells.push({ label: subjects[idx], colorIdx: idx % SUBJECT_PALETTE.length });
        }
      } else if (patternId === 'REVERSE_DIAGONAL') {
        const idx = alternateBlocks && r >= 2
          ? (((c - r) % subjects.length) + subjects.length) % subjects.length
          : (c + r) % subjects.length;
        rowCells.push({ label: subjects[idx], colorIdx: idx % SUBJECT_PALETTE.length });
      } else if (patternId === 'RANDOMIZED_CONSTRAINED') {
        // Deterministic conflict-free sample preview
        const perm = [
          [0, 1, 2],
          [2, 0, 1],
          [1, 2, 0],
          [0, 1, 2]
        ];
        const idx = perm[r][c] % subjects.length;
        rowCells.push({ label: subjects[idx], colorIdx: idx % SUBJECT_PALETTE.length });
      } else {
        // DIAGONAL & MIXED_YEAR_DIAGONAL: A B C / C A B / B C A
        const idx = (((c - r) % subjects.length) + subjects.length) % subjects.length;
        rowCells.push({ label: subjects[idx], colorIdx: idx % SUBJECT_PALETTE.length });
      }
    }
    grid.push(rowCells);
  }
  return grid;
}

export function SeatingPatternSelector({
  preview,
  loading,
  selectedPatternId,
  onSelectPattern,
  seed,
  onSeedChange,
  onRegenerateSeed,
  alternateColumnBlocks,
  onAlternateColumnBlocksChange,
  regNoGapEnabled,
  onRegNoGapEnabledChange,
  regNoGapThreshold,
  onRegNoGapThresholdChange,
  regNoMinSeatDistance,
  onRegNoMinSeatDistanceChange,
  subjectLabels,
  disabled = false
}: SeatingPatternSelectorProps) {
  const activeRow = preview?.patterns.find((p) => p.patternId === selectedPatternId) ?? null;
  const fallbackRecommendedName =
    preview?.patterns.find((p) => p.patternId === preview.recommendedPatternId)?.name ?? 'Diagonal';
  const previewGrid = buildMiniPreviewGrid(selectedPatternId, subjectLabels, alternateColumnBlocks);

  return (
    <section className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
      <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-600" />
            <h2 className="font-semibold text-slate-900 text-sm">
              Choose Seating Pattern (Anti-Copy Comparison)
            </h2>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Compare usable seats, benches, rooms, and invigilators required before generating the seating plan.
          </p>
        </div>
        {loading && (
          <span className="text-xs font-medium text-emerald-700 animate-pulse">
            Recalculating capacity...
          </span>
        )}
      </div>

      {!preview ? (
        <div className="p-6 text-center text-xs text-slate-500">
          {loading
            ? 'Calculating pattern capacities for selected rooms...'
            : 'Select at least one classroom above to compare seating patterns.'}
        </div>
      ) : (
        <div className="p-4 space-y-5">
          {!preview.anyFits && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800 flex items-center gap-2 font-medium">
              <AlertTriangle className="h-4 w-4 shrink-0 text-red-600" />
              None of the seating patterns fit all {preview.totalStudents} eligible student(s) in the currently selected rooms. Add more classrooms above to unlock generation.
            </div>
          )}

          {/* Comparison Table */}
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200 uppercase text-slate-500">
                <tr>
                  <th className="px-3 py-2.5">Select</th>
                  <th className="px-3 py-2.5 min-w-[180px]">Pattern</th>
                  <th className="px-3 py-2.5">Copy Resistance</th>
                  <th className="px-3 py-2.5">Max / Bench</th>
                  <th className="px-3 py-2.5">Benches Used</th>
                  <th className="px-3 py-2.5">Seats Used / Usable</th>
                  <th className="px-3 py-2.5">Rooms Needed</th>
                  <th className="px-3 py-2.5">Spare Seats</th>
                  <th className="px-3 py-2.5">Invigilators</th>
                  <th className="px-3 py-2.5 min-w-[165px]">Fit Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {preview.patterns.map((p) => {
                  const isRecommended = preview.recommendedPatternId === p.patternId;
                  const canSelect = p.available && p.fitStatus !== 'SHORT' && !disabled;
                  const isSelected = selectedPatternId === p.patternId;

                  return (
                    <tr
                      key={p.patternId}
                      onClick={() => {
                        if (canSelect) onSelectPattern(p.patternId);
                      }}
                      className={`transition-colors ${
                        !p.available || p.fitStatus === 'SHORT'
                          ? 'bg-red-50/40 text-slate-500'
                          : isSelected
                          ? 'bg-emerald-50/70 cursor-pointer'
                          : 'hover:bg-slate-50 cursor-pointer'
                      }`}
                    >
                      <td className="px-3 py-2.5 align-top">
                        <input
                          type="radio"
                          name="seating-pattern"
                          checked={isSelected}
                          disabled={!canSelect}
                          onChange={() => onSelectPattern(p.patternId)}
                          className="mt-0.5 text-emerald-600 border-slate-300 disabled:opacity-40"
                        />
                      </td>
                      <td className="px-3 py-2.5 align-top">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-slate-900">{p.name}</span>
                          {isRecommended && (
                            <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">
                              Recommended
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                          {p.description}
                        </p>
                        {p.warnings.map((w, i) => (
                          <p key={i} className="text-[11px] text-amber-700 mt-0.5 font-medium">
                            ⚠ {w}
                          </p>
                        ))}
                      </td>
                      <td className="px-3 py-2.5 align-top whitespace-nowrap">
                        <div className="inline-flex items-center gap-0.5" title={`${p.copyResistance}/5`}>
                          {Array.from({ length: 5 }, (_, idx) => (
                            <Star
                              key={idx}
                              className={`h-3.5 w-3.5 ${
                                idx < p.copyResistance
                                  ? 'fill-emerald-500 text-emerald-500'
                                  : 'text-slate-300'
                              }`}
                            />
                          ))}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 align-top font-semibold text-slate-800">
                        {p.maxStudentsPerBench || '—'}
                      </td>
                      <td className="px-3 py-2.5 align-top">{p.benchesUsed}</td>
                      <td className="px-3 py-2.5 align-top whitespace-nowrap">
                        <strong>{p.seatsUsed}</strong> / {p.totalUsableSeats}
                      </td>
                      <td className="px-3 py-2.5 align-top whitespace-nowrap">
                        {p.roomsNeeded} / {p.selectedRoomsCount}
                      </td>
                      <td
                        className={`px-3 py-2.5 align-top font-semibold ${
                          p.spareSeats < 0
                            ? 'text-red-700'
                            : p.fitStatus === 'TIGHT'
                            ? 'text-amber-700'
                            : 'text-emerald-700'
                        }`}
                      >
                        {p.spareSeats}
                      </td>
                      <td className="px-3 py-2.5 align-top font-semibold text-slate-800">
                        {p.estimatedInvigilators}
                      </td>
                      <td className="px-3 py-2.5 align-top">
                        {!p.available ? (
                          <span className="text-[11px] font-medium text-slate-500">
                            {p.unavailableReason}
                          </span>
                        ) : p.fitStatus === 'SHORT' ? (
                          <div className="space-y-0.5">
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-100 text-red-700 font-semibold">
                              {p.fitMessage}
                            </span>
                            <p className="text-[11px] text-red-700">
                              Add {p.extraRoomsNeeded} more room{p.extraRoomsNeeded > 1 ? 's' : ''} or choose{' '}
                              {fallbackRecommendedName}
                            </p>
                          </div>
                        ) : p.fitStatus === 'TIGHT' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-semibold">
                            {p.fitMessage}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-semibold">
                            <CheckCircle2 className="h-3 w-3" />
                            Fits
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mini 4x3 Preview Grid + Pattern Options (Seed / Reg-no Gap) */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
            {/* 4x3 Sample Mini Grid */}
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-slate-800">
                  Live 4×3 Sample Preview — {activeRow?.name ?? 'Select a pattern'}
                </p>
                <span className="text-[10px] uppercase tracking-wider text-slate-500">
                  Front / Blackboard ↑
                </span>
              </div>
              <div className="space-y-1.5">
                {previewGrid.map((row, rIdx) => (
                  <div key={rIdx} className="grid grid-cols-3 gap-1.5">
                    {row.map((cell, cIdx) => (
                      <div
                        key={cIdx}
                        className={`rounded-md border px-2 py-1.5 text-center font-mono text-[11px] font-bold ${
                          cell
                            ? SUBJECT_PALETTE[cell.colorIdx]
                            : 'bg-slate-200/80 border-slate-300 text-slate-400'
                        }`}
                      >
                        {cell ? cell.label : 'Empty'}
                      </div>
                    ))}
                  </div>
                ))}
              </div>
              <p className="text-[11px] text-slate-500">
                Greyed cells indicate intentionally empty seats (Checkerboard / Alternate Bench).
              </p>
            </div>

            {/* Reg-no Gap Rule & Pattern-specific Options */}
            <div className="rounded-lg border border-slate-200 p-4 space-y-3.5">
              <p className="text-xs font-semibold text-slate-800">
                Additional Anti-Copy Options
              </p>

              {/* Reg-no gap toggle */}
              <div className="space-y-2">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800">
                  <input
                    type="checkbox"
                    disabled={disabled}
                    checked={regNoGapEnabled}
                    onChange={(e) => onRegNoGapEnabledChange(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-600"
                  />
                  Enable Reg-no Gap Rule (works with any pattern)
                </label>
                {regNoGapEnabled && (
                  <div className="grid grid-cols-2 gap-3 pl-6">
                    <div>
                      <label className="block text-[11px] text-slate-600 mb-1">
                        Reg-no difference ≤
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={200}
                        disabled={disabled}
                        value={regNoGapThreshold}
                        onChange={(e) =>
                          onRegNoGapThresholdChange(Math.max(1, Number(e.target.value) || 10))
                        }
                        className="w-full rounded border border-slate-300 px-2.5 py-1 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-600 mb-1">
                        Min seat distance (N)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={20}
                        disabled={disabled}
                        value={regNoMinSeatDistance}
                        onChange={(e) =>
                          onRegNoMinSeatDistanceChange(Math.max(1, Number(e.target.value) || 3))
                        }
                        className="w-full rounded border border-slate-300 px-2.5 py-1 text-xs"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Reverse Diagonal option */}
              {selectedPatternId === 'REVERSE_DIAGONAL' && (
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 pt-1 border-t border-slate-100">
                  <input
                    type="checkbox"
                    disabled={disabled}
                    checked={alternateColumnBlocks}
                    onChange={(e) => onAlternateColumnBlocksChange(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-600"
                  />
                  Alternate diagonal direction per column block
                </label>
              )}

              {/* Seed field for Randomized pattern */}
              {selectedPatternId === 'RANDOMIZED_CONSTRAINED' && (
                <div className="space-y-1.5 pt-1 border-t border-slate-100">
                  <label className="block text-xs font-medium text-slate-700">
                    Randomization Seed (saved with plan for reproducible auditing)
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      disabled={disabled}
                      value={seed}
                      onChange={(e) => onSeedChange(e.target.value)}
                      placeholder="e.g. exam-2026-4821"
                      className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-mono"
                    />
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={onRegenerateSeed}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      New Seed
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
