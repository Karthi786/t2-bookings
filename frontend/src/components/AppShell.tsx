'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  LayoutDashboard,
  MessageSquareText,
  Package,
  Users,
  BarChart3,
  LogOut,
  Menu,
  X,
  Plus,
  UserPlus,
  Search,
} from 'lucide-react';
import { useAuth } from './AuthProvider';
import { BrandLogo } from './BrandLogo';
import { Spinner } from './ui';
import { apiRequest } from '@/lib/api';

const PRIMARY_NAV = [
  { href: '/dashboard', label: 'Overview', icon: LayoutDashboard },
  { href: '/enquiries', label: 'Enquiries', icon: MessageSquareText },
  { href: '/packages', label: 'Packages', icon: Package },
  { href: '/customers', label: 'Customers', icon: Users },
  { href: '/analytics', label: 'Analytics', icon: BarChart3 },
];

function getModuleLabel(pathname: string): string {
  if (pathname.startsWith('/enquiries/new')) return 'Enquiries / New enquiry';
  if (pathname.startsWith('/enquiries/')) return 'Enquiries / Details';
  if (pathname.startsWith('/enquiries')) return 'Enquiries';
  if (pathname.startsWith('/packages/new')) return 'Packages / New package';
  if (pathname.startsWith('/packages/')) return 'Packages / Details';
  if (pathname.startsWith('/packages')) return 'Packages';
  if (pathname.startsWith('/customers/new')) return 'Customers / New registration';
  if (pathname.startsWith('/customers/')) return 'Customers / Profile';
  if (pathname.startsWith('/customers')) return 'Customers';
  if (pathname.startsWith('/bookings/')) return 'Bookings / Record';
  if (pathname.startsWith('/analytics')) return 'Analytics';
  return 'Overview';
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'T2';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[parts.length - 1]![0] ?? ''}`.toUpperCase();
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, loading, logout } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [headerSearch, setHeaderSearch] = useState('');
  const [enquiryAttentionCount, setEnquiryAttentionCount] = useState(0);

  useEffect(() => {
    if (!user) return;
    let active = true;
    apiRequest<{ attentionCount: number }>('/api/enquiries/reminders/summary')
      .then((res) => {
        if (active) setEnquiryAttentionCount(Number(res.attentionCount ?? 0));
      })
      .catch(() => {
        // Ignore transient badge fetch errors
      });
    return () => {
      active = false;
    };
  }, [user, pathname]);

  const handleHeaderSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const q = headerSearch.trim();
    router.push(q ? `/analytics?search=${encodeURIComponent(q)}` : '/analytics');
  };

  useEffect(() => {
    if (!loading && !user) {
      router.replace('/login');
    }
  }, [loading, user, router]);

  if (loading || !user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#f3f4f6]">
        <Spinner label="Verifying session..." />
      </div>
    );
  }

  const moduleTitle = getModuleLabel(pathname);

  return (
    <div className="min-h-screen bg-[#f3f4f6] flex">
      {/* Dark CRM Navigation Rail (Zoho CRM / Salesforce authority) */}
      <aside
        className={`${
          mobileOpen ? 'fixed inset-y-0 left-0 z-40 flex' : 'hidden'
        } lg:sticky lg:top-0 lg:flex h-screen w-[228px] shrink-0 flex-col bg-[#1d2430] text-[#cbd3df] select-none`}
      >
        {/* Brand Header */}
        <div className="flex h-12 items-center justify-between px-4 border-b border-white/10">
          <Link
            href="/dashboard"
            onClick={() => setMobileOpen(false)}
            className="flex items-center gap-2 text-white"
          >
            <BrandLogo size="sm" showWordmark dark />
          </Link>
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="lg:hidden rounded p-1 text-neutral-400 hover:text-white"
            aria-label="Close navigation menu"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Navigation Links */}
        <nav className="flex-1 overflow-y-auto py-3 px-2 space-y-0.5" aria-label="Primary navigation">
          {PRIMARY_NAV.map((item) => {
            const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                className={`relative flex items-center gap-2.5 rounded-md px-3 py-2 text-base font-medium transition-colors ${
                  active
                    ? 'bg-white/10 text-white'
                    : 'text-[#b7c0ce] hover:bg-white/[0.06] hover:text-white'
                }`}
              >
                {active ? (
                  <span
                    className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r bg-primary-500"
                    aria-hidden="true"
                  />
                ) : null}
                <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-primary-400' : 'text-[#8e98a8]'}`} />
                <span className="flex-1 truncate">{item.label}</span>
                {item.href === '/enquiries' && enquiryAttentionCount > 0 ? (
                  <span
                    className="inline-flex min-w-[18px] items-center justify-center rounded-full bg-primary-500 px-1.5 py-0.5 text-[11px] font-bold leading-none text-white tabular-nums"
                    title={`${enquiryAttentionCount} follow-up${enquiryAttentionCount === 1 ? '' : 's'} due or overdue`}
                  >
                    {enquiryAttentionCount > 99 ? '99+' : enquiryAttentionCount}
                  </span>
                ) : null}
              </Link>
            );
          })}
        </nav>

        {/* Signed-in User Footer */}
        <div className="border-t border-white/10 p-3">
          <div className="flex items-center gap-2.5 px-1.5 py-1">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-white/15 text-xs font-bold text-white shrink-0">
              {getInitials(user.fullName)}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-white leading-tight">{user.fullName}</p>
              <p className="truncate text-xs text-[#8e98a8] capitalize leading-tight mt-0.5">
                {user.role}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void logout()}
            className="mt-2 flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-sm font-medium text-[#b7c0ce] transition-colors hover:bg-white/10 hover:text-white"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign out
          </button>
        </div>
      </aside>

      {/* Mobile backdrop */}
      {mobileOpen ? (
        <div
          className="fixed inset-0 z-30 bg-neutral-950/50 lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      ) : null}

      {/* Right Workspace: Fixed slim top command bar + scrollable content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-20 flex h-12 shrink-0 items-center justify-between gap-3 border-b border-neutral-200 bg-white px-4 sm:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden rounded-md p-1.5 text-neutral-600 hover:bg-neutral-100"
              aria-label="Open navigation menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <span className="text-base font-medium text-neutral-700 truncate">{moduleTitle}</span>
          </div>

          <div className="flex items-center gap-2">
            <form
              onSubmit={handleHeaderSearch}
              className="hidden md:flex items-center relative"
              role="search"
            >
              <Search className="h-3.5 w-3.5 text-neutral-400 absolute left-2.5 pointer-events-none" />
              <input
                type="search"
                value={headerSearch}
                onChange={(e) => setHeaderSearch(e.target.value)}
                placeholder="Search ID, name, mobile..."
                aria-label="Search bookings"
                className="w-[210px] lg:w-[240px] rounded-md border border-neutral-200 bg-[#f8f9fb] pl-8 pr-2.5 py-1.5 text-sm text-neutral-800 placeholder:text-neutral-400 transition-colors focus:bg-white focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100"
              />
            </form>
            <Link
              href="/packages/new"
              className="hidden sm:inline-flex t2-btn-secondary py-1.5 px-3 text-sm"
            >
              <Plus className="h-3.5 w-3.5" />
              New package
            </Link>
            <Link
              href="/customers/new"
              className="t2-btn-primary py-1.5 px-3 text-sm"
            >
              <UserPlus className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">New customer</span>
              <span className="sm:hidden">New</span>
            </Link>
          </div>
        </header>

        <main className="flex-1 min-w-0 px-4 py-5 sm:px-6">
          <div className="mx-auto max-w-[1440px]">{children}</div>
        </main>
      </div>
    </div>
  );
}
