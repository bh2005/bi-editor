// Datenmodell der Checkmk-BI-Konfiguration, so wie es die REST-API
// (/objects/bi_pack, /objects/bi_rule, /objects/bi_aggregation) liefert und
// annimmt. Der Editor arbeitet direkt auf diesem Format — es gibt kein
// eigenes Zwischenmodell, das beim Speichern verlustbehaftet zurückgerechnet
// werden müsste. Unbekannte Felder bleiben über die Index-Signaturen erhalten.

/** Checkmk-BI-Status: 0 OK, 1 WARN, 2 CRIT, 3 UNKNOWN, -1 PENDING. */
export type BiState = -1 | 0 | 1 | 2 | 3

export interface Params {
  arguments: string[]
}

// ── Suchen ──────────────────────────────────────────────────────────────────

export interface EmptySearch {
  type: 'empty'
}

export type HostChoice =
  | { type: 'all_hosts' }
  | { type: 'host_name_regex'; pattern: string }
  | { type: 'host_alias_regex'; pattern: string }
  | { type: string; [key: string]: unknown }

export interface HostConditions {
  host_folder: string
  host_choice: HostChoice
  host_tags: Record<string, unknown>
  host_label_groups: unknown[]
  [key: string]: unknown
}

export interface HostSearch {
  type: 'host_search'
  conditions: HostConditions
  refer_to: unknown
}

export interface ServiceSearch {
  type: 'service_search'
  conditions: HostConditions & { service_regex?: string; service_label_groups?: unknown[] }
}

export interface FixedArgumentsSearch {
  type: 'fixed_arguments'
  arguments: unknown[]
}

export type Search = EmptySearch | HostSearch | ServiceSearch | FixedArgumentsSearch

// ── Aktionen ────────────────────────────────────────────────────────────────

export interface StateOfHost {
  type: 'state_of_host'
  host_regex: string
}

export interface StateOfService {
  type: 'state_of_service'
  host_regex: string
  service_regex: string
}

export interface StateOfRemainingServices {
  type: 'state_of_remaining_services'
  host_regex: string
}

export interface CallARule {
  type: 'call_a_rule'
  rule_id: string
  params: Params
}

export type Action = StateOfHost | StateOfService | StateOfRemainingServices | CallARule

export interface BiNode {
  search: Search
  action: Action
}

// ── Aggregationsfunktionen ──────────────────────────────────────────────────

export interface WorstFunction {
  type: 'worst'
  count: number
  restrict_state: number
}

export interface BestFunction {
  type: 'best'
  count: number
  restrict_state: number
}

export interface CountLevel {
  type: 'count' | 'percentage'
  value: number
}

export interface CountOkFunction {
  type: 'count_ok'
  levels_ok: CountLevel
  levels_warn: CountLevel
}

export type AggregationFunction = WorstFunction | BestFunction | CountOkFunction

// ── Regeln, Aggregationen, Pakete ───────────────────────────────────────────

/** Regeln kennen nur `disabled` – weitere Felder lehnt die REST-API ab. */
export interface RuleComputationOptions {
  disabled: boolean
  [key: string]: unknown
}

export interface ComputationOptions {
  disabled: boolean
  use_hard_states: boolean
  escalate_downtimes_as_warn: boolean
  downtime_only_on_full_problem_coverage?: boolean
  freeze_aggregations?: boolean
  [key: string]: unknown
}

export interface RuleProperties {
  title: string
  comment: string
  docu_url: string
  icon: string
  state_messages: Record<string, string>
  [key: string]: unknown
}

export interface BiRule {
  id: string
  pack_id: string
  nodes: BiNode[]
  params: Params
  properties: RuleProperties
  aggregation_function: AggregationFunction
  computation_options: RuleComputationOptions
  node_visualization: Record<string, unknown>
  [key: string]: unknown
}

export interface BiAggregation {
  id: string
  pack_id: string
  comment: string
  customer: string | null
  groups: { names: string[]; paths: string[][] }
  node: BiNode
  aggregation_visualization: Record<string, unknown>
  computation_options: ComputationOptions
  [key: string]: unknown
}

export interface BiPack {
  id: string
  title: string
  contact_groups: string[]
  public: boolean
  rules: BiRule[]
  aggregations: BiAggregation[]
}

export interface PackSummary {
  id: string
  title: string
}
