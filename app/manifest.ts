import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'JEXRA — স্ক্রিপ্ট থেকে মোশন-গ্রাফিক্স ভিডিও',
    short_name: 'JEXRA',
    description:
      'স্ক্রিপ্ট থেকে মোশন-গ্রাফিক্স ভিডিও তৈরির মোবাইল-ফার্স্ট স্টুডিও।',
    start_url: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#0C0E14',
    theme_color: '#0C0E14',
    lang: 'bn',
    icons: [
      {
        src: '/pwa-192x192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/pwa-512x512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/pwa-maskable-512x512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  };
}
