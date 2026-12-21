import { Suspense, lazy } from 'react'
import type { ComponentType } from 'react'
import { createBrowserRouter, Navigate } from 'react-router-dom'
import { AdminLayout } from '@/components/layout/AdminLayout'
import { Spinner } from '@/components/ui/Spinner'

import { ProtectedRoutes } from './protected-routes'
import { PublicRoutes } from './public-routes'
import { LoginPage } from '@/features/auth/LoginPage'
import { RouteErrorBoundary } from './RouteErrorBoundary'

// Feature pages are code-split so the initial bundle stays lean.
const DashboardPage = lazy(() =>
  import('@/features/dashboard/DashboardPage').then((m) => ({
    default: m.DashboardPage,
  })),
)
const AnalyticsPage = lazy(() =>
  import('@/features/analytics/pages/AnalyticsPage').then((m) => ({
    default: m.AnalyticsPage,
  })),
)
const UsersPage = lazy(() =>
  import('@/features/users/pages/UsersPage').then((m) => ({ default: m.UsersPage })),
)
const UserDetailPage = lazy(() =>
  import('@/features/users/pages/UserDetailPage').then((m) => ({
    default: m.UserDetailPage,
  })),
)
const ProductsPage = lazy(() =>
  import('@/features/products/pages/ProductsPage').then((m) => ({
    default: m.ProductsPage,
  })),
)
const ProductDetailPage = lazy(() =>
  import('@/features/products/pages/ProductDetailPage').then((m) => ({
    default: m.ProductDetailPage,
  })),
)
const OrdersPage = lazy(() =>
  import('@/features/orders/pages/OrdersPage').then((m) => ({ default: m.OrdersPage })),
)
const OrderDetailPage = lazy(() =>
  import('@/features/orders/pages/OrderDetailPage').then((m) => ({
    default: m.OrderDetailPage,
  })),
)
const SettingsPage = lazy(() =>
  import('@/features/settings/pages/SettingsPage').then((m) => ({
    default: m.SettingsPage,
  })),
)
const NotFoundPage = lazy(() =>
  import('@/app/router/NotFoundPage').then((m) => ({ default: m.NotFoundPage })),
)
const NewsletterPage = lazy(() =>
  import('@/features/newsletter/pages/NewsletterPage').then((m) => ({ default: m.NewsletterPage })),
)
const PaymentsPage = lazy(() => import('@/features/payments/pages/PaymentsPage').then((m) => ({ default: m.PaymentsPage })))
const CsvImportPage = lazy(() => import('@/features/product-import/pages/CsvImportPage').then((m) => ({ default: m.CsvImportPage })))
const ImportHistoryPage = lazy(() => import('@/features/product-import/pages/ImportHistoryPage').then((m) => ({ default: m.ImportHistoryPage })))
const PricingApprovalPage = lazy(() => import('@/features/pricing/pages/PricingApprovalPage').then((m) => ({ default: m.PricingApprovalPage })))
const CategoriesPage = lazy(() => import('@/features/categories/pages/CategoriesPage').then((m) => ({ default: m.CategoriesPage })))
const InventoryPage = lazy(() => import('@/features/inventory/pages/InventoryPage').then((m) => ({ default: m.InventoryPage })))
const MessagesPage = lazy(() => import('@/features/messages/pages/MessagesPage').then((m) => ({ default: m.MessagesPage })))
const HomepagePage = lazy(() => import('@/features/homepage/pages/HomepagePage').then((m) => ({ default: m.HomepagePage })))
const ReviewsPage = lazy(() => import('@/features/reviews/pages/ReviewsPage').then((m) => ({ default: m.ReviewsPage })))
const SeasonalCampaignsPage = lazy(() => import('@/features/campaigns/pages/SeasonalCampaignsPage').then((m) => ({ default: m.SeasonalCampaignsPage })))
const EmailManagementPage = lazy(() => import('@/features/email/pages/EmailManagementPage').then((m) => ({ default: m.EmailManagementPage })))
const DatabaseUpdatesPage = lazy(() => import('@/features/database/pages/DatabaseUpdatesPage').then((m) => ({ default: m.DatabaseUpdatesPage })))

