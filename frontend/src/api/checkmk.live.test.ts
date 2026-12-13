// @vitest-environment node
//
// Live-Test gegen eine echte Checkmk-Site. Läuft nur mit CMK_LIVE=1 und
// Zugangsdaten in frontend/.env.local (CMK_URL, CMK_USER, CMK_SECRET).
//
//   CMK_LIVE=1 npx vitest run src/api/checkmk.live.test.ts
//
// Legt das Paket „bi_editor_it“ an, ändert es, vergleicht die eigene
// Statusberechnung mit der von Checkmk und löscht es wieder. Aktiviert dabei
// Änderungen auf der Site – nur gegen Testinstanzen laufen lassen.
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { type StatusSnapshot, evaluateAggregation } from '@/bi/evaluate'
import { DEFAULT_COMPUTATION, DEFAULT_RULE_COMPUTATION, clone, diffPacks, diffSize } from '@/bi/mutations'
import type { BiAggregation, BiPack, BiRule } from '@/bi/types'

import { CheckmkBackend } from './checkmk'

const LIVE = process.env.CMK_LIVE === '1'
const env: Record<string, string> = LIVE
  ? Object.fromEntries(
      readFileSync(new URL('../../.env.local', import.meta.url), 'utf-8')
        .split('\n')
        .filter((l) => l.includes('=') && !l.startsWith('#'))
        .map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()])
    )
  : {}
const API = `${(env.CMK_URL ?? '').replace(/\/$/, '')}/check_mk/api/1.0`
const AUTH = { Authorization: `Bearer ${env.CMK_USER} ${env.CMK_SECRET}` }
const PACK = 'bi_editor_it'

async function activate() {
  const pending = await fetch(`${API}/domain-types/activation_run/collections/pending_changes`, {
    headers: { ...AUTH, Accept: 'application/json' }
  })
  const etag = pending.headers.get('ETag') ?? '*'
  const body = (await pending.json()) as { value?: unknown[] }
  if (!body.value?.length) return
  const res = await fetch(`${API}/domain-types/activation_run/actions/activate-changes/invoke`, {
    method: 'POST',
    headers: { ...AUTH, Accept: 'application/json', 'Content-Type': 'application/json', 'If-Match': etag },
    body: JSON.stringify({ redirect: false, sites: [], force_foreign_changes: true })
  })
  expect(res.status, await res.clone().text()).toBeLessThan(300)
  const run = (await res.json()) as { id: string }
  for (let i = 0; i < 60; i++) {
    const st = await fetch(`${API}/objects/activation_run/${run.id}`, { headers: { ...AUTH, Accept: 'application/json' } })
    const d = (await st.json()) as { extensions?: { is_running?: boolean } }
    if (!d.extensions?.is_running) return
    await new Promise((r) => setTimeout(r, 1000))
  }
  throw new Error('Aktivierung läuft zu lange')
}

const rule = (id: string, title: string, params: string[], nodes: BiRule['nodes'], fn: BiRule['aggregation_function']): BiRule => ({
  id,
  pack_id: PACK,
  params: { arguments: params },
  properties: { title, comment: '', docu_url: '', icon: '', state_messages: {} },
  aggregation_function: fn,
  computation_options: { ...DEFAULT_RULE_COMPUTATION },
  node_visualization: { type: 'none', style_config: {} },
  nodes
})
const aggregation = (id: string, ruleId: string): BiAggregation => ({
  id,
  pack_id: PACK,
  comment: 'BI-Editor-Integrationstest',
  customer: null,
  groups: { names: ['BI Editor IT'], paths: [] },
  node: { search: { type: 'empty' }, action: { type: 'call_a_rule', rule_id: ruleId, params: { arguments: [] } } },
  aggregation_visualization: { layout_id: 'builtin_default', line_style: 'round', ignore_rule_styles: false },
  computation_options: { ...DEFAULT_COMPUTATION }
})
const worst = { type: 'worst', count: 1, restrict_state: 2 } as const

