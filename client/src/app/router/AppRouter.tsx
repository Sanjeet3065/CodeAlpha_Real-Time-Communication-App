import React, { Suspense, lazy } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { AppLayout } from '@/layouts/AppLayout';
import { AuthGatewayPage } from '@/pages/AuthGatewayPage';
import { NotFoundPage } from '@/pages/NotFoundPage';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { PublicOnlyRoute } from '@/components/auth/PublicOnlyRoute';
import { LoadingFallback } from '@/components/feedback/LoadingFallback';

const LoginPage = lazy(() => import('@/pages/LoginPage'));
const RegisterPage = lazy(() => import('@/pages/RegisterPage'));
const DashboardPage = lazy(() => import('@/pages/DashboardPage'));
const DownloadsPage = lazy(() => import('@/pages/DownloadsPage'));
const MeetingsPage = lazy(() => import('@/pages/MeetingsPage'));
const SettingsPage = lazy(() => import('@/pages/SettingsPage'));
const PreJoinLobbyPage = lazy(() => import('@/pages/PreJoinLobbyPage'));
const MeetingRoomPage = lazy(() => import('@/pages/MeetingRoomPage'));

export const AppRouter: React.FC = () => {
  return (
    <Routes>
      {/* Direct Auth Entry Gateway (shows user Name + Dashboard in header when signed in) */}
      <Route element={<AppLayout />}>
        <Route path="/" element={<AuthGatewayPage initialMode="signin" />} />
        {/* Retire /scaffold — redirect to /dashboard */}
        <Route path="/scaffold" element={<Navigate to="/dashboard" replace />} />
      </Route>

      {/* Public-Only Auth Screens (Redirects to /dashboard if already logged in) */}
      <Route
        path="/login"
        element={
          <PublicOnlyRoute>
            <Suspense fallback={<LoadingFallback />}>
              <LoginPage />
            </Suspense>
          </PublicOnlyRoute>
        }
      />
      <Route
        path="/register"
        element={
          <PublicOnlyRoute>
            <Suspense fallback={<LoadingFallback />}>
              <RegisterPage />
            </Suspense>
          </PublicOnlyRoute>
        }
      />

      {/* Protected Authenticated Dashboard & Hub Routes */}
      <Route
        path="/dashboard"
        element={
          <ProtectedRoute>
            <Suspense fallback={<LoadingFallback />}>
              <DashboardPage />
            </Suspense>
          </ProtectedRoute>
        }
      />
      <Route
        path="/downloads"
        element={
          <ProtectedRoute>
            <Suspense fallback={<LoadingFallback />}>
              <DownloadsPage />
            </Suspense>
          </ProtectedRoute>
        }
      />
      <Route
        path="/meetings"
        element={
          <ProtectedRoute>
            <Suspense fallback={<LoadingFallback />}>
              <MeetingsPage />
            </Suspense>
          </ProtectedRoute>
        }
      />
      <Route
        path="/meetings/scheduled"
        element={
          <ProtectedRoute>
            <Suspense fallback={<LoadingFallback />}>
              <MeetingsPage />
            </Suspense>
          </ProtectedRoute>
        }
      />
      <Route
        path="/meetings/history"
        element={
          <ProtectedRoute>
            <Suspense fallback={<LoadingFallback />}>
              <MeetingsPage />
            </Suspense>
          </ProtectedRoute>
        }
      />
      <Route
        path="/settings"
        element={
          <ProtectedRoute>
            <Suspense fallback={<LoadingFallback />}>
              <SettingsPage />
            </Suspense>
          </ProtectedRoute>
        }
      />

      {/* Protected Phase 08 Pre-Join Lobby & Meeting Room Routes */}
      <Route
        path="/join/:meetingCode"
        element={
          <ProtectedRoute>
            <Suspense fallback={<LoadingFallback />}>
              <PreJoinLobbyPage />
            </Suspense>
          </ProtectedRoute>
        }
      />
      <Route
        path="/lobby/:meetingCode"
        element={
          <ProtectedRoute>
            <Suspense fallback={<LoadingFallback />}>
              <PreJoinLobbyPage />
            </Suspense>
          </ProtectedRoute>
        }
      />
      <Route
        path="/meeting/:meetingCode"
        element={
          <ProtectedRoute>
            <Suspense fallback={<LoadingFallback />}>
              <MeetingRoomPage />
            </Suspense>
          </ProtectedRoute>
        }
      />

      {/* 404 Catch-All in AppLayout */}
      <Route element={<AppLayout />}>
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
};

export default AppRouter;
