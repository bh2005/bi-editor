import { describe, expect, it } from 'vitest'

import heimnetz from '../../../examples/heimnetz.json'
import { type StatusSnapshot, evaluateAggregation } from './evaluate'
import { validatePack } from './mutations'
import { buildAggregationTree } from './tree'
import type { BiPack } from './types'

const pack = heimnetz as unknown as BiPack

const host = (name: string, state = 0) => ({ name, alias: name, state })
const status = (overrides: Record<string, number> = {}): StatusSnapshot => {
  const names = [
    'fritz.box',
    'fritz-repeater-flur',
    'Fritz.Repeater',
    'shellyplus1pm-a1b2',
    'ESP-1A2B3C',
    'robot-saugi',
    'printer-buero',
    'sensor-keller',
    'dect-basis',
    'notebook-anna',
    'tv-wohnzimmer',
    '192.168.178.42',
    'nas-keller'
  ]
  return {
    hosts: names.map((n) => host(n, overrides[n] ?? 0)),
    services: names.map((n) => ({ host: n, description: 'PING', state: 0 }))
  }
}

describe('Beispiel examples/heimnetz.json', () => {
  it('ist ein gültiges Paket', () => {
    expect(validatePack(pack).filter((p) => p.severity === 'error')).toEqual([])
    const tree = buildAggregationTree(pack, 'heimnetz')!
    expect(tree.title).toBe('FritzBox 192.168.178.1')
    expect(tree.children.map((c) => c.title)).toEqual([
      'FritzBox (Router)',
      'WLAN-Repeater',
      'Smart Home',
      'Büro & Telefonie',
      'Clients & Medien',
      'Sonstige Geräte',
      'Unbekannte Geräte (nur IP)'
    ])
  })

  it('ordnet jeden Host genau einer Gruppe zu', () => {
    const r = evaluateAggregation(pack, 'heimnetz', status())
    const instances = [...r.entries()]
      .filter(([k]) => /^agg:heimnetz\/\d+\/\d+$/.test(k))
      .reduce((sum, [, v]) => sum + v.instances, 0)
    // 13 Hosts; die FritzBox hängt ohne Suche direkt an ihrer Regel
    expect(instances).toBe(13)
    expect(r.get('agg:heimnetz/5/0')!.instances).toBe(1) // Sonstige: nur nas-keller
    expect(r.get('agg:heimnetz')!.state).toBe(0)
  })

  it('gewichtet die Zweige wie beschrieben', () => {
    const state = (o: Record<string, number>) => evaluateAggregation(pack, 'heimnetz', status(o)).get('agg:heimnetz')!.state
    expect(state({ 'fritz.box': 1 })).toBe(2) // Router DOWN → CRIT
    expect(state({ 'printer-buero': 1 })).toBe(1) // Büro höchstens WARN
    expect(state({ 'notebook-anna': 1 })).toBe(0) // Clients nur Information
    expect(state({ 'fritz-repeater-flur': 1 })).toBe(1) // 1 von 2 Repeatern → WARN
    expect(state({ 'fritz-repeater-flur': 1, 'Fritz.Repeater': 1 })).toBe(2)
  })
})
