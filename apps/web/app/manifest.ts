import type { MetadataRoute } from 'next'

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'Pin',
    short_name: 'Pin',
    description: 'Find the pages you pinned, on any device.',
    start_url: '/',
    display: 'standalone',
    background_color: '#fbfcfc',
    theme_color: '#0f4358',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }
}
