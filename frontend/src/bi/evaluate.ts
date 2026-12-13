// Clientseitige Auswertung eines BI-Baums gegen eine Momentaufnahme der
// Host-/Service-Zustände. Ziel ist die Live-Vorschau im Editor — auch für
// Änderungen, die noch nicht gespeichert sind. Maßgeblich bleibt die
// Berechnung in Checkmk; das Info-Panel zeigt deren Ergebnis zum Vergleich.
//
// Die Such- und Regex-Regeln folgen Checkmk 2.5 (cmk/bi/searcher.py, search.py,
// aggregation_functions.py, trees.py). Nicht ausgewertet (Ergebnis `null`, grau)
// werden nur Suchen mit refer_to ≠ host (Kinder/Eltern) – dafür fehlen die Daten.

import { type Expander, type Hit, bindArguments, instanceKey, substitute } from './tree'
import type { Action, AggregationFunction, BiNode, BiPack, BiRule, BiState, HostConditions, Search } from './types'

export interface HostStatus {
  name: string
  alias: string
  /** Livestatus-Hoststatus: 0 UP, 1 DOWN, 2 UNREACHABLE; -1 = noch nicht geprüft. */
  state: number
  /** Taggruppe → Tag-ID */
  tags?: Record<string, string>
  labels?: Record<string, string>
  /** Setup-Ordner wie BI ihn sieht, z. B. `linux/web/` (Wurzel = ''). */
  folder?: string
}

export interface ServiceStatus {
  host: string
  description: string
  /** 0 OK, 1 WARN, 2 CRIT, 3 UNKNOWN; -1 = noch nicht geprüft. */
  state: number
  output?: string
  labels?: Record<string, string>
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

// CMK-BI-Kritikalität (_bi_criticality_level): OK < PENDING < WARN < UNKNOWN < CRIT.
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
      // Wie map_states(): aufsteigend nach Kritikalität sortieren, n-ten nehmen, auf restrict_state deckeln.
      const sorted = [...states].sort((a, b) => rank(a) - rank(b))
      const index =
        fn.type === 'best'
          ? Math.min(sorted.length - 1, fn.count - 1)
          : Math.max(0, sorted.length - fn.count)
      const pick = sorted[Math.max(0, index)]!
      const cap = fn.restrict_state as BiState
      return rank(pick) > rank(cap) ? cap : pick
    }
    case 'count_ok': {
      const ok = states.filter((s) => s === 0).length
      const reached = (l: { type: string; value: number }) =>
        l.type === 'percentage' ? (ok / states.length) * 100 >= l.value : ok >= l.value
      if (reached(fn.levels_ok)) return 0
      if (reached(fn.levels_warn)) return 1
      return 2
    }
    default:
      return null
  }
}

// ── Regex nach Python-Semantik ──────────────────────────────────────────────

const compiled = new Map<string, RegExp | null>()

/** Entspricht Pythons `re.match`: am Anfang verankert, nicht am Ende. */
export function regexMatch(pattern: string, value: string): RegExpMatchArray | null {
  let re = compiled.get(pattern)
  if (re === undefined) {
    try {
      // (?P<name>…) ist Python-Syntax, JavaScript kennt nur (?<name>…)
      re = new RegExp(`^(?:${pattern.replace(/\(\?P</g, '(?<')})`)
    } catch {
      re = null
    }
    compiled.set(pattern, re)
  }
  return re ? value.match(re) : null
}

interface HostMatch {
  host: HostStatus
  groups: string[]
}

const REGEX_CHARS = ['(', ')', '*', '$', '|', '[', ']']

/**
 * Wie BIStructureFetcher.get_host_name_matches():
 *  - `(.*)` trifft alle Hosts (Gruppe 1 = Name)
 *  - ohne Regex-Zeichen ( ) * $ | [ ] wird der Name exakt nachgeschlagen
 *  - sonst re.match mit implizitem `$` am Ende
 */
export function hostNameMatches(hosts: HostStatus[], pattern: string): HostMatch[] {
  if (pattern === '(.*)') return hosts.map((host) => ({ host, groups: [host.name] }))
  if (!REGEX_CHARS.some((c) => pattern.includes(c))) {
    const host = hosts.find((h) => h.name === pattern)
    return host ? [{ host, groups: [pattern] }] : []
  }
  const anchored = pattern.endsWith('$') ? pattern : `${pattern}$`
  return hosts.flatMap((host) => {
    const m = regexMatch(anchored, host.name)
    return m ? [{ host, groups: m.slice(1).map((g) => g ?? '') }] : []
  })
}

