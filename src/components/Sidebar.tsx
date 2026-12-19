'use client';

import React, { useEffect, useState } from 'react';
import {
  AuthenticatedSeasonalUser,
  canAccessTab,
  SeasonalTabId,
} from '@/lib/permissions';
import { formatLasVegasDateOnly, formatLasVegasTimeBoth } from '@/lib/timezone';
import { DashboardPayload, IntegrationEnvironmentStatus, StoreScope } from '@/lib/types';

export interface SidebarSection {
  category: string;
  items: Array<{
    id: SeasonalTabId;
    icon: string;
    label: string;
    adminOnly?: boolean;
  }>;
}

export const SIDEBAR_SECTIONS: SidebarSection[] = [
  {
    category: 'OPS OVERVIEW',
    items: [{ id: 'past', icon: '📈', label: 'Past View — Archive' }],
  },
  {
    category: 'PLANNING & CAMPAIGNS',
    items: [{ id: 'forward', icon: '📅', label: 'Forward View & Guardrails' }],
  },
  {
    category: 'INVENTORY & TEAMS',
    items: [
      { id: 'claude', icon: '✨', label: 'Claude AI Layer' },
      { id: 'teams', icon: '📦', label: 'Inventory & Web Teams' },
    ],
  },
  {
    category: 'REPORTS & ACCESS',
    items: [{ id: 'user_access', icon: '🛡️', label: 'User & Access Control', adminOnly: true }],
  },
];

interface SidebarProps {
  activeTab: SeasonalTabId;
  onSelectTab: (tab: SeasonalTabId) => void;
  onLogout: () => void;
  onOpenProfile?: () => void;
  user: AuthenticatedSeasonalUser | null;
  storeScope: StoreScope;
  dataSource: DashboardPayload['source'] | null;
  hasLiveIntegrationData: boolean;
  integrations: IntegrationEnvironmentStatus[];
}

