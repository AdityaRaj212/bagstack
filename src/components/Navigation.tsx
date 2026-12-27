'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  ArrowLeftRight,
  BarChart3,
  ChevronsUpDown,
  CircleHelp,
  HandCoins,
  Landmark,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquareText,
  Moon,
  PieChart,
  Plus,
  Repeat,
  Search,
  Sun,
  Target,
  TrendingUp,
  Upload,
} from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { ConfirmDialog } from './ConfirmDialog';
import { BrandMark } from './BrandMark';
import { Modal } from './ui';
import { prefersReducedMotion, useSlider } from './motion';

const NAV_GROUPS = [
  {
    items: [
      { href: '/', label: 'Overview', icon: LayoutDashboard },
      { href: '/transactions', label: 'Transactions', icon: ArrowLeftRight },
      { href: '/accounts', label: 'Accounts', icon: Landmark },
    ],
  },
  {
    label: 'Plan',
    items: [
      { href: '/budgets', label: 'Budgets', icon: PieChart },
      { href: '/goals', label: 'Goals', icon: Target },
      { href: '/subscriptions', label: 'Subscriptions', icon: Repeat },
      { href: '/loans', label: 'Loans and EMIs', icon: HandCoins },
    ],
  },
  {
    label: 'Review',
    items: [
      { href: '/investments', label: 'Investments', icon: TrendingUp },
      { href: '/reports', label: 'Reports', icon: BarChart3 },
      { href: '/assistant', label: 'Assistant', icon: MessageSquareText },
    ],
  },
];

const initials = (name?: string) =>
  (name || 'User').split(/\s+/).filter(word => /^[\p{L}\p{N}]/u.test(word)).slice(0, 2).map(word => word[0].toUpperCase()).join('') || 'U';

/** Asked from the sidebar, the mobile menu and the demo bar. */
export const SignOutDialog: React.FC<{ isOpen: boolean; onClose: () => void }> = ({ isOpen, onClose }) => {
  const { isDemoMode, logout } = useApp();
  return (
    <ConfirmDialog
      isOpen={isOpen}
      title={isDemoMode ? 'Leave the demo?' : 'Sign out?'}
      message={isDemoMode
        ? 'You will go back to the homepage. You can open the demo again at any time.'
        : 'You will need a new email code to sign in again on this device.'}
      confirmText={isDemoMode ? 'Leave demo' : 'Sign out'}
      variant="info"
      onConfirm={async () => {
        onClose();
        await logout();
      }}
      onCancel={onClose}
    />
  );
};

export const Sidebar = () => {
  const pathname = usePathname();
  const { currentUser, openAccountModal, openHelp, isDemoMode } = useApp();
  const [signingOut, setSigningOut] = useState(false);
  const { box, style } = useSlider<HTMLElement>('a[aria-current="page"]', pathname);

  return (
    <aside className="sidebar">
      <Link href="/" className="brand"><BrandMark /> Bagstack</Link>

      <nav ref={box} aria-label="Main" className={style ? 'has-thumb' : undefined}>
        {style && <span className="thumb" aria-hidden style={style} />}
        {NAV_GROUPS.map((group, index) => (
          <div key={index} className="nav-group">
            {group.label && <div className="nav-group-label">{group.label}</div>}
            {group.items.map(({ href, label, icon: Icon }) => (
              <Link key={href} href={href} className="nav-link" aria-current={pathname === href ? 'page' : undefined}>
                <Icon size={17} aria-hidden /> {label}
              </Link>
            ))}
          </div>
        ))}
      </nav>

      <div className="sidebar-help">
        <button type="button" className="nav-link" onClick={openHelp} aria-haspopup="dialog"><CircleHelp size={17} aria-hidden /> Help</button>
      </div>

      <div className="sidebar-foot cluster" style={{ flexWrap: 'nowrap', gap: '0.25rem' }}>
        <button type="button" className="profile-button" onClick={openAccountModal} title="Switch or manage profiles" style={{ minWidth: 0 }}>
          <span className="avatar" aria-hidden>{initials(currentUser?.name)}</span>
          <span className="row-main">
            <span className="truncate strong" style={{ display: 'block' }}>{currentUser?.name || 'Profile'}</span>
            <span className="truncate small muted" style={{ display: 'block' }}>Switch profile</span>
          </span>
          <ChevronsUpDown size={15} className="muted" aria-hidden />
        </button>
        <button type="button" className="btn-icon" onClick={() => setSigningOut(true)} aria-label={isDemoMode ? 'Leave demo' : 'Sign out'} title={isDemoMode ? 'Leave demo' : 'Sign out'}>
          <LogOut size={16} />
        </button>
      </div>

      <SignOutDialog isOpen={signingOut} onClose={() => setSigningOut(false)} />
    </aside>
  );
};