function hostAliasMatches(hosts: HostStatus[], pattern: string): HostMatch[] {
  if (pattern === '(.*)') return hosts.map((host) => ({ host, groups: [host.alias] }))
  return hosts.flatMap((host) => {
    const m = regexMatch(pattern, host.alias)
    return m ? [{ host, groups: m.slice(1).map((g) => g ?? '') }] : []
  })
}

// ── Tag- und Label-Bedingungen (cmk/utils/rulesets/ruleset_matcher.py) ──────

export function matchesTagCondition(group: string, cond: unknown, tags: Record<string, string>): boolean {
  const has = (id: unknown) => tags[group] === id
  if (cond && typeof cond === 'object') {
    const c = cond as Record<string, unknown>
    if ('$ne' in c) return !has(c.$ne)
    if ('$or' in c) return (c.$or as unknown[]).some(has)
    if ('$nor' in c) return !(c.$nor as unknown[]).some(has)
    // REST-Schreibweise {operator, value | tag_ids}
    const op = c.operator
    if (op === 'is') return has(c.value)
    if (op === 'is_not') return !has(c.value)
    if (op === 'one_of' || op === 'or') return ((c.value ?? c.tag_ids) as unknown[]).some(has)
    if (op === 'none_of' || op === 'nor') return !((c.value ?? c.tag_ids) as unknown[]).some(has)
    return false
  }
  return has(cond)
}

type LabelOp = 'and' | 'or' | 'not'

function combine(acc: boolean, next: boolean, op: LabelOp): boolean {
  if (op === 'and') return acc && next
  if (op === 'or') return acc || next
  return acc && !next
}

/** Label-Gruppen als `[[op, [[op, "k:v"], …]], …]` oder `[{operator, label_group: [{operator, label}]}]`. */
export function matchesLabels(labels: Record<string, string>, groups: unknown[]): boolean {
  let overall = true
  for (const g of groups) {
    const [gop, items] = Array.isArray(g)
      ? (g as [LabelOp, unknown[]])
      : [(g as { operator: LabelOp }).operator, (g as { label_group: unknown[] }).label_group]
    let groupMatch = true
    for (const it of items ?? []) {
      const [lop, label] = Array.isArray(it)
        ? (it as [LabelOp, string])
        : [(it as { operator: LabelOp }).operator, (it as { label: string }).label]
      if (!label) continue
      if (!Object.keys(labels).length) {
        if (lop === 'and') {
          groupMatch = false
          break
        }
        continue
      }
      const i = label.indexOf(':')
      const ok = i > 0 && labels[label.slice(0, i)] === label.slice(i + 1)
      groupMatch = combine(groupMatch, ok, lop)
    }
    overall = combine(overall, groupMatch, gop)
  }
  return overall
}

function filterHosts(cond: HostConditions, args: Record<string, string>, status: StatusSnapshot): HostMatch[] {
  const choice = cond.host_choice
  let matches: HostMatch[]
  if (choice.type === 'all_hosts') matches = status.hosts.map((host) => ({ host, groups: [host.name] }))
  else if (choice.type === 'host_name_regex')
    matches = hostNameMatches(status.hosts, substitute(String(choice.pattern ?? ''), args))
  else if (choice.type === 'host_alias_regex')
    matches = hostAliasMatches(status.hosts, substitute(String(choice.pattern ?? ''), args))
  else return []

  const folder = substitute(cond.host_folder ?? '', args)
  if (folder) matches = matches.filter((m) => (m.host.folder ?? '').startsWith(`${folder}/`))
  const tagConds = Object.entries(cond.host_tags ?? {})
  if (tagConds.length) {
    matches = matches.filter((m) => tagConds.every(([g, c]) => matchesTagCondition(g, c, m.host.tags ?? {})))
  }
  const labelGroups = cond.host_label_groups ?? []
  if (labelGroups.length) matches = matches.filter((m) => matchesLabels(m.host.labels ?? {}, labelGroups))
  return matches
}

