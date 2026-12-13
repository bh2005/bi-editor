// Reine Bearbeitungsoperationen auf einem BI-Paket. Jede Funktion liefert ein
// neues Paket und lässt das übergebene unverändert — so bleiben Undo/Redo und
// die Änderungserkennung beim Speichern trivial.

import { ruleUsages } from './tree'
import type { NodeRef } from './tree'
import type { AggregationFunction, BiAggregation, BiNode, BiPack, BiRule } from './types'

export function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T
}

/** Vorgaben wie Checkmk 2.5 sie für neue Aggregationen liefert. */
export const DEFAULT_COMPUTATION = {
  disabled: false,
  use_hard_states: false,
  escalate_downtimes_as_warn: false,
  downtime_only_on_full_problem_coverage: false,
  freeze_aggregations: false
}

export const DEFAULT_RULE_COMPUTATION = { disabled: false }

export function uniqueId(base: string, taken: Iterable<string>): string {
  const used = new Set(taken)
  const slug =
    base
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9_]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'rule'
  if (!used.has(slug)) return slug
  for (let i = 2; ; i++) if (!used.has(`${slug}_${i}`)) return `${slug}_${i}`
}

export function newRule(pack: BiPack, title: string, params: string[] = []): BiRule {
  return {
    id: uniqueId(title, pack.rules.map((r) => r.id)),
    pack_id: pack.id,
    nodes: [],
    params: { arguments: params },
    properties: { title, comment: '', docu_url: '', icon: '', state_messages: {} },
    aggregation_function: { type: 'worst', count: 1, restrict_state: 2 },
    computation_options: { ...DEFAULT_RULE_COMPUTATION },
    node_visualization: { type: 'none', style_config: {} }
  }
}

export const nodeFactories = {
  host: (hostRegex = '$HOSTNAME$'): BiNode => ({
    search: { type: 'empty' },
    action: { type: 'state_of_host', host_regex: hostRegex }
  }),
  service: (hostRegex = '$HOSTNAME$', serviceRegex = 'CPU load'): BiNode => ({
    search: { type: 'empty' },
    action: { type: 'state_of_service', host_regex: hostRegex, service_regex: serviceRegex }
  }),
  remaining: (hostRegex = '$HOSTNAME$'): BiNode => ({
    search: { type: 'empty' },
    action: { type: 'state_of_remaining_services', host_regex: hostRegex }
  }),
  call: (ruleId: string, args: string[] = []): BiNode => ({
    search: { type: 'empty' },
    action: { type: 'call_a_rule', rule_id: ruleId, params: { arguments: args } }
  }),
  hostSearch: (pattern: string, inner: BiNode['action']): BiNode => ({
    search: {
      type: 'host_search',
      conditions: {
        host_folder: '',
        host_choice: { type: 'host_name_regex', pattern },
        host_tags: {},
        host_label_groups: []
      },
      refer_to: { type: 'host' }
    },
    action: inner
  })
}

export function getNodeAt(pack: BiPack, ref: NodeRef): BiNode | null {
  if (ref.owner === 'aggregation') return pack.aggregations.find((a) => a.id === ref.aggregationId)?.node ?? null
  return pack.rules.find((r) => r.id === ref.ruleId)?.nodes[ref.index] ?? null
}

export function replaceNode(pack: BiPack, ref: NodeRef, node: BiNode): BiPack {
  const next = clone(pack)
  if (ref.owner === 'aggregation') {
    const agg = next.aggregations.find((a) => a.id === ref.aggregationId)
    if (agg) agg.node = clone(node)
  } else {
    const rule = next.rules.find((r) => r.id === ref.ruleId)
    if (rule && ref.index < rule.nodes.length) rule.nodes[ref.index] = clone(node)
  }
  return next
}

export function updateRule(pack: BiPack, ruleId: string, patch: (rule: BiRule) => void): BiPack {
  const next = clone(pack)
  const rule = next.rules.find((r) => r.id === ruleId)
  if (rule) patch(rule)
  return next
}

export function setFunction(pack: BiPack, ruleId: string, fn: AggregationFunction): BiPack {
  return updateRule(pack, ruleId, (r) => {
    r.aggregation_function = clone(fn)
  })
}

export function appendChild(pack: BiPack, ruleId: string, node: BiNode): BiPack {
  return updateRule(pack, ruleId, (r) => {
    r.nodes.push(clone(node))
  })
}

/** Legt eine neue Regel an und hängt einen Aufruf darauf an die Elternregel. */
export function appendNewRule(pack: BiPack, parentRuleId: string, title: string): { pack: BiPack; ruleId: string } {
  const parent = pack.rules.find((r) => r.id === parentRuleId)
  const params = parent?.params.arguments ?? []
  const rule = newRule(pack, title, [...params])
  const next = clone(pack)
  next.rules.push(rule)
  const p = next.rules.find((r) => r.id === parentRuleId)
  p?.nodes.push(nodeFactories.call(rule.id, params.map((a) => `$${a}$`)))
  return { pack: next, ruleId: rule.id }
}

export function removeNode(pack: BiPack, ruleId: string, index: number): BiPack {
  return updateRule(pack, ruleId, (r) => {
    r.nodes.splice(index, 1)
  })
}

export function moveNode(pack: BiPack, ruleId: string, index: number, delta: number): BiPack {
  return updateRule(pack, ruleId, (r) => {
    const target = index + delta
    if (target < 0 || target >= r.nodes.length) return
    const [n] = r.nodes.splice(index, 1)
    if (n) r.nodes.splice(target, 0, n)
  })
}

