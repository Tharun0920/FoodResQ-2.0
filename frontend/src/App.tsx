/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import type { UserRole } from './lib/api';
import { LandingPage } from './pages/LandingPage';
import { ForgotPasswordPage, LoginPage, RegisterPage, ResetPasswordPage } from './pages/AuthPages';
import {
  AdminDashboard,
  DonorDashboard,
  ManagerDashboard,
  RecipientDashboard,
} from './pages/RoleDashboards';

function RoleProtectedRoute({
  allowedRole,
  children,
}: {
  allowedRole: UserRole;
  children: React.ReactNode;
}) {
  const { user, loadingUser } = useAuth();
  if (loadingUser) {
    return <div className="min-h-screen flex items-center justify-center text-xs text-slate-500">Restoring session...</div>;
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  if (user.role !== allowedRole) {
    return <Navigate to={`/dashboard/${user.role}`} replace />;
  }
  return <>{children}</>;
}

function PublicOnlyRoute({ children }: { children: React.ReactNode }) {
  const { user, loadingUser } = useAuth();
  if (loadingUser) {
    return <div className="min-h-screen flex items-center justify-center text-xs text-slate-500">Checking session...</div>;
  }
  if (user) {
    return <Navigate to={`/dashboard/${user.role}`} replace />;
  }
  return <>{children}</>;
}

function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route
        path="/login"
        element={
          <PublicOnlyRoute>
            <LoginPage />
          </PublicOnlyRoute>
        }
      />
      <Route
        path="/register"
        element={
          <PublicOnlyRoute>
            <RegisterPage />
          </PublicOnlyRoute>
        }
      />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />

      <Route
        path="/dashboard/admin"
        element={
          <RoleProtectedRoute allowedRole="admin">
            <AdminDashboard />
          </RoleProtectedRoute>
        }
      />
      <Route
        path="/dashboard/manager"
        element={
          <RoleProtectedRoute allowedRole="manager">
            <ManagerDashboard />
          </RoleProtectedRoute>
        }
      />
      <Route
        path="/dashboard/donor"
        element={
          <RoleProtectedRoute allowedRole="donor">
            <DonorDashboard />
          </RoleProtectedRoute>
        }
      />
      <Route
        path="/dashboard/recipient"
        element={
          <RoleProtectedRoute allowedRole="recipient">
            <RecipientDashboard />
          </RoleProtectedRoute>
        }
      />

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <ThemeProvider><BrowserRouter>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </BrowserRouter></ThemeProvider>
  );
}
