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
    { path: 'sales', lazy: async () => ({ Component: (await import('@/features/sales/Sales')).SalesList }) }, { path: 'sales/:id', lazy: async () => ({ Component: (await import('@/features/sales/Sales')).SaleDetail }) },
    { path: 'returns', lazy: async () => ({ Component: (await import('@/features/sales/Returns')).ReturnsList }) }, { path: 'returns/:id', lazy: async () => ({ Component: (await import('@/features/sales/Returns')).ReturnDetail }) },
    { path: 'orders', lazy: async () => ({ Component: (await import('@/features/sales/Orders')).OrdersList }) }, { path: 'orders/:id', lazy: async () => ({ Component: (await import('@/features/sales/Orders')).OrderDetail }) },
    { path: 'shifts', lazy: async () => ({ Component: (await import('@/features/sales/Shifts')).ShiftsList }) }, { path: 'shifts/:id', lazy: async () => ({ Component: (await import('@/features/sales/Shifts')).ShiftDetail }) },
    { path: 'products', lazy: async () => ({ Component: (await import('@/features/catalog/Products')).ProductsList }) }, { path: 'products/new', lazy: async () => ({ Component: (await import('@/features/catalog/Product')).ProductEdit }) }, { path: 'products/:id', lazy: async () => ({ Component: (await import('@/features/catalog/Product')).ProductDetail }) }, { path: 'products/:id/edit', lazy: async () => ({ Component: (await import('@/features/catalog/Product')).ProductEdit }) },
    { path: 'categories', lazy: async () => ({ Component: (await import('@/features/catalog/Organise')).Organise }) }, { path: 'prices', lazy: async () => ({ Component: (await import('@/features/catalog/Prices')).Prices }) }, { path: 'labels', lazy: async () => ({ Component: (await import('@/features/catalog/Labels')).Labels }) }, { path: 'coupons', lazy: async () => ({ Component: (await import('@/features/catalog/Coupons')).Coupons }) },
    { path: '*', element: <Missing /> },
  ] },
]);
