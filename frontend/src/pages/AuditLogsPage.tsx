import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { History, Search } from 'lucide-react';
import { fetchAuditLogs } from '../lib/layoutApi';
import { PaginationBar } from '../components/PaginationBar';

export function AuditLogsPage() {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [entityType, setEntityType] = useState('');

  const query = useQuery({
    queryKey: ['audit-logs', page, search, entityType],
    queryFn: () =>
      fetchAuditLogs({
        page,
        pageSize: 25,
        search: search || undefined,
        entityType: entityType || undefined
      })
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Audit Log</h1>
        <p className="text-sm text-slate-600 mt-1">
          Permanent record of every setup change, seating generation, manual edit, approval, publish, and student lookup.
        </p>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-wrap gap-3">
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search action or actor..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2 text-sm"
            />
          </div>
          <select
            value={entityType}
            onChange={(e) => {
              setEntityType(e.target.value);
              setPage(1);
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value="">All Entities</option>
            <option value="seating_plan">Seating Plans</option>
            <option value="exam">Exams</option>
            <option value="student">Students</option>
            <option value="detention">Detentions</option>
            <option value="classroom">Classrooms</option>
            <option value="student_lookup">Student Lookups</option>
          </select>
        </div>

        {query.isLoading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading audit logs...</div>
        ) : query.data?.items.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            <History className="h-8 w-8 mx-auto mb-2 text-slate-300" />
            No audit events recorded yet.
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 border-b border-slate-200 uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Timestamp</th>
                    <th className="px-4 py-3">Actor</th>
                    <th className="px-4 py-3">Action</th>
                    <th className="px-4 py-3">Entity</th>
                    <th className="px-4 py-3">Summary</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {query.data?.items.map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50/70 align-top">
                      <td className="px-4 py-2.5 whitespace-nowrap text-slate-600">
                        {new Date(log.createdAt).toLocaleString()}
                      </td>
                      <td className="px-4 py-2.5">
                        <span className="font-semibold text-slate-900">
                          {log.actorUser?.name ?? 'Public / System'}
                        </span>
                        {log.actorRole && (
                          <span className="ml-1.5 px-1.5 py-0.5 rounded bg-slate-100 text-[10px] font-medium">
                            {log.actorRole}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 font-mono font-semibold text-indigo-700">
                        {log.action}
                      </td>
                      <td className="px-4 py-2.5 text-slate-600">{log.entityType}</td>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-slate-600 max-w-md break-all">
                        {log.afterSummary ? JSON.stringify(log.afterSummary) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <PaginationBar pagination={query.data?.pagination} onPageChange={setPage} />
          </>
        )}
      </div>
    </div>
  );
}
