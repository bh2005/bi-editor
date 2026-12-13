import type { BiState } from '@/bi/types'

export const STATE_LABEL: Record<number, string> = { [-1]: 'PEND', 0: 'OK', 1: 'WARN', 2: 'CRIT', 3: 'UNKN' }

export function stateFill(state: BiState | null | undefined): string {
  switch (state) {
    case 0:
      return 'var(--color-state-ok)'
    case 1:
      return 'var(--color-state-warning)'
    case 2:
      return 'var(--color-state-critical)'
    case 3:
      return 'var(--color-state-unknown)'
    case -1:
      return 'var(--color-state-pending)'
    default:
      return 'var(--bi-node-neutral)'
  }
}

export function stateText(state: BiState | null | undefined): string {
  if (state === 2) return '#fff'
  if (state === null || state === undefined) return 'var(--text)'
  return '#111'
}