const mpPage = <K extends string>(loader: () => Promise<Record<K, ComponentType>>, name: K) => lazy(() => loader().then((m) => ({ default: m[name] })))
const ShopSalesPage = mpPage(() => import('@/features/shop-sales/pages/ShopSalesPage'), 'ShopSalesPage')
const CourierOverviewPage = mpPage(() => import('@/features/courier/pages/CourierOverviewPage'), 'CourierOverviewPage')
const CourierShipmentsPage = mpPage(() => import('@/features/courier/pages/ShipmentsPage'), 'ShipmentsPage')
const CourierShipmentDetailPage = mpPage(() => import('@/features/courier/pages/ShipmentsPage'), 'ShipmentDetailPage')
const CourierPendingPage = mpPage(() => import('@/features/courier/pages/PendingBookingsPage'), 'PendingBookingsPage')
const CourierCodPage = mpPage(() => import('@/features/courier/pages/CodPaymentsPage'), 'CodPaymentsPage')
const CourierExceptionsPage = mpPage(() => import('@/features/courier/pages/ExceptionsPage'), 'ExceptionsPage')
const CourierSettingsPage = mpPage(() => import('@/features/courier/pages/CourierSettingsPage'), 'CourierSettingsPage')
const MarketplaceOverviewPage = mpPage(() => import('@/features/marketplace/pages/MarketplaceOverviewPage'), 'MarketplaceOverviewPage')
const ApplicationsPage = mpPage(() => import('@/features/marketplace/pages/ApplicationsPage'), 'ApplicationsPage')
const ApplicationDetailPage = mpPage(() => import('@/features/marketplace/pages/ApplicationsPage'), 'ApplicationDetailPage')
const SellersPage = mpPage(() => import('@/features/marketplace/pages/SellersPage'), 'SellersPage')
const SellerDetailPage = mpPage(() => import('@/features/marketplace/pages/SellersPage'), 'SellerDetailPage')
const OfficialStorePage = mpPage(() => import('@/features/marketplace/pages/SellersPage'), 'OfficialStorePage')
const ProductApprovalPage = mpPage(() => import('@/features/marketplace/pages/ProductApprovalPage'), 'ProductApprovalPage')
const MarketplaceOrdersPage = mpPage(() => import('@/features/marketplace/pages/MarketplaceOrdersPage'), 'MarketplaceOrdersPage')
const MarketplaceOrderDetailPage = mpPage(() => import('@/features/marketplace/pages/MarketplaceOrdersPage'), 'MarketplaceOrderDetailPage')
const FinancePage = mpPage(() => import('@/features/marketplace/pages/FinancePage'), 'FinancePage')
const StoreChatsPage = mpPage(() => import('@/features/marketplace/pages/ChatsPage'), 'StoreChatsPage')
const FakeReportsPage = mpPage(() => import('@/features/marketplace/pages/TrustPages'), 'FakeReportsPage')
const CustomerWalletsPage = mpPage(() => import('@/features/marketplace/pages/TrustPages'), 'CustomerWalletsPage')
const MarketplaceSettingsPage = mpPage(() => import('@/features/marketplace/pages/MarketplaceSettingsPage'), 'MarketplaceSettingsPage')
const SellerTicketsPage = mpPage(() => import('@/features/marketplace/pages/SupportAuditPages'), 'SellerTicketsPage')
const MarketplaceAuditPage = mpPage(() => import('@/features/marketplace/pages/SupportAuditPages'), 'MarketplaceAuditPage')

function PageFallback() {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '80px 0',
      }}
    >
      <Spinner size={24} label="Loading page" />
    </div>
  )
}

