// Baut aus einem BI-Paket den Anzeigebaum einer Aggregation:
// Aggregation → aufgerufene Regel → deren Knoten → (rekursiv) weitere Regeln.
//
// Jeder Baumknoten merkt sich, wo der zugrunde liegende BiNode im Paket steht
// (`ref`). Darüber laufen alle Bearbeitungen — der Baum selbst ist nur eine
// abgeleitete Sicht und wird nach jeder Änderung neu berechnet.

import type { Action, AggregationFunction, BiAggregation, BiNode, BiPack, BiRule, Search } from './types'

export type NodeRef =
  | { owner: 'aggregation'; aggregationId: string }
  | { owner: 'rule'; ruleId: string; index: number }

export type TreeKind = 'rule' | 'host' | 'service' | 'remaining' | 'missing' | 'cycle' | 'group'

/** Ein Treffer: aus einer Suche (Variablensatz) oder aus einem Regex-Blatt (Host/Service). */
export interface Hit {
  id: string
  vars: Record<string, string>
  title?: string
  subtitle?: string
}

/**
 * Löst Suchen und Regex-Blätter in einzelne Treffer auf („Treffer einzeln“).
 * `null` heißt: nicht auflösbar, der Knoten bleibt als Vorlage stehen.
 */
export interface Expander {
  instances(search: Search, args: Record<string, string>): Hit[] | null
  leafHits(action: Action, args: Record<string, string>): Hit[] | null
}

/** Schlüssel eines Treffers – gemeinsam für Baum und Auswertung. */
export function instanceKey(key: string, id: string): string {
  return `${key}@${encodeURIComponent(id)}`
}

export interface TreeNode {
  /** Stabiler Pfad-Schlüssel, z. B. `agg:web/0/2`. */
  key: string
  kind: TreeKind
  title: string
  subtitle: string
  /** Kurzbeschreibung der Suche, wenn der Knoten pro Suchtreffer instanziiert wird. */
  searchLabel: string | null
  /** Bei kind 'rule' | 'missing' | 'cycle': die aufgerufene Regel. */
  ruleId: string | null
  ref: NodeRef
  node: BiNode
  /** Argumente, mit denen die Regel dieses Knotens aufgerufen wurde (Name → Wert). */
  args: Record<string, string>
  depth: number
  /** Gesetzt, wenn der Kasten ein einzelner Treffer einer Suche bzw. eines Regex-Blatts ist. */
  instance: { id: string; of: string } | null
  children: TreeNode[]
}

const MAX_DEPTH = 40

export function substitute(text: string, args: Record<string, string>): string {
  return text.replace(/\$([A-Za-z0-9_]+)\$/g, (whole, name: string) =>
    Object.prototype.hasOwnProperty.call(args, name) ? (args[name] ?? whole) : whole
  )
}

/** Ordnet die Aufrufargumente den Parametern der aufgerufenen Regel zu. */
export function bindArguments(
  rule: BiRule,
  callArgs: string[],
  outer: Record<string, string>
): Record<string, string> {
  const bound: Record<string, string> = {}
  rule.params.arguments.forEach((name, i) => {
    const value = callArgs[i]
    bound[name] = value === undefined ? `$${name}$` : substitute(value, outer)
  })
  return bound
}

export function functionLabel(fn: AggregationFunction): string {
  switch (fn.type) {
    case 'worst':
    case 'best': {
      const base = fn.type === 'worst' ? 'worst' : 'best'
      const nth = fn.count > 1 ? ` (${fn.count}.)` : ''
      const cap = fn.restrict_state < 2 ? ` · max ${stateName(fn.restrict_state)}` : ''
      return `${base}${nth}${cap}`
    }
    case 'count_ok': {
      const lvl = (l: { type: string; value: number }) =>
        l.type === 'percentage' ? `${l.value} %` : `${l.value}`
      return `OK ≥ ${lvl(fn.levels_ok)} · WARN ≥ ${lvl(fn.levels_warn)}`
    }
    default:
      return 'unbekannt'
  }
}

export function stateName(state: number): string {
  return ({ [-1]: 'PEND', 0: 'OK', 1: 'WARN', 2: 'CRIT', 3: 'UNKN' } as Record<number, string>)[state] ?? '?'
}

