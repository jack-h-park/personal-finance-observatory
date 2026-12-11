'use client'

import '@/styles/jhp-app-theme.css'

/**
 * The last resort: the root layout itself threw, so there is no sidebar, no
 * language context, and none of the layout's stylesheets are applied — Next
 * replaces the whole document with this. Hence inline styles and both
 * languages: with the provider gone there is nothing left to ask which one the
 * reader wanted.
 *
 * It imports the kit's theme file itself (tokens, dark media query, colour
 * scheme; no Tailwind needed) and styles only with those tokens. The layout
 * that reads the theme cookie is what failed, so there is no `data-theme`
 * here: the page follows the OS `prefers-color-scheme`.
 */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, background: 'var(--bg-surface)', color: 'var(--text-primary)', fontFamily: 'var(--font-sans)' }}>
        <div style={{ maxWidth: '32rem', margin: '4rem auto', padding: '0 1.5rem' }}>
          <h1 style={{ fontSize: '1.25rem', fontWeight: 500, margin: 0 }}>The dashboard could not start</h1>
          <p style={{ fontSize: '0.875rem', lineHeight: 1.6, color: 'var(--text-secondary)' }}>
            This is a failure in the shell around every page, not in your data. Nothing has been written or changed.
          </p>
          <h2 style={{ fontSize: '1.25rem', fontWeight: 500, marginTop: '2rem' }}>대시보드를 시작할 수 없습니다</h2>
          <p style={{ fontSize: '0.875rem', lineHeight: 1.6, color: 'var(--text-secondary)' }}>
            모든 페이지를 감싸는 공통 영역에서 발생한 오류이며, 데이터의 문제가 아닙니다. 기록되거나 변경된 내용은 없습니다.
          </p>
          {error.digest ? (
            <p style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)' }}>
              Reference / 참조 번호 <code>{error.digest}</code>
            </p>
          ) : null}
          <button
            onClick={reset}
            style={{
              marginTop: '1.5rem',
              padding: '0.5rem 0.875rem',
              fontSize: '0.875rem',
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--border-control)',
              background: 'var(--bg-card)',
              color: 'var(--text-primary)',
              cursor: 'pointer',
            }}
          >
            Try again · 다시 시도
          </button>
        </div>
      </body>
    </html>
  )
}
