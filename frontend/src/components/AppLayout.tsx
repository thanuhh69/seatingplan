import React, { useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useScrollRestoration } from '../hooks/usePersistentState';
import {
  Armchair,
  Building2,
  Calendar,
  CalendarDays,
  GraduationCap,
  History,
  Layers,
  LayoutDashboard,
  LogOut,
  Mail,
  Menu,
  ShieldAlert,
  Users,
  X
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';

const ROLE_LABELS: Record<string, string> = {
  ADMIN: 'Administrator',
  EXAM_CELL: 'Examination Cell',
  FACULTY: 'Faculty'
};

interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  roles: Array<'ADMIN' | 'EXAM_CELL' | 'FACULTY'>;
}

const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Overview', icon: LayoutDashboard, roles: ['ADMIN', 'EXAM_CELL', 'FACULTY'] },
  { to: '/seating-plans', label: 'Seating Plans', icon: Armchair, roles: ['ADMIN', 'EXAM_CELL', 'FACULTY'] },
  { to: '/exams', label: 'Exams', icon: CalendarDays, roles: ['ADMIN', 'EXAM_CELL', 'FACULTY'] },
  { to: '/admin/academic-years', label: 'Academic Years', icon: Calendar, roles: ['ADMIN', 'EXAM_CELL'] },
  { to: '/admin/branches', label: 'Branches & Sections', icon: Layers, roles: ['ADMIN', 'EXAM_CELL'] },
  { to: '/admin/students', label: 'Students & CSV', icon: GraduationCap, roles: ['ADMIN', 'EXAM_CELL'] },
  { to: '/admin/detentions', label: 'Detained List', icon: ShieldAlert, roles: ['ADMIN', 'EXAM_CELL'] },
  { to: '/admin/classrooms', label: 'Classrooms', icon: Building2, roles: ['ADMIN', 'EXAM_CELL'] },
  { to: '/admin/faculty', label: 'Faculty', icon: Users, roles: ['ADMIN', 'EXAM_CELL'] },
  { to: '/notifications', label: 'Email Logs', icon: Mail, roles: ['ADMIN', 'EXAM_CELL'] },
  { to: '/audit-logs', label: 'Audit Log', icon: History, roles: ['ADMIN', 'EXAM_CELL'] }
];

export function AppLayout({ children }: { children: React.ReactNode }) {
  const { user, logout } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();
  useScrollRestoration(location.pathname);

  const visibleNav = NAV_ITEMS.filter((item) => user && item.roles.includes(user.role));

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="bg-white border-b border-slate-200 sticky top-0 z-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen((v) => !v)}
              className="lg:hidden rounded-lg p-2 text-slate-600 hover:bg-slate-100"
              aria-label="Toggle navigation"
            >
              {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
            <div className="h-9 w-9 rounded-lg bg-indigo-600 text-white flex items-center justify-center">
              <GraduationCap className="h-5 w-5" />
            </div>
            <div className="flex items-center gap-2">
              <span className="font-bold text-slate-900">SmartSeat</span>
              {user && (
                <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700">
                  {ROLE_LABELS[user.role]}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-4">
            <div className="text-right hidden sm:block">
              <p className="text-sm font-medium text-slate-900">{user?.name}</p>
              <p className="text-xs text-slate-500">{user?.email}</p>
            </div>
            <button
              type="button"
              onClick={logout}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100"
            >
              <LogOut className="h-4 w-4" />
              <span className="hidden sm:inline">Sign out</span>
            </button>
          </div>
        </div>
      </header>

      <div className="flex-1 max-w-7xl w-full mx-auto flex">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:block w-60 shrink-0 border-r border-slate-200 bg-white px-3 py-5">
          <p className="px-3 mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
            Workspace
          </p>
          <nav className="space-y-1">
            {visibleNav.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.to === '/'}
                  className={({ isActive }) =>
                    `flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                      isActive
                        ? 'bg-indigo-50 text-indigo-700'
                        : 'text-slate-700 hover:bg-slate-100'
                    }`
                  }
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  {item.label}
                </NavLink>
              );
            })}
          </nav>
        </aside>

        {/* Mobile Drawer */}
        {mobileOpen && (
          <div className="lg:hidden fixed inset-0 top-16 z-30 bg-slate-900/30">
            <div className="w-64 bg-white h-full border-r border-slate-200 p-4">
              <nav className="space-y-1">
                {visibleNav.map((item) => {
                  const Icon = item.icon;
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.to === '/'}
                      onClick={() => setMobileOpen(false)}
                      className={({ isActive }) =>
                        `flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium ${
                          isActive
                            ? 'bg-indigo-50 text-indigo-700'
                            : 'text-slate-700 hover:bg-slate-100'
                        }`
                      }
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      {item.label}
                    </NavLink>
                  );
                })}
              </nav>
            </div>
          </div>
        )}

        <main className="flex-1 min-w-0 px-4 sm:px-6 lg:px-8 py-6">{children}</main>
      </div>
    </div>
  );
}