export function searchLabel(search: Search): string | null {
  switch (search.type) {
    case 'empty':
      return null
    case 'fixed_arguments':
      return `für ${search.arguments.length} feste Argumente`
    case 'host_search':
    case 'service_search': {
      const what = search.type === 'host_search' ? 'Host' : 'Service'
      const choice = search.conditions.host_choice
      const parts: string[] = []
      if (choice.type === 'host_name_regex' || choice.type === 'host_alias_regex') {
        parts.push(`${choice.type === 'host_alias_regex' ? 'Alias' : 'Name'} ~ ${String(choice.pattern)}`)
      }
      if (search.conditions.host_folder) parts.push(`Ordner ${search.conditions.host_folder}`)
      if (Object.keys(search.conditions.host_tags ?? {}).length) parts.push('Tags')
      if ((search.conditions.host_label_groups ?? []).length) parts.push('Labels')
      if (search.type === 'service_search' && search.conditions.service_regex) {
        parts.push(`Service ~ ${search.conditions.service_regex}`)
      }
      return `∀ ${what}${parts.length ? ': ' + parts.join(', ') : ''}`
    }
    default:
      return 'Suche'
  }
}

export function buildAggregationTree(pack: BiPack, aggregationId: string, expander?: Expander): TreeNode | null {
  const aggregation = pack.aggregations.find((a) => a.id === aggregationId)
  if (!aggregation) return null
  const rules = new Map(pack.rules.map((r) => [r.id, r]))
  const ref: NodeRef = { owner: 'aggregation', aggregationId }
  const key = `agg:${aggregation.id}`
  const nodes = buildNodes(aggregation.node, ref, key, {}, rules, [], 0, expander)
  if (nodes.length === 1 && nodes[0]!.key === key) return nodes[0]!
  // Die Wurzel selbst ist eine Suche: Checkmk erzeugt je Treffer eine eigene Aggregation.
  return {
    key,
    kind: 'group',
    title: aggregation.comment || aggregation.id,
    subtitle: `${nodes.length} Aggregation${nodes.length === 1 ? '' : 'en'}`,
    searchLabel: searchLabel(aggregation.node.search),
    ruleId: null,
    ref,
    node: aggregation.node,
    args: {},
    depth: 0,
    instance: null,
    children: nodes.map((n) => shiftDepth(n, 1))
  }
}

function shiftDepth(n: TreeNode, by: number): TreeNode {
  return { ...n, depth: n.depth + by, children: n.children.map((c) => shiftDepth(c, by)) }
}

/** Ein BiNode ergibt einen Kasten – oder mit Expander einen je Treffer. */
function buildNodes(
  node: BiNode,
  ref: NodeRef,
  key: string,
  args: Record<string, string>,
  rules: Map<string, BiRule>,
  callStack: string[],
  depth: number,
  ex: Expander | undefined
): TreeNode[] {
  const label = searchLabel(node.search)
  if (ex && node.search.type !== 'empty') {
    const hits = ex.instances(node.search, args)
    if (hits !== null) {
      return hits.flatMap((h) =>
        buildAction(node, ref, instanceKey(key, h.id), { ...args, ...h.vars }, rules, callStack, depth, ex, null).map(
          (n) => ({ ...n, instance: n.instance ?? { id: h.id, of: label ?? 'Suche' } })
        )
      )
    }
  }
  return buildAction(node, ref, key, args, rules, callStack, depth, ex, label)
}