describe.skipIf(!LIVE)('Checkmk live', () => {
  const be = new CheckmkBackend(API, null, AUTH)
  let status: StatusSnapshot

  // Aufräumen vor und nach dem Lauf: Inhalt entfernen, Paket löschen, aktivieren.
  const cleanup = async () => {
    const cur = await be.loadPack(PACK).catch(() => null)
    if (!cur) return
    const empty: BiPack = { ...cur, rules: [], aggregations: [] }
    const report = await be.savePack(cur, empty, diffPacks(cur, empty))
    expect(report.errors).toEqual([])
    await be.deletePack(PACK)
    await activate()
  }
  beforeAll(cleanup, 60_000)
  afterAll(cleanup, 60_000)

  it('liest das Default Pack vollständig und verlustfrei', async () => {
    const packs = await be.listPacks()
    expect(packs.map((p) => p.id)).toContain('default')
    const p = await be.loadPack('default')
    expect(p.rules.length).toBeGreaterThan(5)
    expect(p.aggregations.length).toBeGreaterThan(0)
    expect(diffSize(diffPacks(p, clone(p)))).toBe(0)
    status = await be.loadStatus()
    expect(status.hosts.length).toBeGreaterThan(0)
    // Default-Aggregation sucht per Tag tcp – Ergebnis muss mit Checkmks Hostliste übereinstimmen
    const r = evaluateAggregation(p, p.aggregations[0]!.id, status)
    const expected = status.hosts.filter((h) => h.tags?.tcp === 'tcp').length
    expect(r.get(`agg:${p.aggregations[0]!.id}`)?.instances ?? 0).toBe(expected)
  })

  it('legt ein Paket an, ändert es und rechnet wie Checkmk', async () => {
    const withSvc = status.hosts.find((h) => status.services.some((s) => s.host === h.name))!
    expect(withSvc, 'Site braucht mindestens einen Host mit Services').toBeTruthy()
    const pack: BiPack = {
      id: PACK,
      title: 'BI Editor IT',
      contact_groups: [],
      public: true,
      rules: [
        rule('it_host', 'IT Host $HOST$', ['HOST'], [
          { search: { type: 'empty' }, action: { type: 'state_of_host', host_regex: '$HOST$' } },
          { search: { type: 'empty' }, action: { type: 'state_of_service', host_regex: '$HOST$', service_regex: 'PING' } },
          { search: { type: 'empty' }, action: { type: 'state_of_remaining_services', host_regex: '$HOST$' } }
        ], worst),
        rule('it_all', 'BI Editor IT Alle', [], [
          {
            search: {
              type: 'host_search',
              conditions: { host_folder: '', host_choice: { type: 'host_name_regex', pattern: '.*' }, host_tags: {}, host_label_groups: [] },
              refer_to: { type: 'host' }
            },
            action: { type: 'call_a_rule', rule_id: 'it_host', params: { arguments: ['$HOSTNAME$'] } }
          }
        ], { type: 'count_ok', levels_ok: { type: 'percentage', value: 90 }, levels_warn: { type: 'percentage', value: 50 } }),
        rule('it_root', 'BI Editor IT', [], [
          { search: { type: 'empty' }, action: { type: 'call_a_rule', rule_id: 'it_host', params: { arguments: [withSvc.name] } } },
          { search: { type: 'empty' }, action: { type: 'call_a_rule', rule_id: 'it_all', params: { arguments: [] } } }
        ], worst)
      ],
      aggregations: [aggregation('it_agg', 'it_root'), aggregation('it_agg_all', 'it_all')]
    }
    const empty: BiPack = { ...pack, rules: [], aggregations: [] }
    const report = await be.savePack(null, pack, diffPacks(empty, pack))
    expect(report.errors).toEqual([])

    const loaded = await be.loadPack(PACK)
    expect(loaded.rules.map((r) => r.id).sort()).toEqual(['it_all', 'it_host', 'it_root'])
    expect(loaded.rules.find((r) => r.id === 'it_all')!.nodes).toEqual(pack.rules[1]!.nodes)

    // Ändern: Wurzel auf „best“ umstellen → genau eine Regel geändert
    const edited = clone(loaded)
    edited.rules.find((r) => r.id === 'it_root')!.aggregation_function = { type: 'best', count: 1, restrict_state: 2 }
    const d = diffPacks(loaded, edited)
    expect(diffSize(d)).toBe(1)
    expect((await be.savePack(loaded, edited, d)).errors).toEqual([])
    const again = await be.loadPack(PACK)
    expect(again.rules.find((r) => r.id === 'it_root')!.aggregation_function.type).toBe('best')

    // Vergleich mit der Berechnung in Checkmk
    await activate()
    const fresh = await be.loadStatus()
    const cmk = await be.aggregationStatus(['BI Editor IT', 'BI Editor IT Alle'])
    const mine = {
      'BI Editor IT': evaluateAggregation(again, 'it_agg', fresh).get('agg:it_agg')?.state,
      'BI Editor IT Alle': evaluateAggregation(again, 'it_agg_all', fresh).get('agg:it_agg_all')?.state
    }
    console.log('Checkmk:', JSON.stringify(cmk), 'Editor:', JSON.stringify(mine))
    expect(Object.keys(cmk).sort()).toEqual(['BI Editor IT', 'BI Editor IT Alle'])
    expect(mine['BI Editor IT']).toBe(cmk['BI Editor IT']!.state)
    expect(mine['BI Editor IT Alle']).toBe(cmk['BI Editor IT Alle']!.state)
  }, 120_000)
})
