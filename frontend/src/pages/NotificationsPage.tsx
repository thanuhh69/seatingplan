import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Mail, MessageSquare, RefreshCw, Search } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { PaginationBar } from '../components/PaginationBar';

interface NotificationLogItem {
  id: string;
  channel: 'EMAIL' | 'WHATSAPP';
  recipientEmail: string;
  recipientPhone: string | null;
  recipientRole: string;
  notificationType: string;
  subject: string;
  status: 'PENDING' | 'SENT' | 'FAILED' | 'SKIPPED' | 'RETRIED';
  retryCount: number;
  errorMessage: string | null;
  sentAt: string | null;
  createdAt: string;
  faculty: { id: string; name: string; employeeId: string | null; email: string; phone: string | null } | null;
  exam: { id: string; name: string; date: string; session: string } | null;
  plan: { id: string; version: number } | null;
}

interface NotificationsResponse {
  items: NotificationLogItem[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
  failedCount: number;
  deliveryMode?: {
    email: 'smtp' | 'console';
    whatsapp: 'meta' | 'twilio' | 'console';
  };
}

export function NotificationsPage() {
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [channel, setChannel] = useState('');
  const [search, setSearch] = useState('');

  const query = useQuery({
    queryKey: ['notifications', page, status, channel, search],
    queryFn: () => {
      const qs = new URLSearchParams({ page: String(page), pageSize: '20' });
      if (status) qs.set('status', status);
      if (channel) qs.set('channel', channel);
      if (search) qs.set('search', search);
      return apiFetch<NotificationsResponse>(`/notifications?${qs.toString()}`);
    }
  });

  const retryOneMut = useMutation({
    mutationFn: (id: string) => apiFetch(`/notifications/${id}/retry`, { method: 'POST' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['notifications'] })
  });

  const retryAllMut = useMutation({
    mutationFn: () =>
      apiFetch('/notifications/retry-failed', { method: 'POST', body: JSON.stringify({}) }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['notifications'] })
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Notification Delivery Log</h1>
          <p className="text-sm text-slate-600 mt-1">
            Email &amp; WhatsApp notifications dispatched on publish to HODs (branch PDF) and Invigilators (assigned room details).
          </p>
        </div>

        {(query.data?.deliveryMode?.email === 'console' ||
        query.data?.deliveryMode?.whatsapp === 'console') && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 flex items-start gap-3 text-sm text-amber-950">
          <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">
              Console Demo Mode Active (
              Email: {query.data.deliveryMode.email.toUpperCase()} · WhatsApp:{' '}
              {query.data.deliveryMode.whatsapp.toUpperCase()})
            </p>
            <p className="text-xs mt-1 text-amber-900">
              To deliver real emails and WhatsApp messages to invigilators&apos; inboxes and phones, fill in{' '}
              <code>SMTP_HOST / SMTP_USER / SMTP_PASS</code> and <code>WHATSAPP_PROVIDER=twilio</code> (or{' '}
              <code>meta</code>) in your root <code>.env</code> file and restart the backend server.
            </p>
          </div>
        </div>
      )}

      {(query.data?.failedCount ?? 0) > 0 && (
          <button
            type="button"
            disabled={retryAllMut.isPending}
            onClick={() => retryAllMut.mutate()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50"
          >
            <RefreshCw className="h-4 w-4" />
            Resend All Failed ({query.data?.failedCount})
          </button>
        )}
      </div>

      {(query.data?.deliveryMode?.email === 'console' ||
        query.data?.deliveryMode?.whatsapp === 'console') && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 flex items-start gap-3 text-sm text-amber-950">
          <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">
              Console Demo Mode Active (
              Email: {query.data.deliveryMode.email.toUpperCase()} · WhatsApp:{' '}
              {query.data.deliveryMode.whatsapp.toUpperCase()})
            </p>
            <p className="text-xs mt-1 text-amber-900">
              To deliver real emails and WhatsApp messages to invigilators&apos; inboxes and phones, fill in{' '}
              <code>SMTP_HOST / SMTP_USER / SMTP_PASS</code> and <code>WHATSAPP_PROVIDER=twilio</code> (or{' '}
              <code>meta</code>) in your root <code>.env</code> file and restart the backend server.
            </p>
          </div>
        </div>
      )}

      {(query.data?.failedCount ?? 0) > 0 && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 flex items-center gap-3 text-sm text-red-800">
          <AlertTriangle className="h-5 w-5 text-red-600 shrink-0" />
          <span>
            <strong>{query.data?.failedCount}</strong> notification(s) failed to deliver. Check SMTP / WhatsApp settings or resend below.
          </span>
        </div>
      )}

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-wrap gap-3">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search faculty, email, phone, or subject..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2 text-sm"
            />
          </div>
          <select
            value={channel}
            onChange={(e) => {
              setChannel(e.target.value);
              setPage(1);
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value="">All Channels</option>
            <option value="EMAIL">Email</option>
            <option value="WHATSAPP">WhatsApp</option>
          </select>
          <select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value="">All Statuses</option>
            <option value="SENT">Sent</option>
            <option value="FAILED">Failed</option>
            <option value="SKIPPED">Skipped</option>
            <option value="RETRIED">Retried</option>
          </select>
        </div>

        {query.isLoading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading delivery logs...</div>
        ) : query.data?.items.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            <Mail className="h-8 w-8 mx-auto mb-2 text-slate-300" />
            No notifications have been sent yet.
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 border-b border-slate-200 uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Time</th>
                    <th className="px-4 py-3">Channel</th>
                    <th className="px-4 py-3">Faculty / Recipient</th>
                    <th className="px-4 py-3">Role / Type</th>
                    <th className="px-4 py-3">Subject &amp; Details</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {query.data?.items.map((n) => (
                    <tr key={n.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 whitespace-nowrap text-slate-600">
                        {new Date(n.createdAt).toLocaleString()}
                      </td>
                      <td className="px-4 py-2.5">
                        {n.channel === 'WHATSAPP' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-semibold">
                            <MessageSquare className="h-3 w-3" />
                            WhatsApp
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 font-semibold">
                            <Mail className="h-3 w-3" />
                            Email
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2.5">
                        {n.faculty?.name && (
                          <p className="font-semibold text-slate-900">{n.faculty.name}</p>
                        )}
                        <p className="text-slate-600 font-mono text-[11px]">
                          {n.channel === 'WHATSAPP'
                            ? n.recipientPhone || 'No phone on file'
                            : n.recipientEmail || 'No email on file'}
                        </p>
                      </td>
                      <td className="px-4 py-2.5 text-slate-600">
                        {n.recipientRole}
                        <p className="text-[11px] text-slate-400">{n.notificationType}</p>
                      </td>
                      <td className="px-4 py-2.5 text-slate-800 max-w-md">
                        {n.subject}
                        {n.errorMessage && (
                          <p className="text-red-600 mt-0.5">{n.errorMessage}</p>
                        )}
                      </td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-semibold ${
                            n.status === 'SENT' || n.status === 'RETRIED'
                              ? 'bg-emerald-50 text-emerald-700'
                              : n.status === 'FAILED'
                              ? 'bg-red-50 text-red-700'
                              : n.status === 'SKIPPED'
                              ? 'bg-amber-50 text-amber-800'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {(n.status === 'SENT' || n.status === 'RETRIED') && (
                            <CheckCircle2 className="h-3 w-3" />
                          )}
                          {n.status}
                          {n.retryCount > 0 ? ` (${n.retryCount}x)` : ''}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        {n.status === 'FAILED' && (
                          <button
                            type="button"
                            disabled={retryOneMut.isPending}
                            onClick={() => retryOneMut.mutate(n.id)}
                            className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50 px-2.5 py-1 font-semibold text-indigo-700 hover:bg-indigo-100"
                          >
                            <RefreshCw className="h-3 w-3" />
                            Resend
                          </button>
                        )}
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
