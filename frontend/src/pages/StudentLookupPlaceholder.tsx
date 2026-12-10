import { Link } from 'react-router-dom';
import { GraduationCap, ArrowLeft } from 'lucide-react';

export function StudentLookupPlaceholder() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-100 px-4 py-12">
      <div className="w-full max-w-md bg-white rounded-xl shadow-sm border border-slate-200 p-8 text-center">
        <div className="h-12 w-12 rounded-lg bg-indigo-600 text-white flex items-center justify-center mx-auto mb-4">
          <GraduationCap className="h-6 w-6" />
        </div>
        <h1 className="text-xl font-bold text-slate-900">Student Seat Lookup</h1>
        <p className="text-sm text-slate-600 mt-2">
          Public read-only seat lookup (Register Number + Date of Birth) and Seat Slip PDF download
          will be activated in Phase 9 once published seating plans are available.
        </p>
        <Link
          to="/login"
          className="mt-6 inline-flex items-center gap-2 rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Staff Sign in
        </Link>
      </div>
    </div>
  );
}
