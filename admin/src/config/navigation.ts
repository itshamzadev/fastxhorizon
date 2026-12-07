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
