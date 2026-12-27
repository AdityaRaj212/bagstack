import type { Metadata, Viewport } from 'next';
import { Anek_Latin } from 'next/font/google';
import '@/styles/globals.css';
import { AppProvider } from '@/context/AppContext';
import { AppShell } from '@/components/AppShell';
import { TransactionModal } from '@/components/TransactionModal';
import { CommandPalette } from '@/components/CommandPalette';
import { ImportModal } from '@/components/ImportModal';
import { AccountModal } from '@/components/AccountModal';
import { HelpModal } from '@/components/Help';
import { GlobalCategoryModal } from '@/components/CategoryModal';
import { ToastContainer } from '@/components/ToastContainer';
import { Analytics } from '@vercel/analytics/next';
import { SpeedInsights } from '@vercel/speed-insights/next';

// latin-ext carries the rupee sign
const anek = Anek_Latin({ subsets: ['latin', 'latin-ext'], axes: ['wdth'], variable: '--font-anek' });

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#edf1ef' },
    { media: '(prefers-color-scheme: dark)', color: '#0b1312' },
  ],
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export const metadata: Metadata = {
  title: 'Bagstack: accounts, spending and budgets in one place',
  description: 'Track bank accounts, cards, spending, budgets, goals, loans and investments. Import statements that are checked against their own balances.',
  manifest: '/manifest.json',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'Bagstack',
  },
  icons: {
    icon: '/icon.svg',
    apple: '/icon.svg',
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={anek.variable} suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `
              try {
                var saved = localStorage.getItem('fm_theme');
                var prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
                var theme = saved && saved !== 'system' ? saved : (prefersDark ? 'dark' : 'light');
                document.documentElement.setAttribute('data-theme', theme);
              } catch (e) {}
            `,
          }}
        />
      </head>
      <body>
        <AppProvider>
          <AppShell>
            {children}
          </AppShell>
          <TransactionModal />
          <CommandPalette />
          <ImportModal />
          <AccountModal />
          <HelpModal />
          <GlobalCategoryModal />
          <ToastContainer />
        </AppProvider>
        <Analytics />
        <SpeedInsights />
      </body>
    </html>
  );
}