/** The new theme spreads from the button that was pressed, where the browser can draw it. */
const spreadTheme = (event: React.MouseEvent, change: () => void) => {
  if (!document.startViewTransition || prefersReducedMotion()) return change();
  const { left, top, width, height } = event.currentTarget.getBoundingClientRect();
  const root = document.documentElement;
  root.style.setProperty('--spread-x', `${left + width / 2}px`);
  root.style.setProperty('--spread-y', `${top + height / 2}px`);
  document.startViewTransition(change);
};

export const Topbar = () => {
  const { theme, setTheme, openCommandPalette, openImportModal, openTransactionModal } = useApp();
  const dark = theme === 'dark';

  return (
    <div className="topbar">
      <Link href="/" className="brand"><BrandMark /> Bagstack</Link>
      <button type="button" className="search-trigger" onClick={openCommandPalette} aria-label="Search">
        <Search size={17} aria-hidden />
        <span>Search or jump to…</span>
        <kbd>⌘K</kbd>
      </button>
      <button type="button" className="btn-icon desktop-only" onClick={event => spreadTheme(event, () => setTheme(dark ? 'light' : 'dark'))} aria-label={dark ? 'Use light theme' : 'Use dark theme'} title={dark ? 'Use light theme' : 'Use dark theme'}>
        {dark ? <Sun size={17} /> : <Moon size={17} />}
      </button>
      <button type="button" className="btn-secondary desktop-only" onClick={openImportModal}>
        <Upload size={16} aria-hidden /> Import
      </button>
      <button type="button" className="btn-primary desktop-only" onClick={() => openTransactionModal('expense')} title="Shortcut: N">
        <Plus size={16} aria-hidden /> Add transaction
      </button>
    </div>
  );
};

export const MobileNavigation = () => {
  const pathname = usePathname();
  const { theme, setTheme, openTransactionModal, openAccountModal, openImportModal, openAuthModal, openHelp, currentUser, isDemoMode } = useApp();
  const [moreOpen, setMoreOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const dark = theme === 'dark';

  const tabs = NAV_GROUPS[0].items;
  const more = NAV_GROUPS.slice(1);
  const inMore = more.some(group => group.items.some(item => item.href === pathname));

  const tab = ({ href, label, icon: Icon }: (typeof tabs)[number]) => (
    <Link key={href} href={href} aria-current={pathname === href ? 'page' : undefined}>
      <Icon size={20} aria-hidden /> {label}
    </Link>
  );
  const choose = (action: () => void) => () => {
    setMoreOpen(false);
    action();
  };

  return (
    <>
      <nav className="mobile-bottom-nav" aria-label="Main">
        {tabs.slice(0, 2).map(tab)}
        <button type="button" className="add-tab" onClick={() => openTransactionModal('expense')} aria-label="Add transaction">
          <Plus aria-hidden /> Add
        </button>
        {tabs.slice(2).map(tab)}
        <button type="button" onClick={() => setMoreOpen(true)} aria-haspopup="dialog" aria-current={inMore ? 'page' : undefined}>
          <Menu size={20} aria-hidden /> More
        </button>
      </nav>

      {moreOpen && (
        <Modal title="More" onClose={() => setMoreOpen(false)}>
          <div className="stack">
            <button type="button" className="profile-button" onClick={choose(openAccountModal)}>
              <span className="avatar" aria-hidden>{initials(currentUser?.name)}</span>
              <span className="row-main">
                <span className="truncate strong" style={{ display: 'block' }}>{currentUser?.name || 'Profile'}</span>
                <span className="small muted">Switch or manage profiles</span>
              </span>
              <ChevronsUpDown size={15} className="muted" aria-hidden />
            </button>
            {more.map(group => (
              <div key={group.label}>
                <div className="nav-group-label">{group.label}</div>
                {group.items.map(({ href, label, icon: Icon }) => (
                  <Link key={href} href={href} className="menu-item" aria-current={pathname === href ? 'page' : undefined} onClick={() => setMoreOpen(false)}>
                    <Icon size={18} aria-hidden /> {label}
                  </Link>
                ))}
              </div>
            ))}
            <div>
              <div className="nav-group-label">Settings</div>
              <button type="button" className="menu-item" onClick={choose(openImportModal)}><Upload size={18} aria-hidden /> Import a statement</button>
              <button type="button" className="menu-item" onClick={() => setTheme(dark ? 'light' : 'dark')}>
                {dark ? <Sun size={18} aria-hidden /> : <Moon size={18} aria-hidden />} {dark ? 'Use light theme' : 'Use dark theme'}
              </button>
              <button type="button" className="menu-item" onClick={choose(openHelp)}><CircleHelp size={18} aria-hidden /> Help</button>
              <button type="button" className="menu-item" onClick={choose(() => setSigningOut(true))}>
                <LogOut size={18} aria-hidden /> {isDemoMode ? 'Leave demo' : 'Sign out'}
              </button>
            </div>
            {isDemoMode && <button type="button" className="btn-primary btn-block" onClick={choose(openAuthModal)}>Sign in with email</button>}
          </div>
        </Modal>
      )}

      <SignOutDialog isOpen={signingOut} onClose={() => setSigningOut(false)} />
    </>
  );
};
