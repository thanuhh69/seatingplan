import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2, Users } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  createFaculty,
  deleteFaculty,
  fetchAcademicYears,
  fetchBranches,
  fetchFaculty
} from '../../lib/adminApi';
import { ApiError } from '../../lib/api';
import { PaginationBar } from '../../components/PaginationBar';

export function FacultyPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const queryClient = useQueryClient();

  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [filterRole, setFilterRole] = useState<string>('');

  // Form
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'HOD' | 'INVIGILATOR' | 'FACULTY'>('INVIGILATOR');
  const [branchId, setBranchId] = useState('');
  const [password, setPassword] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const yearsQuery = useQuery({
    queryKey: ['academic-years', 'all'],
    queryFn: () => fetchAcademicYears({ page: 1, pageSize: 20 })
  });
  const activeYearId =
    yearsQuery.data?.items.find((y) => y.isActive)?.id ?? yearsQuery.data?.items[0]?.id;

  const branchesQuery = useQuery({
    queryKey: ['branches', activeYearId],
    queryFn: () => fetchBranches({ academicYearId: activeYearId, page: 1, pageSize: 100 }),
    enabled: Boolean(activeYearId)
  });

  const facultyQuery = useQuery({
    queryKey: ['faculty', filterRole, search, page],
    queryFn: () =>
      fetchFaculty({
        role: (filterRole || undefined) as 'HOD' | 'INVIGILATOR' | 'FACULTY' | undefined,
        search: search || undefined,
        page,
        pageSize: 15
      })
  });

  const createMut = useMutation({
    mutationFn: createFaculty,
    onSuccess: () => {
      setName('');
      setEmail('');
      setPassword('');
      setFormError(null);
      void queryClient.invalidateQueries({ queryKey: ['faculty'] });
      void queryClient.invalidateQueries({ queryKey: ['overview-stats'] });
    },
    onError: (err) => setFormError(err instanceof ApiError ? err.message : 'Failed to add faculty')
  });

  const deleteMut = useMutation({
    mutationFn: deleteFaculty,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['faculty'] });
      void queryClient.invalidateQueries({ queryKey: ['overview-stats'] });
    },
    onError: (err) => setFormError(err instanceof ApiError ? err.message : 'Cannot delete faculty')
  });

  function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    createMut.mutate({
      name,
      email,
      role,
      branchId: branchId || null,
      password: password.trim() || undefined
    });
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Faculty & HODs</h1>
        <p className="text-sm text-slate-600 mt-1">
          Manage HODs (branch seating notifications), Invigilators (room assignment notifications), and Faculty report permissions.
        </p>
      </div>

      {isAdmin && (
        <form
          onSubmit={handleCreate}
          className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-4"
        >
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Plus className="h-4 w-4 text-indigo-600" />
            Add Faculty Member
          </div>
          {formError && (
            <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              {formError}
            </p>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Full Name</label>
              <input
                type="text"
                required
                placeholder="Dr. A. Kumar"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Email</label>
              <input
                type="email"
                required
                placeholder="kumar@college.edu"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Role</label>
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as 'HOD' | 'INVIGILATOR' | 'FACULTY')}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="HOD">HOD</option>
                <option value="INVIGILATOR">Invigilator</option>
                <option value="FACULTY">Faculty</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Branch</label>
              <select
                value={branchId}
                onChange={(e) => setBranchId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="">General / Unassigned</option>
                {branchesQuery.data?.items.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.code} — {b.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Login Password (optional)
              </label>
              <input
                type="password"
                minLength={8}
                placeholder="Min 8 chars for portal"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={createMut.isPending}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {createMut.isPending ? 'Saving...' : 'Add Faculty'}
            </button>
          </div>
        </form>
      )}

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-wrap gap-3">
          <input
            type="text"
            placeholder="Search faculty name or email..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            className="flex-1 min-w-[200px] max-w-sm rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <select
            value={filterRole}
            onChange={(e) => {
              setFilterRole(e.target.value);
              setPage(1);
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value="">All Roles</option>
            <option value="HOD">HOD</option>
            <option value="INVIGILATOR">Invigilator</option>
            <option value="FACULTY">Faculty</option>
          </select>
        </div>

        {facultyQuery.isLoading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading faculty...</div>
        ) : facultyQuery.data?.items.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            <Users className="h-8 w-8 mx-auto mb-2 text-slate-300" />
            No faculty records found.
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Name</th>
                    <th className="px-4 py-3">Email</th>
                    <th className="px-4 py-3">Role</th>
                    <th className="px-4 py-3">Branch</th>
                    <th className="px-4 py-3">Report Access</th>
                    {isAdmin && <th className="px-4 py-3 text-right">Action</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {facultyQuery.data?.items.map((f) => {
                    const perms: string[] = [];
                    if (f.reportPermission?.canViewMaster) perms.push('Master');
                    if (f.reportPermission?.canViewRoomPdf) perms.push('Room PDF');
                    if (f.reportPermission?.canViewAttendance) perms.push('Attendance');
                    if (f.reportPermission?.canViewStudentList) perms.push('Student List');
                    return (
                      <tr key={f.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3 font-semibold text-slate-900">{f.name}</td>
                        <td className="px-4 py-3 text-slate-600">{f.email}</td>
                        <td className="px-4 py-3">
                          <span
                            className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-medium ${
                              f.role === 'HOD'
                                ? 'bg-indigo-50 text-indigo-700'
                                : f.role === 'INVIGILATOR'
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-slate-100 text-slate-700'
                            }`}
                          >
                            {f.role}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-slate-600">{f.branch?.code ?? '—'}</td>
                        <td className="px-4 py-3 text-xs text-slate-600">
                          {perms.length > 0 ? perms.join(', ') : 'None'}
                        </td>
                        {isAdmin && (
                          <td className="px-4 py-3 text-right">
                            <button
                              type="button"
                              onClick={() => deleteMut.mutate(f.id)}
                              className="p-1 text-slate-400 hover:text-red-600 rounded"
                              title="Delete faculty"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <PaginationBar pagination={facultyQuery.data?.pagination} onPageChange={setPage} />
          </>
        )}
      </div>
    </div>
  );
}