export function removeRule(pack: BiPack, ruleId: string): BiPack {
  if (ruleUsages(pack, ruleId).length) throw new Error(`Regel „${ruleId}“ wird noch verwendet`)
  const next = clone(pack)
  next.rules = next.rules.filter((r) => r.id !== ruleId)
  return next
}

/** Neue Aggregation inklusive leerer Wurzelregel. */
export function addAggregation(pack: BiPack, title: string, group = 'Main'): { pack: BiPack; aggregationId: string } {
  const rule = newRule(pack, title)
  const aggregation: BiAggregation = {
    id: uniqueId(title, pack.aggregations.map((a) => a.id)),
    pack_id: pack.id,
    comment: title,
    customer: null,
    groups: { names: [group], paths: [] },
    node: nodeFactories.call(rule.id),
    aggregation_visualization: { layout_id: 'builtin_default', line_style: 'round', ignore_rule_styles: false },
    computation_options: { ...DEFAULT_COMPUTATION }
  }
  const next = clone(pack)
  next.rules.push(rule)
  next.aggregations.push(aggregation)
  return { pack: next, aggregationId: aggregation.id }
}

export function updateAggregation(pack: BiPack, id: string, patch: (a: BiAggregation) => void): BiPack {
  const next = clone(pack)
  const agg = next.aggregations.find((a) => a.id === id)
  if (agg) patch(agg)
  return next
}

export function removeAggregation(pack: BiPack, id: string): BiPack {
  const next = clone(pack)
  next.aggregations = next.aggregations.filter((a) => a.id !== id)
  return next
}

// ── Prüfung ─────────────────────────────────────────────────────────────────

export interface Problem {
  severity: 'error' | 'warning'
  message: string
  ruleId?: string
  aggregationId?: string
}

export function validatePack(pack: BiPack): Problem[] {
  const problems: Problem[] = []
  const ruleIds = new Map<string, number>()
  pack.rules.forEach((r) => ruleIds.set(r.id, (ruleIds.get(r.id) ?? 0) + 1))
  for (const [id, n] of ruleIds) {
    if (n > 1) problems.push({ severity: 'error', message: `Regel-ID „${id}“ ist doppelt`, ruleId: id })
  }
  const rules = new Map(pack.rules.map((r) => [r.id, r]))
  const checkCall = (node: BiNode, where: Omit<Problem, 'severity' | 'message'>) => {
    if (node.action.type !== 'call_a_rule') return
    const target = rules.get(node.action.rule_id)
    if (!target) {
      problems.push({ severity: 'error', message: `Aufgerufene Regel „${node.action.rule_id}“ fehlt`, ...where })
      return
    }
    const want = target.params.arguments.length
    const got = node.action.params.arguments.length
    if (want !== got) {
      problems.push({
        severity: 'warning',
        message: `„${target.id}“ erwartet ${want} Argument(e), bekommt ${got}`,
        ...where
      })
    }
  }
  for (const agg of pack.aggregations) checkCall(agg.node, { aggregationId: agg.id })
  for (const rule of pack.rules) {
    if (!rule.nodes.length) problems.push({ severity: 'warning', message: `Regel „${rule.id}“ hat keine Kinder`, ruleId: rule.id })
    rule.nodes.forEach((n) => checkCall(n, { ruleId: rule.id }))
  }
  return problems
}

// ── Änderungsliste fürs Speichern ───────────────────────────────────────────

export interface PackDiff {
  packChanged: boolean
  rules: { create: BiRule[]; update: BiRule[]; remove: string[] }
  aggregations: { create: BiAggregation[]; update: BiAggregation[]; remove: string[] }
}

export function diffPacks(before: BiPack, after: BiPack): PackDiff {
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
  const byId = <T extends { id: string }>(xs: T[]) => new Map(xs.map((x) => [x.id, x]))
  const diffList = <T extends { id: string }>(a: T[], b: T[]) => {
    const old = byId(a)
    const neu = byId(b)
    return {
      create: b.filter((x) => !old.has(x.id)),
      update: b.filter((x) => old.has(x.id) && !same(old.get(x.id), x)),
      remove: a.filter((x) => !neu.has(x.id)).map((x) => x.id)
    }
  }
  return {
    packChanged:
      before.title !== after.title ||
      before.public !== after.public ||
      !same(before.contact_groups, after.contact_groups),
    rules: diffList(before.rules, after.rules),
    aggregations: diffList(before.aggregations, after.aggregations)
  }
}

/**
 * Sortiert Regeln so, dass jede Regel nach allen Regeln kommt, die sie aufruft
 * (aufgerufene zuerst). Checkmk lehnt Regeln ab, die auf noch nicht vorhandene
 * Regeln verweisen, und das Löschen von Regeln, die noch aufgerufen werden –
 * beim Anlegen gilt diese Reihenfolge, beim Löschen die umgekehrte.
 */
export function calleesFirst(rules: BiRule[]): BiRule[] {
  const byId = new Map(rules.map((r) => [r.id, r]))
  const done = new Set<string>()
  const out: BiRule[] = []
  const visit = (r: BiRule, path: Set<string>) => {
    if (done.has(r.id) || path.has(r.id)) return
    path.add(r.id)
    for (const n of r.nodes) {
      const callee = n.action.type === 'call_a_rule' ? byId.get(n.action.rule_id) : undefined
      if (callee) visit(callee, path)
    }
    path.delete(r.id)
    done.add(r.id)
    out.push(r)
  }
  rules.forEach((r) => visit(r, new Set()))
  return out
}

export function diffSize(d: PackDiff): number {
  return (
    (d.packChanged ? 1 : 0) +
    d.rules.create.length +
    d.rules.update.length +
    d.rules.remove.length +
    d.aggregations.create.length +
    d.aggregations.update.length +
    d.aggregations.remove.length
  )
}