export const router = createBrowserRouter([
  {
    // Public marketing home — the only page intended for search engines.
    path: '/',
    element: <Navigate to="/dashboard" replace />,
  },
  {
    element: <PublicRoutes />,
    errorElement: <RouteErrorBoundary />,
    children: [
      {
        path: '/login',
        // Login is small — bundled eagerly for instant first paint.
        element: <LoginPage />,
        handle: { crumb: 'Sign in' },
      },
    ],
  },
  {
    element: <ProtectedRoutes />,
    errorElement: <RouteErrorBoundary />,
    children: [
      {
        path: '/dashboard',
        element: <AdminLayout />,
        children: [
          {
            index: true,
            element: (
              <Suspense fallback={<PageFallback />}>
                <DashboardPage />
              </Suspense>
            ),
            handle: { crumb: 'Dashboard' },
          },
          {
            path: 'analytics',
            element: (
              <Suspense fallback={<PageFallback />}>
                <AnalyticsPage />
              </Suspense>
            ),
            handle: { crumb: 'Analytics' },
          },
          {
            path: 'users',
            handle: { crumb: 'Customers' },
            children: [
              {
                index: true,
                element: (
                  <Suspense fallback={<PageFallback />}>
                    <UsersPage />
                  </Suspense>
                ),
              },
              {
                path: ':userId',
                element: (
                  <Suspense fallback={<PageFallback />}>
                    <UserDetailPage />
                  </Suspense>
                ),
              },
            ],
          },
          {
            path: 'products',
            handle: { crumb: 'Products' },
            children: [
              {
                index: true,
                element: (
                  <Suspense fallback={<PageFallback />}>
                    <ProductsPage />
                  </Suspense>
                ),
              },
              {
                path: 'import',
                element: <Suspense fallback={<PageFallback />}><CsvImportPage /></Suspense>,
                handle: { crumb: 'CSV Import' },
              },
              {
                path: 'pricing',
                element: <Suspense fallback={<PageFallback />}><PricingApprovalPage /></Suspense>,
                handle: { crumb: 'Pricing & Approval' },
              },
              {
                path: 'import-history',
                element: <Suspense fallback={<PageFallback />}><ImportHistoryPage /></Suspense>,
                handle: { crumb: 'Import History' },
              },
              {
                path: ':productId',
                element: (
                  <Suspense fallback={<PageFallback />}>
                    <ProductDetailPage />
                  </Suspense>
                ),
              },
            ],
          },
          {
            path: 'orders',
            handle: { crumb: 'Orders' },
            children: [
              {
                index: true,
                element: (
                  <Suspense fallback={<PageFallback />}>
                    <OrdersPage />
                  </Suspense>
                ),
              },
              {
                path: ':orderId',
                element: (
                  <Suspense fallback={<PageFallback />}>
                    <OrderDetailPage />
                  </Suspense>
                ),
              },
            ],
          },
          {
            path: 'newsletter',
            element: (
              <Suspense fallback={<PageFallback />}>
                <NewsletterPage />
              </Suspense>
            ),
            handle: { crumb: 'Newsletter' },
          },
          {
            path: 'payments',
            element: <Suspense fallback={<PageFallback />}><PaymentsPage /></Suspense>,
            handle: { crumb: 'Payments' },
          },
          {
            path: 'inventory',
            element: <Suspense fallback={<PageFallback />}><InventoryPage /></Suspense>,
            handle: { crumb: 'Inventory & Arrangements' },
          },
          {
            path: 'shop-sales',
            element: <Suspense fallback={<PageFallback />}><ShopSalesPage /></Suspense>,
            handle: { crumb: 'Shop Sales & Commission' },
          },
          {
            path: 'messages',
            element: <Suspense fallback={<PageFallback />}><MessagesPage /></Suspense>,
            handle: { crumb: 'Customer Messages' },
          },
          {
            path: 'storefront/homepage',
            element: <Suspense fallback={<PageFallback />}><HomepagePage /></Suspense>,
            handle: { crumb: 'Homepage' },
          },
          {
            path: 'reviews',
            element: <Suspense fallback={<PageFallback />}><ReviewsPage /></Suspense>,
            handle: { crumb: 'Reviews' },
          },
          {
            path: 'storefront/campaigns',
            element: <Suspense fallback={<PageFallback />}><SeasonalCampaignsPage /></Suspense>,
            handle: { crumb: 'Seasonal Campaigns' },
          },
          {
            path: 'categories',
            element: <Suspense fallback={<PageFallback />}><CategoriesPage /></Suspense>,
            handle: { crumb: 'Categories' },
          },
          {
            path: 'courier',
            handle: { crumb: 'Courier' },
            children: [
              { index: true, element: <Suspense fallback={<PageFallback />}><CourierOverviewPage /></Suspense> },
              { path: 'shipments/:view', handle: { crumb: 'Shipments' }, element: <Suspense fallback={<PageFallback />}><CourierShipmentsPage /></Suspense> },
              { path: 'shipment/:id', handle: { crumb: 'Shipment' }, element: <Suspense fallback={<PageFallback />}><CourierShipmentDetailPage /></Suspense> },
              { path: 'pending', handle: { crumb: 'Pending bookings' }, element: <Suspense fallback={<PageFallback />}><CourierPendingPage /></Suspense> },
              { path: 'exceptions', handle: { crumb: 'Delivery exceptions' }, element: <Suspense fallback={<PageFallback />}><CourierExceptionsPage /></Suspense> },
              { path: 'cod', handle: { crumb: 'COD payments' }, element: <Suspense fallback={<PageFallback />}><CourierCodPage /></Suspense> },
              { path: 'settings', handle: { crumb: 'Settings' }, element: <Suspense fallback={<PageFallback />}><CourierSettingsPage /></Suspense> },
            ],
          },
          {
            path: 'marketplace',
            handle: { crumb: 'Marketplace' },
            children: [
              { index: true, element: <Suspense fallback={<PageFallback />}><MarketplaceOverviewPage /></Suspense> },
              { path: 'applications', handle: { crumb: 'Applications' }, children: [
                { index: true, element: <Suspense fallback={<PageFallback />}><ApplicationsPage /></Suspense> },
                { path: ':id', element: <Suspense fallback={<PageFallback />}><ApplicationDetailPage /></Suspense> },
              ] },
              { path: 'sellers', handle: { crumb: 'Sellers' }, children: [
                { index: true, element: <Suspense fallback={<PageFallback />}><SellersPage /></Suspense> },
                { path: ':id', element: <Suspense fallback={<PageFallback />}><SellerDetailPage /></Suspense> },
              ] },
              { path: 'official-store', handle: { crumb: 'Official store' }, element: <Suspense fallback={<PageFallback />}><OfficialStorePage /></Suspense> },
              { path: 'products', handle: { crumb: 'Product approval' }, element: <Suspense fallback={<PageFallback />}><ProductApprovalPage /></Suspense> },
              { path: 'orders', handle: { crumb: 'Seller orders' }, children: [
                { index: true, element: <Suspense fallback={<PageFallback />}><MarketplaceOrdersPage /></Suspense> },
                { path: ':id', element: <Suspense fallback={<PageFallback />}><MarketplaceOrderDetailPage /></Suspense> },
              ] },
              { path: 'finance', handle: { crumb: 'Finance' }, element: <Suspense fallback={<PageFallback />}><FinancePage /></Suspense> },
              { path: 'chats', handle: { crumb: 'Store chats' }, element: <Suspense fallback={<PageFallback />}><StoreChatsPage /></Suspense> },
              { path: 'fake-reports', handle: { crumb: 'Fake product reports' }, element: <Suspense fallback={<PageFallback />}><FakeReportsPage /></Suspense> },
              { path: 'wallets', handle: { crumb: 'Customer wallets' }, element: <Suspense fallback={<PageFallback />}><CustomerWalletsPage /></Suspense> },
              { path: 'tickets', handle: { crumb: 'Seller support' }, element: <Suspense fallback={<PageFallback />}><SellerTicketsPage /></Suspense> },
              { path: 'audit', handle: { crumb: 'Audit log' }, element: <Suspense fallback={<PageFallback />}><MarketplaceAuditPage /></Suspense> },
              { path: 'settings', handle: { crumb: 'Settings' }, element: <Suspense fallback={<PageFallback />}><MarketplaceSettingsPage /></Suspense> },
            ],
          },
          {
            path: 'system/database',
            element: <Suspense fallback={<PageFallback />}><DatabaseUpdatesPage /></Suspense>,
            handle: { crumb: 'Database & Updates' },
          },
          {
            path: 'system/email',
            element: <Suspense fallback={<PageFallback />}><EmailManagementPage /></Suspense>,
            handle: { crumb: 'Email Management' },
          },
          {
            path: 'settings',
            element: (
              <Suspense fallback={<PageFallback />}>
                <SettingsPage />
              </Suspense>
            ),
            handle: { crumb: 'Settings' },
          },
        ],
      },
    ],
  },
  {
    path: '*',
    element: (
      <Suspense fallback={<PageFallback />}>
        <NotFoundPage />
      </Suspense>
    ),
  },
])
