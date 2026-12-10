import React, { useState } from 'react';
import {
  CalendarClock,
  ClipboardList,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  Settings,
  ShoppingBag,
  UtensilsCrossed,
  Warehouse,
  X,
} from 'lucide-react';
import { useMarketplace } from '../../context/MarketplaceContext';
import { GeteasilyLogo } from '../common/GeteasilyLogo';
import { AdminDashboard } from './AdminDashboard';
import { AdminOrders } from './AdminOrders';
import { AdminProducts } from './AdminProducts';
import { AdminInventory } from './AdminInventory';
import {
  AdminPickupSchedule,
  AdminProductionTasks,
  AdminShopSettings,
} from './AdminOperations';

const NAV_ITEMS: {
  path: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { path: '/admin', label: 'Dashboard', icon: LayoutDashboard },
  { path: '/admin/orders', label: 'Orders', icon: ShoppingBag },
  { path: '/admin/products', label: 'Products', icon: Package },
  { path: '/admin/inventory', label: 'Inventory', icon: Warehouse },
  { path: '/admin/production', label: 'Production Tasks', icon: UtensilsCrossed },
  { path: '/admin/pickup', label: 'Pickup Schedule', icon: CalendarClock },
  { path: '/admin/settings', label: 'Shop Settings', icon: Settings },
];

export function AdminLayout() {
  const {
    currentPath,
    navigate,
    currentUser,
    logout,
    shops,
    primaryShopId,
    orders,
    products,
    rawMaterials,
    productionTasks,
  } = useMarketplace();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const shop = shops.find((s) => s.id === primaryShopId)!;

  const pendingOrdersCount = orders.filter(
    (o) => o.shopId === primaryShopId && o.status !== 'Picked Up'
  ).length;

  const lowStockFinished = products.filter(
    (p) =>
      p.shopId === primaryShopId &&
      p.productType === 'Ready-Made' &&
      (p.stockCount ?? 0) <= (p.lowStockThreshold ?? 5)
  ).length;

  const lowStockRaw = rawMaterials.filter(
    (m) => m.shopId === primaryShopId && m.quantity <= m.parLevel
  ).length;

  const activeTasksCount = productionTasks.filter(
    (t) => t.shopId === primaryShopId && t.status !== 'Completed'
  ).length;

  const currentLabel =
    NAV_ITEMS.find((n) => n.path === currentPath)?.label || 'Dashboard';

  const getBadgeCount = (path: string): number | null => {
    if (path === '/admin/orders') return pendingOrdersCount || null;
    if (path === '/admin/inventory') return lowStockFinished + lowStockRaw || null;
    if (path === '/admin/production') return activeTasksCount || null;
    return null;
  };

  const SidebarContent = (
    <div className="flex h-full flex-col justify-between bg-white border-r border-[#E5E6F0]">
      <div>
        <div className="border-b border-[#E5E6F0] px-5 py-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <GeteasilyLogo size="sm" />
            <span className="text-[11px] font-semibold tracking-wide text-[#584AB7]">
              Seller Hub
            </span>
          </div>
          <div className="rounded-lg bg-[#F8F8FB] border border-[#E8E9F4] px-3 py-2">
            <p className="text-[11px] font-medium text-[#6E6D82]">
              Active Shop
            </p>
            <p className="mt-0.5 text-sm font-semibold text-[#171625] truncate">
              {shop.name}
            </p>
          </div>
        </div>

        <nav aria-label="Shop admin navigation" className="p-3 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = currentPath === item.path;
            const count = getBadgeCount(item.path);

            return (
              <button
                key={item.path}
                type="button"
                onClick={() => {
                  navigate(item.path);
                  setMobileMenuOpen(false);
                }}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-sm font-medium transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#584AB7] text-white'
                    : 'text-[#57566B] hover:bg-[#F3F2FC] hover:text-[#171625]'
                }`}
              >
                <span className="flex items-center gap-2.5 whitespace-nowrap">
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      active ? 'text-[#F9D448]' : 'text-[#6E6D82]'
                    }`}
                  />
                  <span>{item.label}</span>
                </span>
                {count !== null && (
                  <span
                    className={`text-xs tabular-nums font-semibold ${
                      active ? 'text-[#F9D448]' : 'text-[#584AB7]'
                    }`}
                  >
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="border-t border-[#E5E6F0] p-4 space-y-3">
        {currentUser && (
          <div className="px-1">
            <p className="text-xs font-semibold text-[#171625] truncate">
              {currentUser.name}
            </p>
            <p className="text-[11px] text-[#6E6D82] truncate">
              {currentUser.email}
            </p>
          </div>
        )}
        <button
          type="button"
          onClick={logout}
          className="flex w-full items-center justify-center gap-2 rounded-lg border border-[#D4D5E2] bg-[#F8F8FB] px-3 py-2 text-xs font-medium text-[#171625] hover:bg-[#F3F2FC] hover:border-[#584AB7] cursor-pointer"
        >
          <LogOut className="h-3.5 w-3.5 text-[#584AB7]" />
          <span>Logout</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F8F8FB] text-[#171625] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">
        {SidebarContent}
      </aside>

      {/* Mobile Sidebar Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden bg-black/40">
          <div className="w-64 h-full bg-white flex flex-col">
            <div className="flex items-center justify-between border-b border-[#E5E6F0] px-4 py-3">
              <div className="flex items-center gap-2">
                <GeteasilyLogo size="sm" />
                <span className="text-xs font-semibold text-[#584AB7]">
                  Seller
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close sidebar"
                className="rounded-md p-1 text-[#57566B] hover:bg-[#F3F2FC]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto">{SidebarContent}</div>
          </div>
        </div>
      )}

      {/* Main Content */}
      <div className="flex flex-1 flex-col min-w-0">
        <header className="sticky top-0 z-30 flex items-center justify-between gap-4 border-b border-[#E5E6F0] bg-white px-4 py-3.5 sm:px-8">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open admin navigation"
              className="lg:hidden rounded-lg border border-[#DCDDE8] p-2 text-[#171625] hover:bg-[#F3F2FC]"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex items-center gap-2 text-sm text-[#6E6D82] truncate">
              <ClipboardList className="hidden sm:block h-4 w-4 text-[#584AB7] shrink-0" />
              <span className="hidden sm:inline font-medium text-[#584AB7]">
                Geteasily Seller
              </span>
              <span className="hidden sm:inline" aria-hidden="true">
                /
              </span>
              <span className="hidden md:inline truncate">{shop.name}</span>
              <span className="hidden md:inline" aria-hidden="true">
                /
              </span>
              <span className="font-semibold text-[#171625] truncate">
                {currentLabel}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={logout}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#D4D5E2] bg-[#F8F8FB] px-3.5 py-1.5 text-xs font-medium text-[#171625] hover:bg-[#F3F2FC] hover:border-[#584AB7] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5 text-[#584AB7]" />
            <span>Logout</span>
          </button>
        </header>

        <main className="flex-1 p-4 sm:p-8 max-w-7xl w-full mx-auto">
          {currentPath === '/admin' && <AdminDashboard />}
          {currentPath === '/admin/orders' && <AdminOrders />}
          {currentPath === '/admin/products' && <AdminProducts />}
          {currentPath === '/admin/inventory' && <AdminInventory />}
          {currentPath === '/admin/production' && <AdminProductionTasks />}
          {currentPath === '/admin/pickup' && <AdminPickupSchedule />}
          {currentPath === '/admin/settings' && <AdminShopSettings />}
        </main>
      </div>
    </div>
  );
}
