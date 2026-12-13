import { afterEach, describe, expect, it, vi } from 'vitest'

import { demoPack } from './demo'
import { CheckmkBackend, detectCheckmkRoot, folderFromFilename } from './checkmk'
import { diffPacks } from '@/bi/mutations'

type Call = { method: string; url: string; body?: unknown }

function mockFetch(routes: Record<string, unknown>, calls: Call[]) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      calls.push({ method, url, ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) })
      const key = `${method} ${url}`
      if (!(key in routes)) return new Response(JSON.stringify({ title: 'Not Found' }), { status: 404 })
      const data = routes[key]
      return new Response(data === null ? null : JSON.stringify(data), { status: data === null ? 204 : 200 })
    })
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('detectCheckmkRoot', () => {
  it('erkennt die Site aus dem Pfad', () => {
    expect(detectCheckmkRoot('/mysite/check_mk/bi-editor/index.html')).toBe('/mysite/check_mk/')
    expect(detectCheckmkRoot('/')).toBeNull()
  })

  it('leitet den Ordner wie Checkmk-BI ab', () => {
    expect(folderFromFilename('/wato/hosts.mk')).toBe('')
    expect(folderFromFilename('/wato/linux/web/hosts.mk')).toBe('linux/web/')
  })
})

describe('CheckmkBackend', () => {
  const api = '/s/check_mk/api/1.0'
  const p = demoPack()

  it('lädt ein Paket aus Member-Links und einzelnen Objekten', async () => {
    const calls: Call[] = []
    const link = (type: string, id: string) => ({ href: `http://x${api}/objects/${type}/${id}`, title: id })
    mockFetch(
      {
        [`GET ${api}/domain-types/bi_pack/collections/all`]: { value: [link('bi_pack', 'webshop')] },
        [`GET ${api}/objects/bi_pack/webshop`]: {
          id: 'webshop',
          title: 'Webshop',
          extensions: { title: 'Webshop', contact_groups: ['all'], public: true },
          members: {
            rules: { value: p.rules.map((r) => link('bi_rule', r.id)) },
            aggregations: { value: p.aggregations.map((a) => link('bi_aggregation', a.id)) }
          }
        },
        ...Object.fromEntries(p.rules.map((r) => [`GET ${api}/objects/bi_rule/${r.id}`, r])),
        ...Object.fromEntries(p.aggregations.map((a) => [`GET ${api}/objects/bi_aggregation/${a.id}`, a]))
      },
      calls
    )
    const be = new CheckmkBackend(api, '/s/check_mk/')
    expect(await be.listPacks()).toEqual([{ id: 'webshop', title: 'webshop' }])
    const loaded = await be.loadPack('webshop')
    expect(loaded.rules).toHaveLength(p.rules.length)
    expect(loaded.aggregations.map((a) => a.id).sort()).toEqual(['database', 'webshop'])
    expect(loaded.contact_groups).toEqual(['all'])
  })

  it('speichert in sinnvoller Reihenfolge und meldet Fehler je Objekt', async () => {
    const calls: Call[] = []
    const after = structuredClone(p)
    after.rules = after.rules.filter((r) => r.id !== 'dbnode')
    after.rules.find((r) => r.id === 'database')!.nodes = []
    after.aggregations = after.aggregations.filter((a) => a.id !== 'database')
    after.rules.push({ ...after.rules[0]!, id: 'neu' })
    mockFetch(
      {
        [`DELETE ${api}/objects/bi_aggregation/database`]: null,
        [`POST ${api}/objects/bi_rule/neu`]: {},
        [`PUT ${api}/objects/bi_rule/database`]: {},
        [`DELETE ${api}/objects/bi_rule/dbnode`]: null
      },
      calls
    )
    const be = new CheckmkBackend(api, null)
    const report = await be.savePack(p, after, diffPacks(p, after))
    expect(report.errors).toEqual([])
    expect(calls.map((c) => `${c.method} ${c.url.replace(api, '')}`)).toEqual([
      'DELETE /objects/bi_aggregation/database',
      'POST /objects/bi_rule/neu',
      'PUT /objects/bi_rule/database',
      'DELETE /objects/bi_rule/dbnode'
    ])
  })

  it('übersetzt Host- und Servicezustände', async () => {
    const calls: Call[] = []
    mockFetch(
      {
        [`GET ${api}/domain-types/host/collections/all?columns=name&columns=alias&columns=state&columns=has_been_checked&columns=tags&columns=labels&columns=filename`]: {
          value: [{ extensions: { name: 'h1', alias: 'H1', state: 1, has_been_checked: 1, tags: { tcp: 'tcp' }, labels: {}, filename: '/wato/linux/web/hosts.mk' } }]
        },
        [`GET ${api}/domain-types/service/collections/all?columns=host_name&columns=description&columns=state&columns=plugin_output&columns=has_been_checked&columns=labels`]:
          { value: [{ extensions: { host_name: 'h1', description: 'CPU', state: 2, has_been_checked: 0 } }] }
      },
      calls
    )
    const s = await new CheckmkBackend(api, null).loadStatus()
    expect(s.hosts).toEqual([{ name: 'h1', alias: 'H1', state: 1, tags: { tcp: 'tcp' }, labels: {}, folder: 'linux/web/' }])
    expect(s.services[0]!.state).toBe(-1)
  })
})
