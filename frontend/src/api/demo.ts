// Demo-Backend ohne Checkmk: ein Beispielpaket und simulierte Zustände.
// Änderungen bleiben im localStorage des Browsers.

import { type StatusSnapshot, evaluateAggregation } from '@/bi/evaluate'
import type { PackDiff } from '@/bi/mutations'
import { buildAggregationTree } from '@/bi/tree'
import type { BiPack, PackSummary } from '@/bi/types'

import type { AggregationStatus, BiBackend, SaveReport } from './backend'

const STORAGE_KEY = 'bi-editor.demo.packs'

const cond = (pattern: string) => ({
  host_folder: '',
  host_choice: { type: 'host_name_regex', pattern },
  host_tags: {},
  host_label_groups: []
})
const opts = { disabled: false }
const aggOpts = {
  disabled: false,
  use_hard_states: false,
  escalate_downtimes_as_warn: false,
  downtime_only_on_full_problem_coverage: false,
  freeze_aggregations: false
}
const props = (title: string) => ({ title, comment: '', docu_url: '', icon: '', state_messages: {} })
const worst = { type: 'worst', count: 1, restrict_state: 2 } as const

export function demoPack(): BiPack {
  return {
    id: 'webshop',
    title: 'Webshop',
    contact_groups: ['all'],
    public: true,
    rules: [
      {
        id: 'webshop',
        pack_id: 'webshop',
        params: { arguments: [] },
        properties: props('Webshop'),
        aggregation_function: worst,
        computation_options: opts,
        node_visualization: { type: 'none', style_config: {} },
        nodes: [
          { search: { type: 'empty' }, action: { type: 'call_a_rule', rule_id: 'loadbalancer', params: { arguments: [] } } },
          { search: { type: 'empty' }, action: { type: 'call_a_rule', rule_id: 'webfarm', params: { arguments: [] } } },
          { search: { type: 'empty' }, action: { type: 'call_a_rule', rule_id: 'database', params: { arguments: [] } } }
        ]
      },
      {
        id: 'loadbalancer',
        pack_id: 'webshop',
        params: { arguments: [] },
        properties: props('Loadbalancer'),
        aggregation_function: worst,
        computation_options: opts,
        node_visualization: { type: 'none', style_config: {} },
        nodes: [
          { search: { type: 'empty' }, action: { type: 'state_of_host', host_regex: 'lb01' } },
          { search: { type: 'empty' }, action: { type: 'state_of_service', host_regex: 'lb01', service_regex: 'HAProxy' } }
        ]
      },
      {
        id: 'webfarm',
        pack_id: 'webshop',
        params: { arguments: [] },
        properties: props('Webserver-Farm'),
        aggregation_function: { type: 'count_ok', levels_ok: { type: 'count', value: 2 }, levels_warn: { type: 'count', value: 1 } },
        computation_options: opts,
        node_visualization: { type: 'none', style_config: {} },
        nodes: [
          {
            search: { type: 'host_search', conditions: cond('web.*'), refer_to: { type: 'host' } },
            action: { type: 'call_a_rule', rule_id: 'webserver', params: { arguments: ['$HOSTNAME$'] } }
          }
        ]
      },
      {
        id: 'webserver',
        pack_id: 'webshop',
        params: { arguments: ['HOST'] },
        properties: props('Webserver $HOST$'),
        aggregation_function: worst,
        computation_options: opts,
        node_visualization: { type: 'none', style_config: {} },
        nodes: [
          { search: { type: 'empty' }, action: { type: 'state_of_host', host_regex: '$HOST$' } },
          { search: { type: 'empty' }, action: { type: 'state_of_service', host_regex: '$HOST$', service_regex: 'HTTPS' } },
          { search: { type: 'empty' }, action: { type: 'state_of_service', host_regex: '$HOST$', service_regex: 'CPU load' } }
        ]
      },
      {
        id: 'database',
        pack_id: 'webshop',
        params: { arguments: [] },
        properties: props('Datenbank-Cluster'),
        aggregation_function: { type: 'best', count: 1, restrict_state: 1 },
        computation_options: opts,
        node_visualization: { type: 'none', style_config: {} },
        nodes: [
          { search: { type: 'empty' }, action: { type: 'call_a_rule', rule_id: 'dbnode', params: { arguments: ['db01'] } } },
          { search: { type: 'empty' }, action: { type: 'call_a_rule', rule_id: 'dbnode', params: { arguments: ['db02'] } } }
        ]
      },
      {
        id: 'dbnode',
        pack_id: 'webshop',
        params: { arguments: ['HOST'] },
        properties: props('DB $HOST$'),
        aggregation_function: worst,
        computation_options: opts,
        node_visualization: { type: 'none', style_config: {} },
        nodes: [
          { search: { type: 'empty' }, action: { type: 'state_of_host', host_regex: '$HOST$' } },
          { search: { type: 'empty' }, action: { type: 'state_of_service', host_regex: '$HOST$', service_regex: 'PostgreSQL' } }
        ]
      }
    ],
    aggregations: [
      {
        id: 'webshop',
        pack_id: 'webshop',
        comment: 'Webshop gesamt',
        customer: null,
        groups: { names: ['Anwendungen'], paths: [] },
        node: { search: { type: 'empty' }, action: { type: 'call_a_rule', rule_id: 'webshop', params: { arguments: [] } } },
        aggregation_visualization: { layout_id: 'builtin_default', line_style: 'round', ignore_rule_styles: false },
        computation_options: aggOpts
      },
      {
        id: 'database',
        pack_id: 'webshop',
        comment: 'Nur Datenbank',
        customer: null,
        groups: { names: ['Infrastruktur'], paths: [] },
        node: { search: { type: 'empty' }, action: { type: 'call_a_rule', rule_id: 'database', params: { arguments: [] } } },
        aggregation_visualization: { layout_id: 'builtin_default', line_style: 'round', ignore_rule_styles: false },
        computation_options: aggOpts
      }
    ]
  }
}

