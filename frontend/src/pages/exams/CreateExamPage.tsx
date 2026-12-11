import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { AlertTriangle, CheckSquare, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { fetchAcademicYears, fetchBranches, fetchSections } from '../../lib/adminApi';
import { createExam, type ExamSession, type ExamType } from '../../lib/examApi';
import { formatApiError } from '../../lib/api';
import { usePersistentState } from '../../hooks/usePersistentState';

interface GroupDraft {
  branchId: string;
  yearOfStudy: number;
  allSections: boolean;
  sectionIds: string[];
  subjectCode: string;
  subjectName: string;
}

interface CreateExamDraft {
  academicYearId: string;
  name: string;
  type: ExamType;
  date: string;
  session: ExamSession;
  startTime: string;
  endTime: string;
  groups: GroupDraft[];
}

function makeInitialDraft(): CreateExamDraft {
  return {
    academicYearId: '',
    name: '',
    type: 'MID1',
    date: new Date().toISOString().slice(0, 10),
    session: 'FN',
    startTime: '09:30',
    endTime: '12:30',
    groups: [
      {
        branchId: '',
        yearOfStudy: 2,
        allSections: false,
        sectionIds: [],
        subjectCode: '',
        subjectName: ''
      }
    ]
  };
}

export function CreateExamPage() {
  const navigate = useNavigate();

  const [draft, setDraft, resetDraft] = usePersistentState<CreateExamDraft>(
    'create_exam_form',
    makeInitialDraft
  );
  const [formError, setFormError] = useState<string | null>(null);

  const { academicYearId, name, type, date, session, startTime, endTime, groups } = draft;

  const patchDraft = (patch: Partial<CreateExamDraft>) =>
    setDraft((prev) => ({ ...prev, ...patch }));

  const yearsQuery = useQuery({
    queryKey: ['academic-years', 'all'],
    queryFn: () => fetchAcademicYears({ page: 1, pageSize: 50 })
  });

  useEffect(() => {
    if (!academicYearId && yearsQuery.data?.items.length) {
      const active = yearsQuery.data.items.find((y) => y.isActive) ?? yearsQuery.data.items[0];
      patchDraft({ academicYearId: active.id });
    }
  }, [yearsQuery.data, academicYearId]);

  const branchesQuery = useQuery({
    queryKey: ['branches', academicYearId],
    queryFn: () => fetchBranches({ academicYearId, page: 1, pageSize: 200 }),
    enabled: Boolean(academicYearId)
  });

  const sectionsQuery = useQuery({
    queryKey: ['sections', 'year', academicYearId],
    queryFn: () => fetchSections({ academicYearId, page: 1, pageSize: 500 }),
    enabled: Boolean(academicYearId)
  });

  const createMut = useMutation({
    mutationFn: createExam,
    onSuccess: (detail) => {
      resetDraft();
      navigate(`/exams/${detail.exam.id}`);
    },
    onError: (err) => setFormError(formatApiError(err, 'Failed to create exam'))
  });

  const uniqueSubjects = new Set(
    groups.map((g) => g.subjectCode.trim().toUpperCase()).filter(Boolean)
  );
  const detectedMode = uniqueSubjects.size <= 1 ? 'SAME_SUBJECT' : 'DIFFERENT_SUBJECTS';

  function updateGroup(idx: number, patch: Partial<GroupDraft>) {
    setDraft((prev) => ({
      ...prev,
      groups: prev.groups.map((g, i) => (i === idx ? { ...g, ...patch } : g))
    }));
  }

  function handleAcademicYearChange(nextYearId: string) {
    setDraft((prev) => ({
      ...prev,
      academicYearId: nextYearId,
      groups: prev.groups.map((g) => ({
        ...g,
        branchId: '',
        allSections: false,
        sectionIds: []
      }))
    }));
  }

  function toggleAllSections(idx: number, matchingSectionIds: string[]) {
    setDraft((prev) => ({
      ...prev,
      groups: prev.groups.map((g, i) => {
        if (i !== idx) return g;
        const nextAll = !g.allSections;
        return {
          ...g,
          allSections: nextAll,
          sectionIds: nextAll ? [...matchingSectionIds] : []
        };
      })
    }));
  }

  function toggleSection(idx: number, sectionId: string, matchingSectionIds: string[]) {
    setDraft((prev) => ({
      ...prev,
      groups: prev.groups.map((g, i) => {
        if (i !== idx) return g;
        const exists = g.sectionIds.includes(sectionId);
        const nextIds = exists
          ? g.sectionIds.filter((s) => s !== sectionId)
          : [...g.sectionIds, sectionId];
        const isAllSelected =
          matchingSectionIds.length > 0 &&
          matchingSectionIds.every((id) => nextIds.includes(id));
        return {
          ...g,
          sectionIds: nextIds,
          allSections: isAllSelected
        };
      })
    }));
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);

    if (!academicYearId) {
      setFormError('Please select an Academic Year.');
      return;
    }
    if (name.trim().length < 3) {
      setFormError('Exam Name must be at least 3 characters.');
      return;
    }
    const normStart = startTime.slice(0, 5);
    const normEnd = endTime.slice(0, 5);
    if (normEnd <= normStart) {
      setFormError('End Time must be later than Start Time.');
      return;
    }

    const allSectionsList = sectionsQuery.data?.items ?? [];
    const normalizedGroups = [];

    for (let i = 0; i < groups.length; i++) {
      const grp = groups[i];
      if (!grp.branchId) {
        setFormError(`Group #${i + 1}: Please select a Branch.`);
        return;
      }
      if (grp.subjectCode.trim().length < 2) {
        setFormError(`Group #${i + 1}: Subject Code must be at least 2 characters.`);
        return;
      }
      if (grp.subjectName.trim().length < 2) {
        setFormError(`Group #${i + 1}: Subject Name must be at least 2 characters.`);
        return;
      }
      const matching = allSectionsList.filter(
        (s) => s.branchId === grp.branchId && s.yearOfStudy === grp.yearOfStudy
      );
      const validMatchingIds = new Set(matching.map((s) => s.id));
      const resolvedIds = grp.allSections
        ? matching.map((s) => s.id)
        : grp.sectionIds.filter((id) => validMatchingIds.has(id));

      if (resolvedIds.length === 0) {
        setFormError(
          `Group #${i + 1}: Select at least one section (or click "All Sections").`
        );
        return;
      }

      normalizedGroups.push({
        branchId: grp.branchId,
        yearOfStudy: grp.yearOfStudy,
        allSections: grp.allSections,
        sectionIds: resolvedIds,
        subjectCode: grp.subjectCode.trim(),
        subjectName: grp.subjectName.trim()
      });
    }

    createMut.mutate({
      academicYearId,
      name: name.trim(),
      type,
      date,
      session,
      startTime: normStart,
      endTime: normEnd,
      groups: normalizedGroups
    });
  }

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Create Examination</h1>
          <p className="text-sm text-slate-600 mt-1">
            Combine one or more student groups (including mixed years). Draft values are automatically preserved while you navigate to other sections.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            resetDraft();
            setFormError(null);
          }}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Reset Draft
        </button>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        {formError && (
          <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{formError}</span>
          </div>
        )}

        {sectionsQuery.isError && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
            Could not load sections: {formatApiError(sectionsQuery.error, 'Section lookup failed')}
          </div>
        )}

        <section className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-4">
          <h2 className="font-semibold text-slate-900 text-sm">Exam Schedule</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Exam Name</label>
              <input
                type="text"
                required
                placeholder="B.Tech Mid-1 Examination — Nov 2026"
                value={name}
                onChange={(e) => patchDraft({ name: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Academic Year</label>
              <select
                required
                value={academicYearId}
                onChange={(e) => handleAcademicYearChange(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {yearsQuery.data?.items.map((y) => (
                  <option key={y.id} value={y.id}>
                    {y.name} {y.isActive ? '(Active)' : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Exam Type</label>
              <select
                value={type}
                onChange={(e) => patchDraft({ type: e.target.value as ExamType })}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="MID1">Mid-1</option>
                <option value="MID2">Mid-2</option>
                <option value="SEMESTER">Semester</option>
                <option value="SUPPLEMENTARY">Supplementary</option>
                <option value="OTHER">Other</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Date</label>
              <input
                type="date"
                required
                value={date}
                onChange={(e) => patchDraft({ date: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Session</label>
              <select
                value={session}
                onChange={(e) => patchDraft({ session: e.target.value as ExamSession })}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="FN">Forenoon (FN)</option>
                <option value="AN">Afternoon (AN)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Start Time</label>
              <input
                type="time"
                required
                value={startTime}
                onChange={(e) => patchDraft({ startTime: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">End Time</label>
              <input
                type="time"
                required
                value={endTime}
                onChange={(e) => patchDraft({ endTime: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>
        </section>

        <section className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-semibold text-slate-900 text-sm">Exam Groups (Mixed Years Supported)</h2>
              <p className="text-xs text-slate-500">
                Detected mode:{' '}
                <strong className="text-indigo-700">
                  {detectedMode === 'SAME_SUBJECT'
                    ? 'SAME_SUBJECT (2 students per bench)'
                    : 'DIFFERENT_SUBJECTS (up to 3 alternating students per bench)'}
                </strong>
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                setDraft((prev) => ({
                  ...prev,
                  groups: [
                    ...prev.groups,
                    {
                      branchId: '',
                      yearOfStudy: 3,
                      allSections: false,
                      sectionIds: [],
                      subjectCode: '',
                      subjectName: ''
                    }
                  ]
                }))
              }
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Group
            </button>
          </div>

          <div className="space-y-4">
            {groups.map((grp, idx) => {
              const matchingSections = (sectionsQuery.data?.items ?? []).filter(
                (s) => s.branchId === grp.branchId && s.yearOfStudy === grp.yearOfStudy
              );
              const matchingIds = matchingSections.map((s) => s.id);
              const totalStudentsInSelected = matchingSections
                .filter((s) => grp.allSections || grp.sectionIds.includes(s.id))
                .reduce((acc, s) => acc + (s._count?.students ?? 0), 0);

              return (
                <div
                  key={idx}
                  className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                      Group #{idx + 1}
                    </span>
                    {groups.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          setDraft((prev) => ({
                            ...prev,
                            groups: prev.groups.filter((_, i) => i !== idx)
                          }))
                        }
                        className="text-xs text-red-600 hover:text-red-800 inline-flex items-center gap-1"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Remove
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Branch</label>
                      <select
                        required
                        value={grp.branchId}
                        onChange={(e) =>
                          updateGroup(idx, {
                            branchId: e.target.value,
                            allSections: false,
                            sectionIds: []
                          })
                        }
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm"
                      >
                        <option value="">Select...</option>
                        {branchesQuery.data?.items.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.code} — {b.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Year of Study
                      </label>
                      <select
                        value={grp.yearOfStudy}
                        onChange={(e) =>
                          updateGroup(idx, {
                            yearOfStudy: Number(e.target.value),
                            allSections: false,
                            sectionIds: []
                          })
                        }
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm"
                      >
                        {[1, 2, 3, 4].map((y) => (
                          <option key={y} value={y}>
                            Year {y}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Subject Code
                      </label>
                      <input
                        type="text"
                        required
                        placeholder="CS301"
                        value={grp.subjectCode}
                        onChange={(e) => updateGroup(idx, { subjectCode: e.target.value })}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Subject Name
                      </label>
                      <input
                        type="text"
                        required
                        placeholder="Operating Systems"
                        value={grp.subjectName}
                        onChange={(e) => updateGroup(idx, { subjectName: e.target.value })}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm"
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                      <span className="text-xs font-medium text-slate-700">
                        Sections (select All Sections or individual sections)
                      </span>
                      {matchingSections.length > 0 && (
                        <span className="text-xs text-slate-500">
                          Selected students: <strong className="text-slate-800">{totalStudentsInSelected}</strong>
                        </span>
                      )}
                    </div>
                    {!grp.branchId ? (
                      <p className="text-xs text-slate-400">Select a branch first.</p>
                    ) : sectionsQuery.isLoading ? (
                      <p className="text-xs text-slate-400">Loading sections...</p>
                    ) : matchingSections.length === 0 ? (
                      <p className="text-xs text-amber-700">
                        No sections exist for this branch &amp; year in the selected academic year.
                      </p>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        <label
                          className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                            grp.allSections
                              ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                              : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={grp.allSections}
                            onChange={() => toggleAllSections(idx, matchingIds)}
                            className="rounded border-slate-300 text-emerald-600"
                          />
                          <CheckSquare className="h-3.5 w-3.5" />
                          All Sections ({matchingSections.length})
                        </label>

                        {matchingSections.map((sec) => {
                          const checked = grp.allSections || grp.sectionIds.includes(sec.id);
                          return (
                            <label
                              key={sec.id}
                              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer ${
                                checked
                                  ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
                                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleSection(idx, sec.id, matchingIds)}
                                className="rounded border-slate-300 text-indigo-600"
                              />
                              {sec.name} ({sec._count?.students ?? 0})
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <div className="flex justify-end gap-3">
          <button
            type="button"
            onClick={() => {
              resetDraft();
              navigate('/exams');
            }}
            className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Cancel &amp; Discard
          </button>
          <button
            type="submit"
            disabled={createMut.isPending}
            className="rounded-lg bg-indigo-600 px-5 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            {createMut.isPending ? 'Creating...' : 'Create Exam & Choose Rooms'}
          </button>
        </div>
      </form>
    </div>
  );
}
