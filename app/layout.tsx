import type { Metadata, Viewport } from 'next';
import { Hind_Siliguri, JetBrains_Mono, Plus_Jakarta_Sans } from 'next/font/google';
import './globals.css';

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-display',
  display: 'swap',
});

const hindSiliguri = Hind_Siliguri({
  subsets: ['bengali', 'latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-bengali',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500'],
  variable: '--font-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'JEXRA — Script to Motion Graphics',
  description: 'Turn your script into deterministic motion-graphics videos directly in the browser.',
  icons: {
    icon: [
      { url: '/icon.svg', type: 'image/svg+xml' },
      { url: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' },
    ],
    apple: '/apple-touch-icon.png',
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'JEXRA',
  },
  openGraph: {
    title: 'JEXRA — Script to Motion Graphics',
    description: 'Turn your script into deterministic motion-graphics videos directly in the browser.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'JEXRA — Script to Motion Graphics',
    description: 'Turn your script into deterministic motion-graphics videos directly in the browser.',
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#0A0C10',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`${plusJakartaSans.variable} ${hindSiliguri.variable} ${jetbrainsMono.variable} dark`}
    >
      <body
        suppressHydrationWarning
        className="font-sans antialiased bg-[var(--bg-base)] text-[var(--text-primary)] selection:bg-[#FFB454]/25 selection:text-[#F2EFE9] min-h-dvh overflow-x-hidden"
      >
        {children}
      </body>
    </html>
  );
}