function buildAction(
  node: BiNode,
  ref: NodeRef,
  key: string,
  args: Record<string, string>,
  rules: Map<string, BiRule>,
  callStack: string[],
  depth: number,
  ex: Expander | undefined,
  label: string | null
): TreeNode[] {
  const base = { key, ref, node, depth, searchLabel: label, instance: null, children: [] as TreeNode[] }
  const action = node.action
  if (ex && (action.type === 'state_of_host' || action.type === 'state_of_service')) {
    const hits = ex.leafHits(action, args)
    if (hits?.length) {
      const of = action.type === 'state_of_host' ? `Host ~ ${substitute(action.host_regex, args)}` : `Service ~ ${substitute(action.service_regex, args)}`
      return hits.map((h) => ({
        ...base,
        key: instanceKey(key, h.id),
        kind: action.type === 'state_of_host' ? ('host' as const) : ('service' as const),
        title: h.title ?? h.id,
        subtitle: h.subtitle ?? '',
        ruleId: null,
        args,
        instance: { id: h.id, of }
      }))
    }
  }
  switch (action.type) {
    case 'state_of_host':
      return [{ ...base, kind: 'host', title: substitute(action.host_regex, args), subtitle: 'Host', ruleId: null, args }]
    case 'state_of_service':
      return [
        {
          ...base,
          kind: 'service',
          title: substitute(action.service_regex, args),
          subtitle: `Service · ${substitute(action.host_regex, args)}`,
          ruleId: null,
          args
        }
      ]
    case 'state_of_remaining_services':
      return [
        { ...base, kind: 'remaining', title: 'übrige Services', subtitle: substitute(action.host_regex, args), ruleId: null, args }
      ]
    case 'call_a_rule': {
      const rule = rules.get(action.rule_id)
      if (!rule) {
        return [{ ...base, kind: 'missing', title: action.rule_id, subtitle: 'Regel fehlt', ruleId: action.rule_id, args }]
      }
      const bound = bindArguments(rule, action.params.arguments, args)
      const title = substitute(rule.properties.title || rule.id, bound)
      if (callStack.includes(rule.id) || depth >= MAX_DEPTH) {
        return [{ ...base, kind: 'cycle', title, subtitle: 'Zyklus', ruleId: rule.id, args: bound }]
      }
      const children = rule.nodes.flatMap((child, index) =>
        buildNodes(
          child,
          { owner: 'rule', ruleId: rule.id, index },
          `${key}/${index}`,
          bound,
          rules,
          [...callStack, rule.id],
          depth + 1,
          ex
        )
      )
      return [
        {
          ...base,
          kind: 'rule',
          title,
          subtitle: functionLabel(rule.aggregation_function),
          ruleId: rule.id,
          args: bound,
          children
        }
      ]
    }
    default:
      return [
        {
          ...base,
          kind: 'missing',
          title: 'Unbekannte Aktion',
          subtitle: String((action as { type?: unknown }).type ?? '?'),
          ruleId: null,
          args
        }
      ]
  }
}

/** Alle Stellen im Paket, die eine Regel aufrufen. */
export function ruleUsages(pack: BiPack, ruleId: string): NodeRef[] {
  const refs: NodeRef[] = []
  for (const agg of pack.aggregations) {
    if (callsRule(agg.node, ruleId)) refs.push({ owner: 'aggregation', aggregationId: agg.id })
  }
  for (const rule of pack.rules) {
    rule.nodes.forEach((n, index) => {
      if (callsRule(n, ruleId)) refs.push({ owner: 'rule', ruleId: rule.id, index })
    })
  }
  return refs
}

function callsRule(node: BiNode, ruleId: string): boolean {
  return node.action.type === 'call_a_rule' && node.action.rule_id === ruleId
}

/** Regeln, die von keiner Aggregation aus erreichbar sind. */
export function unreachableRules(pack: BiPack): BiRule[] {
  const rules = new Map(pack.rules.map((r) => [r.id, r]))
  const seen = new Set<string>()
  const visit = (node: BiNode) => {
    if (node.action.type !== 'call_a_rule') return
    const id = node.action.rule_id
    if (seen.has(id)) return
    seen.add(id)
    rules.get(id)?.nodes.forEach(visit)
  }
  pack.aggregations.forEach((a: BiAggregation) => visit(a.node))
  return pack.rules.filter((r) => !seen.has(r.id))
}

export function findTreeNode(root: TreeNode | null, key: string | null): TreeNode | null {
  if (!root || !key) return null
  return findExact(root, key) ?? findExact(root, key, true)
}

/** Mit `prefix`: erster Treffer, dessen Schlüssel mit `<key>@` beginnt (Vorlage → Treffer). */
function findExact(n: TreeNode, key: string, prefix = false): TreeNode | null {
  if (prefix ? n.key.startsWith(`${key}@`) : n.key === key) return n
  for (const c of n.children) {
    const hit = findExact(c, key, prefix)
    if (hit) return hit
  }
  return null
}
