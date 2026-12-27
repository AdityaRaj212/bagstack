'use client';

import React, { useState } from 'react';
import { usePathname } from 'next/navigation';
import { useApp } from '@/context/AppContext';
import { MobileNavigation, Sidebar, SignOutDialog, Topbar } from './Navigation';
import { AuthModal } from './AuthModal';
import { BrandMark } from './BrandMark';
import { LoadingScreen } from './LoadingScreen';

export const AppShell = ({ children }: { children: React.ReactNode }) => {
  const pathname = usePathname();
  const {
    isAuthenticated,
    isDemoMode,
    isAuthModalOpen,
    closeAuthModal,
    openAuthModal,
    enterDemoMode,
    authChecked,
    isAsyncOperationRunning,
  } = useApp();
  const [leavingDemo, setLeavingDemo] = useState(false);

  if (!authChecked) return <LoadingScreen message="Checking your session" />;

  // The homepage is public: the landing page brings its own header
  if (pathname === '/' && !isAuthenticated) {
    return (
      <>
        {children}
        <AuthModal isOpen={isAuthModalOpen} onClose={closeAuthModal} />
      </>
    );
  }

  if (!isAuthenticated) {
    return (
      <main style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: '1.5rem' }}>
        <div className="stack" style={{ width: '100%', maxWidth: 360 }}>
          <BrandMark size={36} />
          <div>
            <h1 style={{ fontSize: '1.375rem' }}>Sign in to see this page</h1>
            <p className="secondary" style={{ marginTop: '0.25rem' }}>Your accounts and transactions are only shown to you.</p>
          </div>
          <div className="stack stack-sm">
            <button type="button" className="btn-primary" onClick={openAuthModal}>Sign in with email</button>
            <button type="button" className="btn-secondary" onClick={enterDemoMode}>Open the demo</button>
          </div>
        </div>
        <AuthModal isOpen={isAuthModalOpen} onClose={closeAuthModal} />
      </main>
    );
  }

  return (
    <>
      {isAsyncOperationRunning && <div className="top-loading-bar" />}
      <div className="app-layout">
        <Sidebar />
        <div style={{ minWidth: 0 }}>
          {isDemoMode && (
            <div className="demo-bar">
              <span>This is a demo with sample data. Anyone using it sees the same records.</span>
              <span className="cluster" style={{ gap: '1rem' }}>
                <button type="button" className="link" onClick={openAuthModal}>Sign in</button>
                <button type="button" className="link" onClick={() => setLeavingDemo(true)}>Leave demo</button>
              </span>
            </div>
          )}
          <Topbar />
          <main className="main-content">{children}</main>
        </div>
        <MobileNavigation />
      </div>
      <AuthModal isOpen={isAuthModalOpen} onClose={closeAuthModal} />
      <SignOutDialog isOpen={leavingDemo} onClose={() => setLeavingDemo(false)} />
    </>
  );
};