/**
 * Löst eine Suche in Variablensätze auf (eine Instanz je Treffer), wie in cmk/bi/search.py.
 * `[{}]` = keine Suche, `[]` = keine Treffer, `null` = nicht auswertbar.
 */
export function expandSearch(
  search: Search,
  args: Record<string, string>,
  status: StatusSnapshot
): Record<string, string>[] | null {
  return searchHits(search, args, status)?.map((h) => h.vars) ?? null
}

/** Wie expandSearch, aber mit stabiler ID je Treffer (Host-Name bzw. Host/Service). */
export function searchHits(search: Search, args: Record<string, string>, status: StatusSnapshot): Hit[] | null {
  switch (search.type) {
    case 'empty':
      return [{ id: '', vars: {} }]
    case 'fixed_arguments': {
      const entries = (search.arguments as { key?: string; values?: string[] }[]).filter(
        (a) => typeof a?.key === 'string' && Array.isArray(a.values)
      )
      const n = Math.max(0, ...entries.map((e) => e.values!.length))
      return Array.from({ length: n }, (_, i) => {
        const vars = Object.fromEntries(entries.map((e) => [e.key!.replace(/^\$|\$$/g, ''), e.values![i] ?? '']))
        return { id: Object.values(vars).join('|') || String(i), vars }
      })
    }
    case 'host_search': {
      const raw = search.refer_to
      const refer = typeof raw === 'string' ? raw : (raw as { type?: string } | null)?.type
      if (refer && refer !== 'host') return null
      return filterHosts(search.conditions, args, status).map(({ host, groups }) => ({
        id: host.name,
        vars: {
          '1': groups[0] ?? '',
          HOSTNAME: host.name,
          HOSTALIAS: host.alias,
          ...Object.fromEntries(groups.map((g, i) => [`HOST_MG_${i}`, g]))
        }
      }))
    }
    case 'service_search': {
      const hosts = filterHosts(search.conditions, args, status)
      const svcPattern = substitute(search.conditions.service_regex ?? '', args)
      const labelGroups = search.conditions.service_label_groups ?? []
      const out: (Hit & { desc: string })[] = []
      for (const { host, groups } of hosts) {
        for (const svc of status.services.filter((s) => s.host === host.name)) {
          const m = regexMatch(svcPattern, svc.description)
          if (!m) continue
          if (labelGroups.length && !matchesLabels(svc.labels ?? {}, labelGroups)) continue
          const vars: Record<string, string> = { '1': groups[0] ?? '', HOSTNAME: host.name, HOSTALIAS: host.alias }
          m.slice(1).forEach((g, i) => (vars[String(i + 2)] = g ?? ''))
          groups.forEach((g, i) => (vars[`HOST_MG_${i}`] = g))
          out.push({ id: `${host.name}/${svc.description}`, vars, desc: svc.description })
        }
      }
      return out.sort((a, b) => a.desc.localeCompare(b.desc)).map(({ id, vars }) => ({ id, vars }))
    }
    default:
      return null
  }
}

/** Einzelne Treffer eines Host-/Service-Blatts (für „Treffer einzeln“); sonst null. */
export function leafHits(action: Action, args: Record<string, string>, status: StatusSnapshot): Hit[] | null {
  if (action.type === 'state_of_host') {
    return hostNameMatches(status.hosts, substitute(action.host_regex, args)).map(({ host }) => ({
      id: host.name,
      vars: {},
      title: host.name,
      subtitle: 'Host'
    }))
  }
  if (action.type === 'state_of_service') {
    return serviceMatches(status, action.host_regex, action.service_regex, args).map((s) => ({
      id: `${s.host}/${s.description}`,
      vars: {},
      title: s.description,
      subtitle: `Service · ${s.host}`
    }))
  }
  return null
}

function serviceMatches(status: StatusSnapshot, hostRegex: string, serviceRegex: string, args: Record<string, string>) {
  const names = new Set(hostNameMatches(status.hosts, substitute(hostRegex, args)).map((h) => h.host.name))
  const sp = substitute(serviceRegex, args)
  return status.services.filter((s) => names.has(s.host) && regexMatch(sp, s.description))
}

/** Expander für den Baum – nutzt dieselbe Trefferlogik wie die Auswertung. */
export function makeExpander(status: StatusSnapshot): Expander {
  return {
    instances: (search, args) => searchHits(search, args, status),
    leafHits: (action, args) => leafHits(action, args, status)
  }
}

