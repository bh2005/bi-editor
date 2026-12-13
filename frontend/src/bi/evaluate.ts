// Clientseitige Auswertung eines BI-Baums gegen eine Momentaufnahme der
// Host-/Service-Zustände. Ziel ist die Live-Vorschau im Editor — auch für
// Änderungen, die noch nicht gespeichert sind. Maßgeblich bleibt die
// Berechnung in Checkmk; das Info-Panel zeigt deren Ergebnis zum Vergleich.
//
// Nicht ausgewertet (Ergebnis `null`, grau dargestellt) werden Dinge, für die
// die Momentaufnahme keine Daten enthält: Suchen nach Ordner, Tags oder
// Labels sowie „übrige Services“.

import { bindArguments, substitute } from './tree'
import type {
  AggregationFunction,
  BiNode,
  BiPack,
  BiRule,
  BiState,
  HostConditions,
  Search
} from './types'

export interface HostStatus {
  name: string
  alias: string
  /** Livestatus-Hoststatus: 0 UP, 1 DOWN, 2 UNREACHABLE; -1 = noch nicht geprüft. */
  state: number
}

export interface ServiceStatus {
  host: string
  description: string
  /** 0 OK, 1 WARN, 2 CRIT, 3 UNKNOWN; -1 = noch nicht geprüft. */
  state: number
  output?: string
}

export interface StatusSnapshot {
  hosts: HostStatus[]
  services: ServiceStatus[]
}

export interface NodeResult {
  state: BiState | null
  output: string
  /** Wie viele Instanzen (Suchtreffer bzw. Regex-Treffer) zu diesem Kasten gehören. */
  instances: number
}

export type EvaluationResult = Map<string, NodeResult>

// CMK-BI-Rangfolge für „worst“/„best“: CRIT ist am schlechtesten, dann UNKNOWN.
const RANK: Record<number, number> = { 0: 0, [-1]: 1, 1: 2, 3: 3, 2: 4 }
const rank = (s: BiState) => RANK[s] ?? 0

export function hostToBiState(hostState: number): BiState {
  if (hostState === 0) return 0
  if (hostState === 1) return 2
  if (hostState === 2) return 3
  return -1
}

export function worstOf(states: BiState[]): BiState | null {
  if (!states.length) return null
  return states.reduce((a, b) => (rank(b) > rank(a) ? b : a))
}

export function applyFunction(fn: AggregationFunction, states: BiState[]): BiState | null {
  if (!states.length) return null
  switch (fn.type) {
    case 'worst':
    case 'best': {
      const sorted = [...states].sort((a, b) => (fn.type === 'worst' ? rank(b) - rank(a) : rank(a) - rank(b)))
      const pick = sorted[Math.min(Math.max(fn.count, 1), sorted.length) - 1] ?? sorted[0]!
      const cap = fn.restrict_state as BiState
      return rank(pick) > rank(cap) ? cap : pick
    }
    case 'count_ok': {
      const ok = states.filter((s) => s === 0).length
      const reached = (l: { type: string; value: number }) =>
        l.type === 'percentage' ? (ok * 100) / states.length >= l.value : ok >= l.value
      if (reached(fn.levels_ok)) return 0
      if (reached(fn.levels_warn)) return 1
      return 2
    }
    default:
      return null
  }
}

/** Python-`re.match`-Semantik: am Anfang verankert, nicht am Ende. Exakte Namen treffen immer. */
export function regexMatch(pattern: string, value: string): RegExpMatchArray | null {
  if (pattern === value) return Object.assign([value], { index: 0, input: value }) as RegExpMatchArray
  try {
    return value.match(new RegExp(`^(?:${pattern})`))
  } catch {
    return null
  }
}

export function evaluateAggregation(
  pack: BiPack,
  aggregationId: string,
  status: StatusSnapshot
): EvaluationResult {
  const results: EvaluationResult = new Map()
  const aggregation = pack.aggregations.find((a) => a.id === aggregationId)
  if (!aggregation) return results
  const rules = new Map(pack.rules.map((r) => [r.id, r]))
  const ctx: Ctx = { rules, status, results }
  evalNode(ctx, aggregation.node, `agg:${aggregation.id}`, {}, [])
  return results
}

interface Ctx {
  rules: Map<string, BiRule>
  status: StatusSnapshot
  results: EvaluationResult
}

function record(ctx: Ctx, key: string, state: BiState | null, output: string, instances = 1) {
  const prev = ctx.results.get(key)
  if (!prev) {
    ctx.results.set(key, { state, output, instances })
    return
  }
  // Derselbe Kasten wird mehrfach erreicht (Suchtreffer): schlechtester Zustand gewinnt.
  const merged = worstOf([prev.state, state].filter((s): s is BiState => s !== null))
  ctx.results.set(key, {
    state: merged,
    output: merged === state ? output : prev.output,
    instances: prev.instances + instances
  })
}

/** Liefert die Zustände aller Instanzen dieses Knotens (leer = keine Treffer, null = nicht auswertbar). */
function evalNode(
  ctx: Ctx,
  node: BiNode,
  key: string,
  args: Record<string, string>,
  stack: string[]
): BiState[] | null {
  const instances = expandSearch(node.search, args, ctx.status)
  if (instances === null) {
    record(ctx, key, null, 'Suche nicht auswertbar (Ordner/Tags/Labels)', 0)
    return null
  }
  const states: BiState[] = []
  let evaluable = false
  for (const instArgs of instances) {
    const s = evalAction(ctx, node, key, { ...args, ...instArgs }, stack)
    if (s !== null) {
      evaluable = true
      states.push(...s)
    }
  }
  if (!instances.length) record(ctx, key, null, 'Suche ohne Treffer', 0)
  return evaluable || !instances.length ? states : null
}

