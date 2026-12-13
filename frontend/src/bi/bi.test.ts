import { describe, expect, it } from 'vitest'

import { demoPack, demoStatus } from '@/api/demo'

import { type StatusSnapshot, applyFunction, makeExpander, evaluateAggregation, expandSearch, hostNameMatches, matchesLabels, regexMatch } from './evaluate'
import { NODE_W, layoutTree } from './layout'
import {
  addAggregation,
  appendNewRule,
  calleesFirst,
  diffPacks,
  diffSize,
  moveNode,
  removeNode,
  removeRule,
  uniqueId,
  validatePack
} from './mutations'
import { type TreeNode, buildAggregationTree, findTreeNode, functionLabel, ruleUsages, substitute, unreachableRules } from './tree'

describe('tree', () => {
  it('baut den Baum einer Aggregation und setzt Argumente ein', () => {
    const tree = buildAggregationTree(demoPack(), 'database')!
    expect(tree.title).toBe('Datenbank-Cluster')
    expect(tree.children.map((c) => c.title)).toEqual(['DB db01', 'DB db02'])
    const host = tree.children[0]!.children[0]!
    expect(host.kind).toBe('host')
    expect(host.title).toBe('db01')
    expect(host.ref).toEqual({ owner: 'rule', ruleId: 'dbnode', index: 0 })
    expect(host.key).toBe('agg:database/0/0')
  })

  it('kennzeichnet Suchknoten und lässt Suchvariablen stehen', () => {
    const tree = buildAggregationTree(demoPack(), 'webshop')!
    const farm = tree.children[1]!
    const search = farm.children[0]!
    expect(search.searchLabel).toContain('web.*')
    expect(search.title).toBe('Webserver $HOSTNAME$')
  })

  it('erkennt fehlende Regeln und Zyklen', () => {
    const p = demoPack()
    p.rules.find((r) => r.id === 'dbnode')!.nodes.push({
      search: { type: 'empty' },
      action: { type: 'call_a_rule', rule_id: 'database', params: { arguments: [] } }
    })
    p.rules.find((r) => r.id === 'loadbalancer')!.nodes.push({
      search: { type: 'empty' },
      action: { type: 'call_a_rule', rule_id: 'gibtsnicht', params: { arguments: [] } }
    })
    const tree = buildAggregationTree(p, 'webshop')!
    const kinds: string[] = []
    const walk = (n: typeof tree) => {
      kinds.push(n.kind)
      n.children.forEach(walk)
    }
    walk(tree)
    expect(kinds).toContain('cycle')
    expect(kinds).toContain('missing')
  })

  it('findet Verwendungen und unerreichbare Regeln', () => {
    const p = demoPack()
    expect(ruleUsages(p, 'dbnode')).toHaveLength(2)
    p.rules.push({ ...p.rules[0]!, id: 'waise' })
    expect(unreachableRules(p).map((r) => r.id)).toEqual(['waise'])
  })

  it('beschriftet Funktionen', () => {
    expect(functionLabel({ type: 'worst', count: 1, restrict_state: 2 })).toBe('worst')
    expect(functionLabel({ type: 'best', count: 2, restrict_state: 1 })).toBe('best (2.) · max WARN')
    expect(
      functionLabel({ type: 'count_ok', levels_ok: { type: 'percentage', value: 50 }, levels_warn: { type: 'count', value: 1 } })
    ).toBe('OK ≥ 50 % · WARN ≥ 1')
    expect(substitute('$A$-$B$', { A: 'x' })).toBe('x-$B$')
  })
})

describe('layout', () => {
  it('setzt Eltern mittig über die Kinder und erzeugt Sammelschienen', () => {
    const tree = buildAggregationTree(demoPack(), 'database')!
    const l = layoutTree(tree)
    const root = l.nodes.find((n) => n.node.key === tree.key)!
    const kids = l.nodes.filter((n) => n.node.depth === 1)
    const center = (kids[0]!.x + kids[1]!.x) / 2
    expect(root.x).toBeCloseTo(center)
    expect(l.edges.find((e) => e.key === tree.key)!.d).toMatch(/^M\d/)
    expect(l.width).toBeGreaterThanOrEqual(NODE_W * 4)
  })

  it('blendet zugeklappte Teilbäume aus', () => {
    const tree = buildAggregationTree(demoPack(), 'database')!
    const l = layoutTree(tree, new Set([tree.key]))
    expect(l.nodes).toHaveLength(1)
    expect(l.nodes[0]!.collapsedChildren).toBe(2)
  })
})

