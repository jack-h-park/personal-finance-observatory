import type { MetadataRoute } from 'next'
import { APP_NAME } from '@/lib/brand'
import { UI_COPY_BY_LANG } from '@/lib/ui-copy'

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: APP_NAME,
    short_name: 'Finance',
    // Static metadata has no request, so it stays English by design.
    description: UI_COPY_BY_LANG.en.common.appDescription,
    start_url: '/',
    display: 'standalone',
    // A manifest holds one value of each, so both are the light theme (the app
    // cannot know the system's default here): `--bg-surface` for the
    // background and `--bg-page` for the theme colour. `generateViewport` in
    // the layout supplies the dark theme-color.
    background_color: '#F7F6F3',
    theme_color: '#FFFFFF',
    icons: [
      { src: '/android-chrome-192x192.png', type: 'image/png', sizes: '192x192' },
      { src: '/android-chrome-512x512.png', type: 'image/png', sizes: '512x512' },
      { src: '/apple-touch-icon.png', type: 'image/png', sizes: '180x180' },
    ],
  }
}
