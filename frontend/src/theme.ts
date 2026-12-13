// Hell/Dunkel wie in OrbVis: <html class="dark|light"> plus body[data-theme]
// für die Checkmk-Variablen (modern-dark / facelift). Ohne eigene Wahl folgt
// der Editor dem Theme der umgebenden Checkmk-GUI.

const KEY = 'bi-editor.theme'

export function detectCheckmkTheme(): 'dark' | 'light' | null {
  try {
    const doc = window.parent !== window ? window.parent.document : document
    const href = [...doc.querySelectorAll('link[rel="stylesheet"]')]
      .map((l) => l.getAttribute('href') ?? '')
      .find((h) => h.includes('/themes/'))
    if (href?.includes('facelift')) return 'light'
    if (href?.includes('modern-dark')) return 'dark'
  } catch {
    /* fremder Origin – egal */
  }
  return null
}

export function applyTheme(mode: 'dark' | 'light') {
  const root = document.documentElement
  root.classList.toggle('dark', mode === 'dark')
  root.classList.toggle('light', mode === 'light')
  document.body.dataset.theme = mode === 'dark' ? 'modern-dark' : 'facelift'
}

export function initTheme() {
  const stored = localStorage.getItem(KEY)
  const mode =
    stored === 'dark' || stored === 'light'
      ? stored
      : (detectCheckmkTheme() ?? (window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark'))
  applyTheme(mode)
}

export function toggleTheme() {
  const next = document.documentElement.classList.contains('dark') ? 'light' : 'dark'
  localStorage.setItem(KEY, next)
  applyTheme(next)
}