function evalAction(
  ctx: Ctx,
  node: BiNode,
  key: string,
  args: Record<string, string>,
  stack: string[]
): BiState[] | null {
  const action = node.action
  switch (action.type) {
    case 'state_of_host': {
      const pattern = substitute(action.host_regex, args)
      const hits = ctx.status.hosts.filter((h) => regexMatch(pattern, h.name))
      const states = hits.map((h) => hostToBiState(h.state))
      record(ctx, key, worstOf(states), hits.length ? hits.map((h) => h.name).join(', ') : 'kein Host gefunden', hits.length)
      return states
    }
    case 'state_of_service': {
      const hp = substitute(action.host_regex, args)
      const sp = substitute(action.service_regex, args)
      const hits = ctx.status.services.filter((s) => regexMatch(hp, s.host) && regexMatch(sp, s.description))
      const states = hits.map((s) => s.state as BiState)
      const first = hits[0]
      const output =
        hits.length === 1 && first
          ? `${first.host}: ${first.output ?? ''}`.trim()
          : hits.length
            ? `${hits.length} Services`
            : 'kein Service gefunden'
      record(ctx, key, worstOf(states), output, hits.length)
      return states
    }
    case 'state_of_remaining_services':
      record(ctx, key, null, 'wird nur in Checkmk berechnet', 0)
      return null
    case 'call_a_rule': {
      const rule = ctx.rules.get(action.rule_id)
      if (!rule || stack.includes(rule.id)) {
        record(ctx, key, null, rule ? 'Zyklus' : 'Regel fehlt', 0)
        return null
      }
      const bound = bindArguments(rule, action.params.arguments, args)
      const childStates: BiState[] = []
      let partial = false
      rule.nodes.forEach((child, i) => {
        const s = evalNode(ctx, child, `${key}/${i}`, bound, [...stack, rule.id])
        if (s === null) partial = true
        else childStates.push(...s)
      })
      const state = applyFunction(rule.aggregation_function, childStates)
      const output = partial ? 'teilweise ausgewertet' : `${childStates.length} Kindzustände`
      record(ctx, key, state, output)
      return state === null ? (partial ? null : []) : [state]
    }
    default:
      return null
  }
}

/**
 * Löst eine Suche in Argument-Sätze auf (eine Instanz je Treffer).
 * `[{}]` = keine Suche, `[]` = keine Treffer, `null` = nicht auswertbar.
 */
export function expandSearch(
  search: Search,
  args: Record<string, string>,
  status: StatusSnapshot
): Record<string, string>[] | null {
  switch (search.type) {
    case 'empty':
      return [{}]
    case 'fixed_arguments': {
      const entries = (search.arguments as { key?: string; values?: string[] }[]).filter(
        (a) => typeof a?.key === 'string' && Array.isArray(a.values)
      )
      const n = Math.max(0, ...entries.map((e) => e.values!.length))
      return Array.from({ length: n }, (_, i) =>
        Object.fromEntries(entries.map((e) => [e.key!, e.values![i] ?? '']))
      )
    }
    case 'host_search': {
      const hosts = matchHosts(search.conditions, args, status)
      if (hosts === null) return null
      return hosts.map(({ host, groups }) => ({
        HOSTNAME: host.name,
        HOSTALIAS: host.alias,
        ...groupVars(groups)
      }))
    }
    case 'service_search': {
      const hosts = matchHosts(search.conditions, args, status)
      if (hosts === null) return null
      const svcPattern = substitute(search.conditions.service_regex ?? '', args)
      const out: Record<string, string>[] = []
      for (const { host } of hosts) {
        for (const svc of status.services.filter((s) => s.host === host.name)) {
          const m = regexMatch(svcPattern, svc.description)
          if (m) {
            out.push({
              HOSTNAME: host.name,
              HOSTALIAS: host.alias,
              SERVICE_DESCRIPTION: svc.description,
              ...groupVars(m)
            })
          }
        }
      }
      return out
    }
    default:
      return null
  }
}

function matchHosts(
  cond: HostConditions,
  args: Record<string, string>,
  status: StatusSnapshot
): { host: HostStatus; groups: RegExpMatchArray | null }[] | null {
  const unsupported =
    (cond.host_folder ?? '') !== '' ||
    Object.keys(cond.host_tags ?? {}).length > 0 ||
    (cond.host_label_groups ?? []).length > 0
  if (unsupported) return null
  const choice = cond.host_choice
  if (choice.type === 'all_hosts') return status.hosts.map((host) => ({ host, groups: null }))
  if (choice.type === 'host_name_regex' || choice.type === 'host_alias_regex') {
    const pattern = substitute(String(choice.pattern ?? ''), args)
    const field = choice.type === 'host_alias_regex' ? 'alias' : 'name'
    return status.hosts.flatMap((host) => {
      const m = regexMatch(pattern, host[field])
      return m ? [{ host, groups: m }] : []
    })
  }
  return null
}

function groupVars(m: RegExpMatchArray | null): Record<string, string> {
  const vars: Record<string, string> = {}
  m?.slice(1).forEach((g, i) => {
    vars[String(i + 1)] = g ?? ''
  })
  return vars
}