describe('evaluate', () => {
  it('wendet worst/best/count_ok wie Checkmk an', () => {
    expect(applyFunction({ type: 'worst', count: 1, restrict_state: 2 }, [0, 3, 2])).toBe(2)
    expect(applyFunction({ type: 'worst', count: 1, restrict_state: 2 }, [0, 3, 1])).toBe(3)
    expect(applyFunction({ type: 'worst', count: 2, restrict_state: 2 }, [0, 2, 1])).toBe(1)
    expect(applyFunction({ type: 'worst', count: 1, restrict_state: 1 }, [0, 2])).toBe(1)
    expect(applyFunction({ type: 'best', count: 1, restrict_state: 2 }, [2, 1])).toBe(1)
    const ok2 = { type: 'count_ok', levels_ok: { type: 'count', value: 2 }, levels_warn: { type: 'count', value: 1 } } as const
    expect(applyFunction(ok2, [0, 0, 2])).toBe(0)
    expect(applyFunction(ok2, [0, 2, 2])).toBe(1)
    expect(applyFunction(ok2, [2, 2])).toBe(2)
    expect(applyFunction(ok2, [])).toBeNull()
  })

  it('verankert Regex wie re.match nur am Anfang', () => {
    expect(regexMatch('web', 'web01')).toBeTruthy()
    expect(regexMatch('web', 'myweb01')).toBeNull()
    // Ungültige Muster treffen nichts (Python würde hier einen Fehler werfen)
    expect(regexMatch('[', '[')).toBeNull()
    expect(regexMatch('(?P<n>web)\\d', 'web1')?.groups?.n).toBe('web')
  })

  it('wertet die Demo-Aggregation inklusive Hostsuche aus', () => {
    const p = demoPack()
    // Tick 3: web02 HTTPS CRIT, web03 DOWN, db01 PostgreSQL CRIT
    const r = evaluateAggregation(p, 'webshop', demoStatus(3))
    const farmSearch = r.get('agg:webshop/1/0')!
    expect(farmSearch.instances).toBe(3)
    expect(farmSearch.state).toBe(2)
    // count_ok: nur web01 OK → unter 2, aber ≥ 1 → WARN
    expect(r.get('agg:webshop/1')!.state).toBe(1)
    // best mit db02 OK → OK, obwohl db01 CRIT ist
    expect(r.get('agg:webshop/2/0')!.state).toBe(2)
    expect(r.get('agg:webshop/2')!.state).toBe(0)
    expect(r.get('agg:webshop')!.state).toBe(1)
    // Tick 1: alles grün bis auf web02 CPU WARN → Farm OK (2 von 3), Gesamt OK
    const ok = evaluateAggregation(p, 'webshop', demoStatus(1))
    expect(ok.get('agg:webshop')!.state).toBe(0)
  })

  it('markiert nicht auswertbare Suchen grau statt sie zu raten', () => {
    const p = demoPack()
    const farm = p.rules.find((r) => r.id === 'webfarm')!
    const s = farm.nodes[0]!.search
    if (s.type === 'host_search') s.refer_to = { type: 'child' }
    const r = evaluateAggregation(p, 'webshop', demoStatus(0))
    expect(r.get('agg:webshop/1/0')!.state).toBeNull()
    expect(r.get('agg:webshop/1')!.output).toBe('teilweise ausgewertet')
  })

  it('sucht Host-Namen wie Checkmk: exakt ohne Regex-Zeichen, sonst mit implizitem $', () => {
    const hosts = ['web01', 'web01-old', 'web02', 'db01'].map((name) => ({ name, alias: name, state: 0 }))
    const names = (p: string) => hostNameMatches(hosts, p).map((m) => m.host.name)
    expect(names('web01')).toEqual(['web01'])
    expect(names('web')).toEqual([]) // kein Regex-Zeichen → exakter Name
    expect(names('web\\d+')).toEqual([]) // \d und + zählen nicht als Regex-Zeichen
    expect(names('web.*')).toEqual(['web01', 'web01-old', 'web02'])
    expect(names('web0[12]')).toEqual(['web01', 'web02']) // implizites $
    expect(hostNameMatches(hosts, '(.*)')[3]!.groups).toEqual(['db01'])
  })

  it('filtert Suchen nach Tags, Labels und Ordner', () => {
    const status: StatusSnapshot = {
      hosts: [
        { name: 'a', alias: 'a', state: 0, tags: { tcp: 'tcp', crit: 'prod' }, labels: { os: 'linux' }, folder: 'linux/' },
        { name: 'b', alias: 'b', state: 1, tags: { snmp: 'snmp', crit: 'test' }, labels: {}, folder: 'net/' }
      ],
      services: []
    }
    const search = (cond: Record<string, unknown>) =>
      expandSearch(
        {
          type: 'host_search',
          conditions: { host_folder: '', host_choice: { type: 'all_hosts' }, host_tags: {}, host_label_groups: [], ...cond },
          refer_to: { type: 'host' }
        },
        {},
        status
      )!.map((v) => v.HOSTNAME)
    expect(search({ host_tags: { tcp: 'tcp' } })).toEqual(['a'])
    expect(search({ host_tags: { crit: { $ne: 'prod' } } })).toEqual(['b'])
    expect(search({ host_tags: { crit: { $or: ['prod', 'test'] } } })).toEqual(['a', 'b'])
    expect(search({ host_label_groups: [['and', [['and', 'os:linux']]]] })).toEqual(['a'])
    expect(search({ host_label_groups: [['and', [['not', 'os:linux']]]] })).toEqual(['b'])
    expect(search({ host_folder: 'net' })).toEqual(['b'])
    expect(matchesLabels({}, [{ operator: 'and', label_group: [{ operator: 'and', label: 'x:y' }] }])).toBe(false)
  })

  it('wertet „übrige Services“ ohne die ausdrücklich verwendeten aus', () => {
    const p = demoPack()
    const ws = p.rules.find((r) => r.id === 'webserver')!
    ws.nodes = [
      { search: { type: 'empty' }, action: { type: 'state_of_service', host_regex: '$HOST$', service_regex: 'HTTPS' } },
      { search: { type: 'empty' }, action: { type: 'state_of_remaining_services', host_regex: '$HOST$' } }
    ]
    const r = evaluateAggregation(p, 'webshop', demoStatus(1))
    // Je Webserver bleibt nur „CPU load“ übrig; web02 hat dort WARN
    expect(r.get('agg:webshop/1/0/1')!.instances).toBe(3)
    expect(r.get('agg:webshop/1/0/1')!.state).toBe(1)
  })
})

