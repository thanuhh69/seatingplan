import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  Building2,
  Calendar,
  Download,
  GraduationCap,
  Search
} from 'lucide-react';
import { apiFetch, ApiError } from '../lib/api';

interface LookupSeat {
  planId: string;
  planVersion: number;
  isUpdated: boolean;
  exam: {
    id: string;
    name: string;
    type: string;
    date: string;
    session: string;
    startTime: string;
    endTime: string;
  };
  subject: { code: string; name: string };
  building: string;
  floor: number;
  room: string;
  column: number;
  bench: number;
  seat: number;
}

interface LookupResponse {
  student: {
    regNo: string;
    name: string;
    branchCode: string;
    sectionName: string;
    yearOfStudy: number;
  };
  seats: LookupSeat[];
  noSeatMessage: string | null;
}

const API_BASE = import.meta.env.VITE_API_URL || '/api';

export function StudentLookupPage() {
  const [regNo, setRegNo] = useState('');
  const [dob, setDob] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<LookupResponse | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  async function handleLookup(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setResult(null);
    setLoading(true);
    try {
      const data = await apiFetch<LookupResponse>('/public/student-lookup', {
        method: 'POST',
        body: JSON.stringify({ regNo: regNo.trim(), dob })
      });
      setResult(data);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Unable to check your exam seat right now. Please try again.'
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleDownloadSlip(seat: LookupSeat) {
    setDownloadingId(seat.planId);
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/public/student-lookup/seat-slip`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ regNo: regNo.trim(), dob, planId: seat.planId })
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.message || 'Could not generate seat slip PDF');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `seat-slip-${result?.student.regNo ?? regNo}-v${seat.planVersion}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Download failed');
    } finally {
      setDownloadingId(null);
    }
  }

  return (
    <div className="min-h-screen bg-slate-100 px-4 py-8 sm:py-12">
      <div className="max-w-xl mx-auto space-y-6">
        <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-6 sm:p-8">
          <div className="flex items-center gap-3 mb-6">
            <div className="h-11 w-11 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0">
              <GraduationCap className="h-6 w-6" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-slate-900">Student Seat Lookup</h1>
              <p className="text-xs sm:text-sm text-slate-500">
                Enter your Register Number and Date of Birth to view your published exam seat.
              </p>
            </div>
          </div>

          <form onSubmit={handleLookup} className="space-y-4">
            {error && (
              <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Register Number
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. 24CSE001"
                  value={regNo}
                  onChange={(e) => setRegNo(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm uppercase font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Date of Birth
                </label>
                <input
                  type="date"
                  required
                  value={dob}
                  onChange={(e) => setDob(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              <Search className="h-4 w-4" />
              {loading ? 'Checking Seat...' : 'Find My Seat'}
            </button>
          </form>

          <div className="mt-5 pt-4 border-t border-slate-200 flex justify-between items-center text-xs text-slate-500">
            <span>Read-only · Published plans only</span>
            <Link to="/login" className="inline-flex items-center gap-1 text-indigo-600 hover:underline">
              <ArrowLeft className="h-3.5 w-3.5" />
              Staff Login
            </Link>
          </div>
        </div>

        {/* Results */}
        {result && (
          <div className="space-y-4">
            <div className="bg-white rounded-xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-bold text-slate-900">{result.student.name}</p>
                <p className="text-xs text-slate-600">
                  <span className="font-mono font-semibold">{result.student.regNo}</span> ·{' '}
                  {result.student.branchCode} — {result.student.sectionName} (Year{' '}
                  {result.student.yearOfStudy})
                </p>
              </div>
            </div>

            {result.seats.length === 0 ? (
              <div className="bg-white rounded-xl border border-amber-200 bg-amber-50/70 p-6 text-center text-sm font-medium text-amber-900">
                {result.noSeatMessage}
              </div>
            ) : (
              result.seats.map((seat) => (
                <div
                  key={seat.planId}
                  className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden"
                >
                  <div className="p-5 border-b border-slate-100 flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <h2 className="font-bold text-slate-900">{seat.exam.name}</h2>
                        {seat.isUpdated && (
                          <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800">
                            Updated (v{seat.planVersion})
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-600 mt-0.5">
                        {seat.subject.code} — {seat.subject.name}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={downloadingId === seat.planId}
                      onClick={() => void handleDownloadSlip(seat)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                    >
                      <Download className="h-3.5 w-3.5" />
                      {downloadingId === seat.planId ? 'Generating...' : 'Seat Slip PDF'}
                    </button>
                  </div>

                  <div className="p-5 grid grid-cols-2 sm:grid-cols-3 gap-4 text-sm">
                    <div className="col-span-2 sm:col-span-3 flex flex-wrap gap-4 text-xs text-slate-600">
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="h-3.5 w-3.5 text-indigo-600" />
                        {seat.exam.date} · {seat.exam.session} ({seat.exam.startTime}–
                        {seat.exam.endTime})
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Building2 className="h-3.5 w-3.5 text-indigo-600" />
                        {seat.building}, Floor {seat.floor}
                      </span>
                    </div>

                    <div className="rounded-xl bg-indigo-50 border border-indigo-100 p-3 text-center">
                      <p className="text-[11px] uppercase font-semibold text-indigo-600">Room</p>
                      <p className="text-lg font-extrabold text-indigo-950">{seat.room}</p>
                    </div>
                    <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-center">
                      <p className="text-[11px] uppercase font-semibold text-slate-500">
                        Col / Bench
                      </p>
                      <p className="text-lg font-extrabold text-slate-900">
                        C{seat.column} · B{seat.bench}
                      </p>
                    </div>
                    <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-center col-span-2 sm:col-span-1">
                      <p className="text-[11px] uppercase font-semibold text-emerald-700">Seat #</p>
                      <p className="text-lg font-extrabold text-emerald-900">Seat {seat.seat}</p>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}