export function demoStatus(tick = 0): StatusSnapshot {
  // Ein bisschen Bewegung bei jedem Aktualisieren, damit die Vorschau lebt.
  const flap = (period: number, offset = 0) => ((tick + offset) % period === 0 ? 2 : 0)
  return {
    hosts: [
      { name: 'lb01', alias: 'Loadbalancer', state: 0 },
      { name: 'web01', alias: 'Web 1', state: 0 },
      { name: 'web02', alias: 'Web 2', state: 0 },
      { name: 'web03', alias: 'Web 3', state: tick % 4 === 3 ? 1 : 0 },
      { name: 'db01', alias: 'DB primär', state: 0 },
      { name: 'db02', alias: 'DB sekundär', state: 0 }
    ],
    services: [
      { host: 'lb01', description: 'HAProxy', state: 0, output: 'OK - 3 Backends aktiv' },
      { host: 'web01', description: 'HTTPS', state: 0, output: 'HTTP OK: 200 in 0.08s' },
      { host: 'web01', description: 'CPU load', state: 0, output: 'Load 0.4' },
      { host: 'web02', description: 'HTTPS', state: flap(3), output: 'HTTP 503' },
      { host: 'web02', description: 'CPU load', state: 1, output: 'Load 6.2 (warn 5.0)' },
      { host: 'web03', description: 'HTTPS', state: 0, output: 'HTTP OK: 200 in 0.11s' },
      { host: 'web03', description: 'CPU load', state: 0, output: 'Load 1.1' },
      { host: 'db01', description: 'PostgreSQL', state: flap(5, 2), output: 'Replikation verzögert' },
      { host: 'db02', description: 'PostgreSQL', state: 0, output: 'OK' }
    ]
  }
}

export class DemoBackend implements BiBackend {
  readonly kind = 'demo' as const
  readonly label = 'Demo (ohne Checkmk)'
  private tick = 0

  private read(): Record<string, BiPack> {
    try {
      const raw = localStorage.getItem(STORAGE_KEY)
      if (raw) return JSON.parse(raw) as Record<string, BiPack>
    } catch {
      /* kaputter Speicher → neu anfangen */
    }
    const p = demoPack()
    return { [p.id]: p }
  }

  private write(packs: Record<string, BiPack>) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(packs))
  }

  async listPacks(): Promise<PackSummary[]> {
    return Object.values(this.read()).map((p) => ({ id: p.id, title: p.title }))
  }

  async loadPack(id: string): Promise<BiPack> {
    const p = this.read()[id]
    if (!p) throw new Error(`Paket „${id}“ nicht gefunden`)
    return p
  }

  async savePack(_before: BiPack | null, after: BiPack, _diff: PackDiff): Promise<SaveReport> {
    const packs = this.read()
    packs[after.id] = after
    this.write(packs)
    return { applied: [`Paket ${after.id}`], errors: [] }
  }

  async deletePack(id: string): Promise<void> {
    const packs = this.read()
    delete packs[id]
    this.write(packs)
  }

  async loadStatus(): Promise<StatusSnapshot> {
    return demoStatus(this.tick++)
  }

  async aggregationStatus(names: string[]): Promise<Record<string, AggregationStatus>> {
    // Im Demo-Modus „rechnet Checkmk“ mit dem gespeicherten Stand.
    const out: Record<string, AggregationStatus> = {}
    const status = demoStatus(Math.max(0, this.tick - 1))
    for (const pack of Object.values(this.read())) {
      for (const agg of pack.aggregations) {
        const tree = buildAggregationTree(pack, agg.id)
        if (!tree || !names.includes(tree.title)) continue
        const r = evaluateAggregation(pack, agg.id, status).get(tree.key)
        if (r?.state !== null && r?.state !== undefined) out[tree.title] = { state: r.state, output: r.output }
      }
    }
    return out
  }

  reset() {
    localStorage.removeItem(STORAGE_KEY)
  }

  links = {
    editRule: () => null,
    activateChanges: () => null,
    biPacks: () => null
  }
}