describe('Treffer einzeln', () => {
  const walk = (n: TreeNode, out: TreeNode[] = []) => {
    out.push(n)
    n.children.forEach((c) => walk(c, out))
    return out
  }

  it('zeigt jeden Suchtreffer als eigenen Kasten mit echtem Namen', () => {
    const tree = buildAggregationTree(demoPack(), 'webshop', makeExpander(demoStatus(3)))!
    const farm = tree.children[1]!
    expect(farm.children.map((c) => c.title)).toEqual(['Webserver web01', 'Webserver web02', 'Webserver web03'])
    expect(farm.children[0]!.instance).toEqual({ id: 'web01', of: '∀ Host: Name ~ web.*' })
    // Blätter tragen den echten Host-Namen statt $HOST$
    expect(farm.children[2]!.children.map((c) => c.title)).toEqual(['web03', 'HTTPS', 'CPU load'])
    // Bearbeitet wird weiterhin die Vorlage
    expect(farm.children[1]!.ref).toEqual({ owner: 'rule', ruleId: 'webfarm', index: 0 })
  })

  it('verwendet in Baum und Auswertung dieselben Schlüssel', () => {
    const p = demoPack()
    const status = demoStatus(3)
    const tree = buildAggregationTree(p, 'webshop', makeExpander(status))!
    const r = evaluateAggregation(p, 'webshop', status, { expand: true })
    const missing = walk(tree).filter((n) => !r.has(n.key)).map((n) => n.key)
    expect(missing).toEqual([])
    // Gleiches Gesamtergebnis wie ohne Aufklappen
    expect(r.get(tree.key)!.state).toBe(evaluateAggregation(p, 'webshop', status).get(tree.key)!.state)
    const web03 = tree.children[1]!.children[2]!
    expect(r.get(web03.key)!.state).toBe(2) // Host DOWN → CRIT
  })

  it('fasst eine Suche an der Wurzel als Gruppe je Treffer zusammen', () => {
    const p = demoPack()
    p.aggregations[1]!.node = {
      search: {
        type: 'host_search',
        conditions: { host_folder: '', host_choice: { type: 'host_name_regex', pattern: 'db.*' }, host_tags: {}, host_label_groups: [] },
        refer_to: { type: 'host' }
      },
      action: { type: 'call_a_rule', rule_id: 'dbnode', params: { arguments: ['$HOSTNAME$'] } }
    }
    const tree = buildAggregationTree(p, 'database', makeExpander(demoStatus(0)))!
    expect(tree.kind).toBe('group')
    expect(tree.children.map((c) => c.title)).toEqual(['DB db01', 'DB db02'])
    expect(tree.children[0]!.depth).toBe(1)
  })

  it('findet zu einem Vorlagen-Schlüssel den ersten Treffer', () => {
    const tree = buildAggregationTree(demoPack(), 'webshop', makeExpander(demoStatus(0)))!
    expect(findTreeNode(tree, 'agg:webshop/1/0')!.title).toBe('Webserver web01')
  })
})

