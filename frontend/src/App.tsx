import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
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
      staleTime: 30_000
    }
  }
});

function ProtectedRoute({
  children,
  allowedRoles
}: {
  children: React.ReactNode;
  allowedRoles?: Array<'ADMIN' | 'EXAM_CELL' | 'FACULTY'>;
}) {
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

  if (allowedRoles && !allowedRoles.includes(user.role)) {
    return <Navigate to="/" replace />;
  }

  return <AppLayout>{children}</AppLayout>;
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
            <Route
              path="/"
              element={
                <ProtectedRoute>
                  <DashboardPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin/academic-years"
              element={
                <ProtectedRoute allowedRoles={['ADMIN', 'EXAM_CELL']}>
                  <AcademicYearsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin/branches"
              element={
                <ProtectedRoute allowedRoles={['ADMIN', 'EXAM_CELL']}>
                  <BranchesSectionsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin/students"
              element={
                <ProtectedRoute allowedRoles={['ADMIN', 'EXAM_CELL']}>
                  <StudentsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin/detentions"
              element={
                <ProtectedRoute allowedRoles={['ADMIN', 'EXAM_CELL']}>
                  <DetentionsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin/classrooms"
              element={
                <ProtectedRoute allowedRoles={['ADMIN', 'EXAM_CELL']}>
                  <ClassroomsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin/faculty"
              element={
                <ProtectedRoute allowedRoles={['ADMIN', 'EXAM_CELL']}>
                  <FacultyPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/seating-plans"
              element={
                <ProtectedRoute allowedRoles={['ADMIN', 'EXAM_CELL', 'FACULTY']}>
                  <SeatingPlansIndexPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/exams"
              element={
                <ProtectedRoute allowedRoles={['ADMIN', 'EXAM_CELL', 'FACULTY']}>
                  <ExamsListPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/exams/new"
              element={
                <ProtectedRoute allowedRoles={['ADMIN', 'EXAM_CELL']}>
                  <CreateExamPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/exams/:id"
              element={
                <ProtectedRoute allowedRoles={['ADMIN', 'EXAM_CELL', 'FACULTY']}>
                  <ExamDetailPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/plans/:planId/layout"
              element={
                <ProtectedRoute allowedRoles={['ADMIN', 'EXAM_CELL', 'FACULTY']}>
                  <PlanLayoutPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/notifications"
              element={
                <ProtectedRoute allowedRoles={['ADMIN', 'EXAM_CELL']}>
                  <NotificationsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/audit-logs"
              element={
                <ProtectedRoute allowedRoles={['ADMIN', 'EXAM_CELL']}>
                  <AuditLogsPage />
                </ProtectedRoute>
              }
            />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </QueryClientProvider>
  );
}

export default App;
