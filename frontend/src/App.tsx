import React from 'react';
import { BrowserRouter, Navigate, Outlet, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, useAuth } from './context/AuthContext';
import { AppLayout } from './components/AppLayout';
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { StudentLookupPage } from './pages/StudentLookupPage';
import { AcademicYearsPage } from './pages/admin/AcademicYearsPage';
import { BranchesSectionsPage } from './pages/admin/BranchesSectionsPage';
import { StudentsPage } from './pages/admin/StudentsPage';
import { DetentionsPage } from './pages/admin/DetentionsPage';
import { ClassroomsPage } from './pages/admin/ClassroomsPage';
import { FacultyPage } from './pages/admin/FacultyPage';
import { ExamsListPage } from './pages/exams/ExamsListPage';
import { SeatingPlansIndexPage } from './pages/exams/SeatingPlansIndexPage';
import { CreateExamPage } from './pages/exams/CreateExamPage';
import { ExamDetailPage } from './pages/exams/ExamDetailPage';
import { PlanLayoutPage } from './pages/exams/PlanLayoutPage';
import { AuditLogsPage } from './pages/AuditLogsPage';
import { NotificationsPage } from './pages/NotificationsPage';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 60_000,
      refetchOnWindowFocus: false
    }
  }
});

/**
 * Shared authenticated layout route so AppLayout (header, sidebar, workspace
 * shell) stays mounted when navigating between workspace sections instead of
 * unmounting/remounting on every route switch.
 */
function ProtectedShell() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-sm text-slate-500">
        Loading SmartSeat...
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  return (
    <AppLayout>
      <Outlet />
    </AppLayout>
  );
}

function RoleGuard({
  allowedRoles,
  children
}: {
  allowedRoles: Array<'ADMIN' | 'EXAM_CELL' | 'FACULTY'>;
  children: React.ReactNode;
}) {
  const { user } = useAuth();
  if (!user || !allowedRoles.includes(user.role)) {
    return <Navigate to="/" replace />;
  }
  return <>{children}</>;
}

function PublicOnlyRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) {
    return null;
  }
  if (user) {
    return <Navigate to="/" replace />;
  }
  return <>{children}</>;
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            <Route
              path="/login"
              element={
                <PublicOnlyRoute>
                  <LoginPage />
                </PublicOnlyRoute>
              }
            />
            <Route path="/student-lookup" element={<StudentLookupPage />} />

            <Route element={<ProtectedShell />}>
              <Route path="/" element={<DashboardPage />} />
              <Route
                path="/admin/academic-years"
                element={
                  <RoleGuard allowedRoles={['ADMIN', 'EXAM_CELL']}>
                    <AcademicYearsPage />
                  </RoleGuard>
                }
              />
              <Route
                path="/admin/branches"
                element={
                  <RoleGuard allowedRoles={['ADMIN', 'EXAM_CELL']}>
                    <BranchesSectionsPage />
                  </RoleGuard>
                }
              />
              <Route
                path="/admin/students"
                element={
                  <RoleGuard allowedRoles={['ADMIN', 'EXAM_CELL']}>
                    <StudentsPage />
                  </RoleGuard>
                }
              />
              <Route
                path="/admin/detentions"
                element={
                  <RoleGuard allowedRoles={['ADMIN', 'EXAM_CELL']}>
                    <DetentionsPage />
                  </RoleGuard>
                }
              />
              <Route
                path="/admin/classrooms"
                element={
                  <RoleGuard allowedRoles={['ADMIN', 'EXAM_CELL']}>
                    <ClassroomsPage />
                  </RoleGuard>
                }
              />
              <Route
                path="/admin/faculty"
                element={
                  <RoleGuard allowedRoles={['ADMIN', 'EXAM_CELL']}>
                    <FacultyPage />
                  </RoleGuard>
                }
              />
              <Route
                path="/seating-plans"
                element={
                  <RoleGuard allowedRoles={['ADMIN', 'EXAM_CELL', 'FACULTY']}>
                    <SeatingPlansIndexPage />
                  </RoleGuard>
                }
              />
              <Route
                path="/exams"
                element={
                  <RoleGuard allowedRoles={['ADMIN', 'EXAM_CELL', 'FACULTY']}>
                    <ExamsListPage />
                  </RoleGuard>
                }
              />
              <Route
                path="/exams/new"
                element={
                  <RoleGuard allowedRoles={['ADMIN', 'EXAM_CELL']}>
                    <CreateExamPage />
                  </RoleGuard>
                }
              />
              <Route
                path="/exams/:id"
                element={
                  <RoleGuard allowedRoles={['ADMIN', 'EXAM_CELL', 'FACULTY']}>
                    <ExamDetailPage />
                  </RoleGuard>
                }
              />
              <Route
                path="/plans/:planId/layout"
                element={
                  <RoleGuard allowedRoles={['ADMIN', 'EXAM_CELL', 'FACULTY']}>
                    <PlanLayoutPage />
                  </RoleGuard>
                }
              />
              <Route
                path="/notifications"
                element={
                  <RoleGuard allowedRoles={['ADMIN', 'EXAM_CELL']}>
                    <NotificationsPage />
                  </RoleGuard>
                }
              />
              <Route
                path="/audit-logs"
                element={
                  <RoleGuard allowedRoles={['ADMIN', 'EXAM_CELL']}>
                    <AuditLogsPage />
                  </RoleGuard>
                }
              />
            </Route>

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </QueryClientProvider>
  );
}

export default App;