export default function Sidebar({
  activeTab,
  onSelectTab,
  onLogout,
  onOpenProfile,
  user,
  storeScope,
  dataSource,
  hasLiveIntegrationData,
  integrations,
}: SidebarProps) {
  const [lvTime, setLvTime] = useState('');
  const [lvDate, setLvDate] = useState('');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    const updateClock = () => {
      const now = new Date();
      setLvTime(formatLasVegasTimeBoth(now));
      setLvDate(formatLasVegasDateOnly(now));
    };
    updateClock();
    const timer = setInterval(updateClock, 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    document.body.style.overflow = mobileMenuOpen ? 'hidden' : '';
    return () => {
      document.body.style.overflow = '';
    };
  }, [mobileMenuOpen]);

  const filteredSections = SIDEBAR_SECTIONS.map((section) => ({
    ...section,
    items: section.items.filter((item) => canAccessTab(user, item.id)),
  })).filter((section) => section.items.length > 0);

  const allItems = SIDEBAR_SECTIONS.flatMap((s) => s.items);
  const activeItem = allItems.find((i) => i.id === activeTab);
  const activeLabel = activeItem?.label || 'Seasonal Operations Hub';
  const activeIcon = activeItem?.icon || '✨';
  const scopeSuffix = storeScope.toUpperCase();
  const integrationConfigured = (key: string) =>
    integrations.find((item) => item.key === key)?.configured === true;
  const shopifyConfigured =
    integrationConfigured(`SHOPIFY_STORE_DOMAIN_${scopeSuffix}`) &&
    integrationConfigured(`SHOPIFY_ADMIN_TOKEN_${scopeSuffix}`);
  const omnisendConfigured = integrationConfigured(`OMNISEND_API_KEY_${scopeSuffix}`);
  const provenance = !dataSource
    ? 'LOADING SAVED DATA…'
    : dataSource === 'local-fallback'
    ? 'DEMO / LOCAL FALLBACK — NOT LIVE'
    : hasLiveIntegrationData
    ? 'SAVED DATA · LIVE ROWS LABELED'
    : 'SAVED DATA · NO LIVE ROWS LABELED';
  const configLabel = (configured: boolean) =>
    integrations.length === 0
      ? 'status unavailable'
      : configured
      ? 'server config present'
      : 'server config missing';

  function handleTabClick(tabId: SeasonalTabId) {
    onSelectTab(tabId);
    setMobileMenuOpen(false);
  }

  function roleDisplay(role?: string) {
    if (role === 'admin') return 'Super User (Admin)';
    if (role === 'marketing_lead') return 'Marketing Lead';
    if (role === 'web_ops') return 'Web & Ops Team';
    return 'Team Viewer';
  }

  const renderNavList = () => (
    <nav className="side-nav" aria-label="Primary Sidebar Navigation">
      {filteredSections.map((section) => (
        <div key={section.category} className="mt-3 first:mt-1">
          <div
            className="px-2 pb-1 text-[10px] font-extrabold uppercase tracking-[0.07em]"
            style={{ color: '#8D847E' }}
          >
            {section.category}
          </div>
          <div className="flex flex-col gap-0.5">
            {section.items.map((item) => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleTabClick(item.id)}
                  className={`side-nav-btn ${isActive ? 'active' : ''}`}
                  aria-current={isActive ? 'page' : undefined}
                >
                  <span className="w-[18px] text-center text-[15px]">{item.icon}</span>
                  <span className="flex-1">{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </nav>
  );

  const renderWorkspaceStatus = () => (
    <div
      className="mt-3 w-full rounded-xl border p-2.5 text-[10.5px]"
      style={{ background: 'var(--card)', borderColor: 'var(--line)' }}
      aria-label={`${storeScope} workspace and data provenance`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-extrabold uppercase tracking-[0.06em]" style={{ color: '#8D847E' }}>
          Website workspace
        </span>
        <strong style={{ color: 'var(--brown)' }}>{storeScope}</strong>
      </div>
      <p
        className="mb-1.5 mt-1.5 font-black leading-snug"
        style={{ color: dataSource === 'local-fallback' ? '#9b702b' : '#27677a' }}
      >
        {provenance}
      </p>
      <div className="space-y-0.5 font-semibold" style={{ color: 'var(--brown-soft)' }}>
        <p className="m-0">Shopify: {configLabel(shopifyConfigured)}</p>
        <p className="m-0">Omnisend: {configLabel(omnisendConfigured)}</p>
      </div>
      <p className="mb-0 mt-1.5 text-[9px] leading-tight" style={{ color: '#8D847E' }}>
        Config only — not a connection test. Credentials stay server-only.
      </p>
    </div>
  );

  const renderClocks = () => (
    <div
      className="sidebar-clock mt-2 w-full rounded-xl border p-2 text-[11px]"
      style={{ background: 'var(--card)', borderColor: 'var(--line)' }}
    >
      <div
        className="mb-1 text-[9.5px] font-extrabold uppercase tracking-[0.06em]"
        style={{ color: '#F48FB1' }}
      >
        LIVE LAS VEGAS CLOCK (PT)
      </div>
      <div
        className="flex flex-col gap-0.5 rounded-lg border bg-white px-2.5 py-2"
        style={{ borderColor: 'var(--line)' }}
      >
        <div className="flex items-center justify-between text-[10px]" style={{ color: 'var(--brown-soft)' }}>
          <span className="font-semibold">🎰 Las Vegas (PT)</span>
          <span className="font-bold">{lvDate || '--'}</span>
        </div>
        <strong className="tabular-nums text-[12px]" style={{ color: 'var(--brown)' }}>
          {lvTime || '--:--'}
        </strong>
      </div>
    </div>
  );

  const renderUserSection = () =>
    user && (
      <div className="sidebar-user-section mt-auto border-t pt-2" style={{ borderColor: '#F3E8EC' }}>
        <div className="mb-2.5 flex items-center gap-2.5">
          <div
            className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-full text-xs font-black text-white"
            style={{ background: '#38BDF8' }}
          >
            {user.avatar ? (
              <img
                src={user.avatar}
                alt={user.name}
                className="h-full w-full rounded-full object-cover"
              />
            ) : (
              (user.name || 'U').charAt(0).toUpperCase()
            )}
          </div>
          <div className="min-w-0 flex flex-col">
            <strong className="truncate text-xs font-extrabold" style={{ color: '#4A3525' }}>
              {user.bypassMode ? `${storeScope} Operations Team` : user.name || 'Team Member'}
            </strong>
            <span className="text-[10.5px] font-bold" style={{ color: '#F48FB1' }}>
              {roleDisplay(user.role)}
            </span>
          </div>
        </div>
        <div className="mb-2.5 flex gap-2">
          <button
            type="button"
            onClick={() => {
              if (onOpenProfile) onOpenProfile();
              setMobileMenuOpen(false);
            }}
            className="flex-1 rounded-lg border bg-white py-1 text-center text-[11px] font-bold transition hover:bg-[#FDEEF4]"
            style={{ borderColor: '#F3E8EC', color: '#4A3525' }}
          >
            Profile
          </button>
          {!user.bypassMode && (
            <button
              type="button"
              onClick={onLogout}
              className="flex-1 rounded-lg border bg-white py-1 text-center text-[11px] font-bold transition hover:bg-[#FDEEF4]"
              style={{ borderColor: '#F3E8EC', color: '#4A3525' }}
            >
              Log Out
            </button>
          )}
        </div>
        <p className="m-0 text-center text-[9.5px] leading-tight" style={{ color: '#A39A94' }}>
          Seasonal operations for KSC, Jellyland & TKC
        </p>
      </div>
    );

  return (
    <>
      {/* Mobile 2-Row Sticky Top Header (< 1024px) */}
      <header className="mobile-top-header">
        <div
          className="flex w-full items-center justify-between border-b bg-white px-3 py-2.5"
          style={{ borderColor: 'var(--line)' }}
        >
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            aria-label="Open Navigation Menu"
            className="flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-extrabold"
            style={{
              background: 'var(--pink-soft)',
              borderColor: '#FFA3B8',
              color: 'var(--brown)',
            }}
          >
            <span className="text-sm leading-none">☰</span>
            <span className="text-[11px]">Menu</span>
          </button>

          <div className="flex items-center gap-2 whitespace-nowrap">
            <img src="/ksc-logo.png" alt="KSC" className="h-6 w-auto object-contain" />
            <strong className="text-sm font-extrabold" style={{ color: '#4A3525' }}>
              Seasonal Operations Hub
            </strong>
          </div>

          <div
            className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-xs font-black text-white shadow-sm"
            style={{ background: '#38BDF8' }}
            title={user?.name || 'Seasonal operations member'}
          >
            {user?.avatar ? (
              <img
                src={user.avatar}
                alt={user.name}
                className="h-full w-full rounded-full object-cover"
              />
            ) : (
              (user?.name || 'K').charAt(0).toUpperCase()
            )}
          </div>
        </div>

        <div
          className="flex w-full items-center justify-center gap-2 border-b px-3 py-2 text-xs font-semibold"
          style={{
            backgroundColor: '#FFF8FA',
            borderColor: '#F8DCE4',
            color: '#5C3A42',
          }}
        >
          <span>{activeIcon}</span>
          <span>{activeLabel}</span>
        </div>
      </header>

      {/* Mobile Drawer Backdrop & Slide-Over Panel */}
      {mobileMenuOpen && (
        <div
          onClick={() => setMobileMenuOpen(false)}
          className="fixed inset-0 z-[9998] bg-black/45 backdrop-blur-sm lg:hidden"
        />
      )}
      <aside
        className="fixed bottom-0 left-0 top-0 z-[9999] flex w-[min(310px,86vw)] flex-col overflow-hidden bg-white p-4 shadow-2xl transition-transform duration-300 lg:hidden"
        style={{
          transform: mobileMenuOpen ? 'translateX(0)' : 'translateX(-100%)',
        }}
      >
        <div className="sidebar-brand-header relative shrink-0 pt-1 pb-1">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Close Navigation Menu"
            className="absolute right-0 top-0 grid h-8 w-8 place-items-center rounded-full text-sm font-black"
            style={{ background: 'var(--pink-soft)', color: 'var(--brown)' }}
          >
            ✕
          </button>
          <img
            src="/ksc-logo.png"
            alt="Kawaii Slime Company"
            className="sidebar-logo mx-auto block w-full max-w-[200px] py-1 object-contain"
          />
        </div>

        <div className="my-3 border-b border-[#F3D6DF]" />

        <div className="px-1 pb-2 text-center">
          <strong className="block text-[15px] font-extrabold leading-snug" style={{ color: '#4A3525' }}>
            Seasonal Operations Hub
          </strong>
          <span
            className="mt-0.5 block text-[10.5px] font-bold uppercase tracking-[0.07em]"
            style={{ color: '#7B5438' }}
          >
            KSC • JELLYLAND • TKC
          </span>
        </div>

        <div className="sidebar-scroll-content">
          {renderNavList()}
          {renderWorkspaceStatus()}
          {renderClocks()}
        </div>
        {renderUserSection()}
      </aside>

      {/* Desktop Fixed Sidebar (>= 1024px) */}
      <aside className="sidebar desktop-sidebar">
        <div className="sidebar-brand-header shrink-0 pt-1 pb-1 px-1">
          <img
            src="/ksc-logo.png"
            alt="Kawaii Slime Company"
            className="sidebar-logo mx-auto block w-full max-w-[210px] py-1 object-contain"
          />
          <div className="my-3 border-b border-[#F3D6DF]" />
          <div className="px-1 pb-1">
            <strong className="block text-[15px] font-extrabold leading-snug" style={{ color: '#4A3525' }}>
              Seasonal Operations Hub
            </strong>
            <span
              className="mt-0.5 block text-[10.5px] font-bold uppercase tracking-[0.07em]"
              style={{ color: '#7B5438' }}
            >
              KSC • JELLYLAND • TKC
            </span>
          </div>
        </div>

        <div className="sidebar-scroll-content">
          {renderNavList()}
          {renderWorkspaceStatus()}
          {renderClocks()}
        </div>
        {renderUserSection()}
      </aside>
    </>
  );
}
