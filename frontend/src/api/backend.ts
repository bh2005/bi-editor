import type { StatusSnapshot } from '@/bi/evaluate'
import type { PackDiff } from '@/bi/mutations'
import type { BiPack, BiState, PackSummary } from '@/bi/types'

export interface SaveReport {
  applied: string[]
  errors: { what: string; message: string }[]
}

export interface AggregationStatus {
  state: BiState
  output: string
}

export interface BiBackend {
  readonly kind: 'checkmk' | 'demo'
  readonly label: string
  listPacks(): Promise<PackSummary[]>
  loadPack(id: string): Promise<BiPack>
  /** Wendet die Änderungen an. `before === null` legt das Paket neu an. */
  savePack(before: BiPack | null, after: BiPack, diff: PackDiff): Promise<SaveReport>
  deletePack(id: string): Promise<void>
  loadStatus(): Promise<StatusSnapshot>
  /** Von Checkmk berechneter Zustand, Schlüssel = Aggregationsname (Titel der Wurzel). */
  aggregationStatus(names: string[]): Promise<Record<string, AggregationStatus>>
  /** Links in die Checkmk-GUI (null, wenn nicht verfügbar). */
  links: {
    editRule(packId: string, ruleId: string): string | null
    activateChanges(): string | null
    biPacks(): string | null
  }
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message)
  }
}
