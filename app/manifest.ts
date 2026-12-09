import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'JEXRA — Script to Motion Video',
    short_name: 'JEXRA',
    description:
      'Mobile-first studio that turns a script into a motion-graphics video in your browser.',
    start_url: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#0A0C10',
    theme_color: '#0A0C10',
    lang: 'en',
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
