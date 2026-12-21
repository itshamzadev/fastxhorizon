import {
  BadgePercent,
  BarChart3,
  Database,
  MailCheck,
  Boxes,
  FolderTree,
  History,
  House,
  MessageSquare,
  Upload,
  LayoutDashboard,
  Mail,
  CreditCard,
  Package,
  Settings,
  ShoppingCart,
  Users,
  Star,
  Sparkles,
  Store,
  ClipboardCheck,
  PackageCheck,
  Truck,
  Wallet,
  LifeBuoy,
  ScrollText,
  SlidersHorizontal,
  Building2,
  Route,
  PackageSearch,
  PackagePlus,
  Navigation,
  CheckCircle2,
  AlertTriangle,
  Undo2,
  Ban,
  Banknote,
  Settings2,
  Gauge,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

export interface NavItem {
  label: string
  to: string
  icon: LucideIcon
  /** When true, only this exact path is active (not nested routes). */
  end?: boolean
  superAdminOnly?: boolean
  /** Show a live count next to the label (e.g. new customer messages). */
  count?: 'newMessages'
}

export interface NavSection {
  id: string
  /** Omit for an unlabeled group. */
  label?: string
  items: NavItem[]
}

/**
 * Sidebar navigation is data-driven so adding a section or feature route is a
 * one-line change here — no layout component edits required.
 */
export const NAV_SECTIONS: NavSection[] = [
  {
    id: 'overview',
    label: 'Overview',
    items: [
      { label: 'Dashboard', to: '/dashboard', icon: LayoutDashboard, end: true },
      { label: 'Analytics', to: '/dashboard/analytics', icon: BarChart3 },
    ],
  },
  {
    id: 'sales',
    label: 'Sales',
    items: [
      { label: 'Orders', to: '/dashboard/orders', icon: ShoppingCart },
      { label: 'Shop Sales & Commission', to: '/dashboard/shop-sales', icon: Banknote },
      { label: 'Payments', to: '/dashboard/payments', icon: CreditCard },
      { label: 'Customers', to: '/dashboard/users', icon: Users },
    ],
  },
  {
    id: 'catalog',
    label: 'Catalog',
    items: [
      { label: 'Products', to: '/dashboard/products', icon: Package, end: true },
      { label: 'Pricing & Approval', to: '/dashboard/products/pricing', icon: BadgePercent },
      { label: 'Inventory', to: '/dashboard/inventory', icon: Boxes },
      { label: 'CSV Import', to: '/dashboard/products/import', icon: Upload },
      { label: 'Import History', to: '/dashboard/products/import-history', icon: History },
      { label: 'Categories', to: '/dashboard/categories', icon: FolderTree, superAdminOnly: true },
      { label: 'Reviews', to: '/dashboard/reviews', icon: Star },
    ],
  },
  {
    id: 'courier',
    label: 'Courier Management',
    items: [
      { label: 'Courier Overview', to: '/dashboard/courier', icon: Gauge, end: true },
      { label: 'All Shipments', to: '/dashboard/courier/shipments/all', icon: PackageSearch },
      { label: 'Pending Bookings', to: '/dashboard/courier/pending', icon: PackagePlus },
      { label: 'Booked', to: '/dashboard/courier/shipments/booked', icon: Truck },
      { label: 'In Transit', to: '/dashboard/courier/shipments/in_transit', icon: Route },
      { label: 'Out for Delivery', to: '/dashboard/courier/shipments/out_for_delivery', icon: Navigation },
      { label: 'Delivered', to: '/dashboard/courier/shipments/delivered', icon: CheckCircle2 },
      { label: 'Failed Deliveries', to: '/dashboard/courier/shipments/failed', icon: AlertTriangle },
      { label: 'Delivery Exceptions', to: '/dashboard/courier/exceptions', icon: LifeBuoy },
      { label: 'Returned', to: '/dashboard/courier/shipments/returned', icon: Undo2 },
      { label: 'Cancelled', to: '/dashboard/courier/shipments/cancelled', icon: Ban },
      { label: 'COD Payments', to: '/dashboard/courier/cod', icon: Banknote },
      { label: 'Courier Settings', to: '/dashboard/courier/settings', icon: Settings2 },
    ],
  },
  {
    id: 'marketplace',
    label: 'Marketplace',
    items: [
      { label: 'Marketplace Overview', to: '/dashboard/marketplace', icon: Store, end: true },
      { label: 'Seller Applications', to: '/dashboard/marketplace/applications', icon: ClipboardCheck },
      { label: 'Sellers', to: '/dashboard/marketplace/sellers', icon: Users },
      { label: 'Official Store', to: '/dashboard/marketplace/official-store', icon: Building2 },
      { label: 'Product Approval', to: '/dashboard/marketplace/products', icon: PackageCheck },
      { label: 'Seller Orders', to: '/dashboard/marketplace/orders', icon: Truck },
      { label: 'Seller Finance', to: '/dashboard/marketplace/finance', icon: Wallet },
      { label: 'Store Chats', to: '/dashboard/marketplace/chats', icon: MessageSquare },
      { label: 'Fake Product Reports', to: '/dashboard/marketplace/fake-reports', icon: Ban },
      { label: 'Customer Wallets', to: '/dashboard/marketplace/wallets', icon: Banknote },
      { label: 'Seller Support', to: '/dashboard/marketplace/tickets', icon: LifeBuoy },
      { label: 'Marketplace Audit', to: '/dashboard/marketplace/audit', icon: ScrollText },
      { label: 'Marketplace Settings', to: '/dashboard/marketplace/settings', icon: SlidersHorizontal },
    ],
  },
  {
    id: 'customers',
    label: 'Customer care & marketing',
    items: [
      { label: 'Customer Messages', to: '/dashboard/messages', icon: MessageSquare, count: 'newMessages' },
      { label: 'Newsletter', to: '/dashboard/newsletter', icon: Mail },
    ],
  },
  {
    id: 'storefront',
    label: 'Storefront',
    items: [
      { label: 'Homepage', to: '/dashboard/storefront/homepage', icon: House },
      { label: 'Seasonal Campaigns', to: '/dashboard/storefront/campaigns', icon: Sparkles },
    ],
  },
  {
    id: 'system',
    label: 'System Management',
    items: [
      { label: 'Database & Updates', to: '/dashboard/system/database', icon: Database, superAdminOnly: true },
      { label: 'Email Management', to: '/dashboard/system/email', icon: MailCheck, superAdminOnly: true },
    ],
  },
  {
    id: 'account',
    label: 'Account',
    items: [{ label: 'Settings', to: '/dashboard/settings', icon: Settings }],
  },
]
