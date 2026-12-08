import type { Metadata, Viewport } from 'next';
import { Hind_Siliguri, JetBrains_Mono, Plus_Jakarta_Sans } from 'next/font/google';
import './globals.css';

const hindSiliguri = Hind_Siliguri({
  subsets: ['bengali', 'latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-bengali',
  display: 'swap',
});

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-display',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500'],
  variable: '--font-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'JEXRA — স্ক্রিপ্ট থেকে মোশন-গ্রাফিক্স ভিডিও',
  description: 'স্ক্রিপ্ট থেকে মোশন-গ্রাফিক্স ভিডিও তৈরির মোবাইল-ফার্স্ট স্টুডিও।',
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
    title: 'JEXRA — স্ক্রিপ্ট থেকে মোশন-গ্রাফিক্স ভিডিও',
    description: 'স্ক্রিপ্ট থেকে মোশন-গ্রাফিক্স ভিডিও তৈরির মোবাইল-ফার্স্ট স্টুডিও।',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'JEXRA — স্ক্রিপ্ট থেকে মোশন-গ্রাফিক্স ভিডিও',
    description: 'স্ক্রিপ্ট থেকে মোশন-গ্রাফিক্স ভিডিও তৈরির মোবাইল-ফার্স্ট স্টুডিও।',
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#0C0E14',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="bn"
      className={`${hindSiliguri.variable} ${plusJakartaSans.variable} ${jetbrainsMono.variable} dark`}
    >
      <body
        suppressHydrationWarning
        className="font-sans antialiased bg-[#0C0E14] text-[#F3F4F8] selection:bg-[#6D6AF6]/30 selection:text-white min-h-dvh overflow-x-hidden"
      >
        {children}
      </body>
    </html>
  );
}