// ── Auswertung ──────────────────────────────────────────────────────────────

interface Ctx {
  rules: Map<string, BiRule>
  status: StatusSnapshot
  results: EvaluationResult
  /** Services, die explizit von state_of_service-Knoten erfasst werden (für „übrige Services“). */
  claimed: Set<string>
  /** Im ersten Durchlauf werden nur die erfassten Services gesammelt. */
  collecting: boolean
  /** „Treffer einzeln“: Ergebnisse zusätzlich je Treffer unter instanceKey() ablegen. */
  expand: boolean
}

const svcKey = (host: string, desc: string) => `${host}\u0000${desc}`

export function evaluateAggregation(
  pack: BiPack,
  aggregationId: string,
  status: StatusSnapshot,
  options: { expand?: boolean } = {}
): EvaluationResult {
  const aggregation = pack.aggregations.find((a) => a.id === aggregationId)
  if (!aggregation) return new Map()
  const rules = new Map(pack.rules.map((r) => [r.id, r]))
  // Zwei Durchläufe: erst einsammeln, welche Services ausdrücklich verwendet werden,
  // dann rechnen – so kennt „übrige Services“ den Rest, wie beim Kompilieren in Checkmk.
  const ctx: Ctx = { rules, status, results: new Map(), claimed: new Set(), collecting: true, expand: Boolean(options.expand) }
  evalNode(ctx, aggregation.node, `agg:${aggregation.id}`, {}, [])
  ctx.collecting = false
  ctx.results = new Map()
  evalNode(ctx, aggregation.node, `agg:${aggregation.id}`, {}, [])
  return ctx.results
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
  const hits = searchHits(node.search, args, ctx.status)
  if (hits === null) {
    record(ctx, key, null, 'Suche über Kinder/Eltern – nur in Checkmk', 0)
    return null
  }
  if (ctx.expand && node.search.type !== 'empty') {
    // Jeder Treffer ist ein eigener Kasten; der Vorlagen-Schlüssel bekommt die Zusammenfassung.
    const states: BiState[] = []
    let partial = false
    for (const h of hits) {
      const s = evalAction(ctx, node, instanceKey(key, h.id), { ...args, ...h.vars }, stack)
      if (s === null) partial = true
      else states.push(...s)
    }
    record(ctx, key, worstOf(states), hits.length ? `${hits.length} Treffer` : 'Suche ohne Treffer', hits.length)
    return partial && !states.length ? null : states
  }
  const instances = hits.map((h) => h.vars)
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
      const hits = hostNameMatches(ctx.status.hosts, substitute(action.host_regex, args))
      const states = hits.map((h) => hostToBiState(h.host.state))
      if (ctx.expand) hits.forEach((h, i) => record(ctx, instanceKey(key, h.host.name), states[i]!, h.host.name))
      record(
        ctx,
        key,
        worstOf(states),
        hits.length ? hits.map((h) => h.host.name).join(', ') : 'kein Host gefunden',
        hits.length
      )
      return states
    }
    case 'state_of_service': {
      const hits = serviceMatches(ctx.status, action.host_regex, action.service_regex, args)
      if (ctx.collecting) hits.forEach((s) => ctx.claimed.add(svcKey(s.host, s.description)))
      const states = hits.map((s) => s.state as BiState)
      if (ctx.expand) {
        hits.forEach((s, i) =>
          record(ctx, instanceKey(key, `${s.host}/${s.description}`), states[i]!, `${s.host}: ${s.output ?? ''}`.trim())
        )
      }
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
    case 'state_of_remaining_services': {
      if (ctx.collecting) return []
      const names = new Set(hostNameMatches(ctx.status.hosts, substitute(action.host_regex, args)).map((h) => h.host.name))
      const rest = ctx.status.services.filter((s) => names.has(s.host) && !ctx.claimed.has(svcKey(s.host, s.description)))
      const states = rest.map((s) => s.state as BiState)
      record(ctx, key, worstOf(states), rest.length ? `${rest.length} übrige Services` : 'keine übrigen Services', rest.length)
      return states
    }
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
      // Ohne Kindzustände entsteht in Checkmk kein Knoten.
      return state === null ? (partial ? null : []) : [state]
    }
    default:
      return null
  }
}
