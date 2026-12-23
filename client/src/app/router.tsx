import { createBrowserRouter, Navigate } from 'react-router';
import { AppShell, Gate } from '@/layouts/AppShell';
import { AuthLayout } from '@/layouts/AuthLayout';
import { ForgotPassword, ResetPassword, SignIn } from '@/features/auth/pages';
import { Crash, Missing } from '@/layouts/Problem';

export const router = createBrowserRouter([
  { element: <AuthLayout />, errorElement: <Crash />, children: [{ path: '/sign-in', element: <SignIn /> }, { path: '/forgot-password', element: <ForgotPassword /> }, { path: '/reset-password', element: <ResetPassword /> }] },
  { path: '/login', element: <Navigate to="/sign-in" replace /> },
  { path: '/pos', errorElement: <Crash />, lazy: async () => { const { Pos } = await import('@/features/pos/Pos'); return { Component: () => <Gate><Pos /></Gate> }; } },
  { element: <AppShell />, errorElement: <Crash />, children: [
    { index: true, lazy: async () => ({ Component: (await import('@/features/dashboard/Dashboard')).Dashboard }) },
    { path: '*', element: <Missing /> },
  ] },
]);