describe('mutations', () => {
  it('erzeugt eindeutige IDs', () => {
    expect(uniqueId('Mein Prozess!', [])).toBe('mein_prozess')
    expect(uniqueId('a', ['a', 'a_2'])).toBe('a_3')
  })

  it('ändert nie das Eingangspaket', () => {
    const p = demoPack()
    const before = JSON.stringify(p)
    removeNode(p, 'webserver', 0)
    moveNode(p, 'webserver', 0, 1)
    appendNewRule(p, 'webshop', 'Neu')
    expect(JSON.stringify(p)).toBe(before)
  })

  it('legt Unterregeln mit durchgereichten Parametern an', () => {
    const { pack, ruleId } = appendNewRule(demoPack(), 'webserver', 'Dienste')
    const rule = pack.rules.find((r) => r.id === ruleId)!
    expect(rule.params.arguments).toEqual(['HOST'])
    const call = pack.rules.find((r) => r.id === 'webserver')!.nodes.at(-1)!
    expect(call.action).toEqual({ type: 'call_a_rule', rule_id: ruleId, params: { arguments: ['$HOST$'] } })
  })

  it('verweigert das Löschen benutzter Regeln', () => {
    expect(() => removeRule(demoPack(), 'dbnode')).toThrow()
  })

  it('berechnet die Änderungsliste fürs Speichern', () => {
    const a = demoPack()
    const { pack: b } = addAggregation(moveNode(a, 'webserver', 0, 1), 'Neu')
    const d = diffPacks(a, b)
    expect(d.rules.update.map((r) => r.id)).toEqual(['webserver'])
    expect(d.rules.create.map((r) => r.id)).toEqual(['neu'])
    expect(d.aggregations.create.map((x) => x.id)).toEqual(['neu'])
    expect(diffSize(d)).toBe(3)
    expect(diffSize(diffPacks(a, a))).toBe(0)
  })

  it('sortiert aufgerufene Regeln vor ihre Aufrufer', () => {
    const p = demoPack()
    const order = calleesFirst([...p.rules].reverse()).map((r) => r.id)
    const pos = (id: string) => order.indexOf(id)
    expect(pos('webserver')).toBeLessThan(pos('webfarm'))
    expect(pos('dbnode')).toBeLessThan(pos('database'))
    expect(pos('webfarm')).toBeLessThan(pos('webshop'))
    expect(order).toHaveLength(p.rules.length)
  })

  it('prüft Aufrufe auf fehlende Regeln und Argumentzahl', () => {
    const p = demoPack()
    const call = p.rules.find((r) => r.id === 'database')!.nodes[0]!.action
    if (call.type === 'call_a_rule') call.params.arguments = []
    p.aggregations[0]!.node.action = { type: 'call_a_rule', rule_id: 'weg', params: { arguments: [] } }
    const msgs = validatePack(p).map((x) => `${x.severity}:${x.message}`)
    expect(msgs).toContain('error:Aufgerufene Regel „weg“ fehlt')
    expect(msgs.some((m) => m.startsWith('warning:„dbnode“ erwartet 1'))).toBe(true)
  })
})
