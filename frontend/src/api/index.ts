import type { BiBackend } from './backend'
import { CheckmkBackend, detectCheckmkRoot } from './checkmk'
import { DemoBackend } from './demo'

/**
 * Wählt das Backend:
 *  - `?demo` in der URL           → Demo
 *  - läuft unter /<site>/check_mk/ → Checkmk-REST-API der eigenen Site
 *  - Dev-Server mit CMK_URL        → Checkmk über den Vite-Proxy
 *  - sonst                         → Demo
 */
export function createBackend(): BiBackend {
  const params = new URLSearchParams(window.location.search)
  if (params.has('demo')) return new DemoBackend()
  const root = detectCheckmkRoot()
  if (root) return new CheckmkBackend(`${root}api/1.0`, root)
  if (__DEV_CMK_PROXY__) return new CheckmkBackend('/cmk-api', null)
  return new DemoBackend()
}

export type { BiBackend } from './backend'
