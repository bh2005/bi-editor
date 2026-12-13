// Zugriff auf die Checkmk-REST-API (/check_mk/api/1.0).
//
// Innerhalb von Checkmk läuft der Editor unter /<site>/check_mk/bi-editor/ und
// ruft die API mit dem GUI-Sitzungscookie auf — es gelten also die Rechte des
// angemeldeten Benutzers, und Änderungen erscheinen in Checkmk unter seinem
// Namen als „ausstehende Änderungen“. In der Entwicklung reicht der
// Vite-Dev-Server /cmk-api an eine echte Site weiter (siehe vite.config.ts).

import type { HostStatus, ServiceStatus, StatusSnapshot } from '@/bi/evaluate'
import type { PackDiff } from '@/bi/mutations'
import type { BiAggregation, BiPack, BiRule, PackSummary } from '@/bi/types'

import { type AggregationStatus, ApiError, type BiBackend, type SaveReport } from './backend'

interface Link {
  href?: string
  title?: string
  id?: string
}

const lastSegment = (href: string | undefined) =>
  href ? decodeURIComponent(href.replace(/\/+$/, '').split('/').pop() ?? '') : ''

/** Ermittelt die API-Basis aus der aktuellen URL, wenn der Editor in einer Site läuft. */
export function detectCheckmkRoot(pathname: string = window.location.pathname): string | null {
  const m = pathname.match(/^(.*?\/check_mk\/)/)
  return m?.[1] ?? null
}

export class CheckmkBackend implements BiBackend {
  readonly kind = 'checkmk' as const
  readonly label: string

  constructor(
    private readonly apiBase: string,
    private readonly guiRoot: string | null
  ) {
    const site = guiRoot?.split('/').filter(Boolean)[0]
    this.label = site ? `Checkmk · ${site}` : 'Checkmk'
  }

  private async request<T>(method: string, path: string, body?: unknown, retry = true): Promise<T> {
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    const res = await fetch(`${this.apiBase}${path}`, {
      method,
      headers,
      credentials: 'same-origin',
      ...(body !== undefined ? { body: JSON.stringify(body) } : {})
    })
    // Manche Objekte verlangen If-Match: ETag holen und einmal wiederholen.
    if (res.status === 428 && retry && method !== 'GET') {
      const probe = await fetch(`${this.apiBase}${path}`, { headers, credentials: 'same-origin' })
      const etag = probe.headers.get('ETag')
      if (etag) {
        const again = await fetch(`${this.apiBase}${path}`, {
          method,
          headers: { ...headers, 'If-Match': etag },
          credentials: 'same-origin',
          ...(body !== undefined ? { body: JSON.stringify(body) } : {})
        })
        return this.parse<T>(again)
      }
    }
    return this.parse<T>(res)
  }

  private async parse<T>(res: Response): Promise<T> {
    if (res.status === 204) return undefined as T
    const text = await res.text()
    const data: unknown = text ? JSON.parse(text) : undefined
    if (!res.ok) {
      const p = (data ?? {}) as { title?: string; detail?: string; fields?: unknown }
      const fields = p.fields ? ` ${JSON.stringify(p.fields)}` : ''
      const msg =
        res.status === 401
          ? 'Nicht angemeldet – bitte in Checkmk anmelden.'
          : `${p.title ?? res.statusText}${p.detail ? `: ${p.detail}` : ''}${fields}`
      throw new ApiError(msg, res.status)
    }
    return data as T
  }

  async listPacks(): Promise<PackSummary[]> {
    const data = await this.request<{ value?: Link[] }>('GET', '/domain-types/bi_pack/collections/all')
    return (data.value ?? [])
      .map((l) => ({ id: l.id ?? lastSegment(l.href), title: l.title ?? l.id ?? lastSegment(l.href) }))
      .filter((p) => p.id)
      .sort((a, b) => a.title.localeCompare(b.title))
  }

  async loadPack(id: string): Promise<BiPack> {
    const raw = await this.request<Record<string, unknown>>('GET', `/objects/bi_pack/${encodeURIComponent(id)}`)
    const ext = (raw.extensions ?? raw) as { title?: string; contact_groups?: string[]; public?: boolean }
    const members = (raw.members ?? {}) as Record<string, { value?: Link[] }>
    const ids = (key: 'rules' | 'aggregations') => {
      const direct = raw[key]
      if (Array.isArray(direct)) return direct as (Link | BiRule | BiAggregation)[]
      return members[key]?.value ?? []
    }
    const resolve = async <T extends { id: string }>(items: (Link | T)[], type: string): Promise<T[]> => {
      const out: T[] = []
      // Volle Objekte übernehmen, Links einzeln nachladen (max. 8 parallel).
      const pending = items.filter((x) => !('pack_id' in x)) as Link[]
      items.forEach((x) => 'pack_id' in x && out.push(x as T))
      for (let i = 0; i < pending.length; i += 8) {
        const batch = pending.slice(i, i + 8)
        out.push(
          ...(await Promise.all(
            batch.map((l) =>
              this.request<T>('GET', `/objects/${type}/${encodeURIComponent(l.id ?? lastSegment(l.href))}`)
            )
          ))
        )
      }
      return out
    }
    const [rules, aggregations] = await Promise.all([
      resolve<BiRule>(ids('rules') as (Link | BiRule)[], 'bi_rule'),
      resolve<BiAggregation>(ids('aggregations') as (Link | BiAggregation)[], 'bi_aggregation')
    ])
    return {
      id,
      title: ext.title ?? (raw.title as string | undefined) ?? id,
      contact_groups: ext.contact_groups ?? [],
      public: ext.public ?? true,
      rules: rules.sort((a, b) => a.id.localeCompare(b.id)),
      aggregations: aggregations.sort((a, b) => a.id.localeCompare(b.id))
    }
  }

  async savePack(before: BiPack | null, after: BiPack, diff: PackDiff): Promise<SaveReport> {
    const report: SaveReport = { applied: [], errors: [] }
    const run = async (what: string, fn: () => Promise<unknown>) => {
      try {
        await fn()
        report.applied.push(what)
      } catch (e) {
        report.errors.push({ what, message: e instanceof Error ? e.message : String(e) })
      }
    }
    const packBody = { title: after.title, contact_groups: after.contact_groups, public: after.public }
    const pid = encodeURIComponent(after.id)
    if (before === null) await run(`Paket ${after.id} anlegen`, () => this.request('POST', `/objects/bi_pack/${pid}`, packBody))
    else if (diff.packChanged) await run(`Paket ${after.id}`, () => this.request('PUT', `/objects/bi_pack/${pid}`, packBody))
    if (report.errors.length) return report

    const obj = (type: string, id: string) => `/objects/${type}/${encodeURIComponent(id)}`
    // Reihenfolge: erst Aggregationen entfernen (sie referenzieren Regeln), dann Regeln anlegen und
    // ändern, dann Aggregationen anlegen/ändern, zuletzt nicht mehr benutzte Regeln löschen.
    for (const id of diff.aggregations.remove) await run(`Aggregation ${id} löschen`, () => this.request('DELETE', obj('bi_aggregation', id)))
    for (const r of diff.rules.create) await run(`Regel ${r.id} anlegen`, () => this.request('POST', obj('bi_rule', r.id), r))
    for (const r of diff.rules.update) await run(`Regel ${r.id}`, () => this.request('PUT', obj('bi_rule', r.id), r))
    for (const a of diff.aggregations.create) await run(`Aggregation ${a.id} anlegen`, () => this.request('POST', obj('bi_aggregation', a.id), a))
    for (const a of diff.aggregations.update) await run(`Aggregation ${a.id}`, () => this.request('PUT', obj('bi_aggregation', a.id), a))
    for (const id of diff.rules.remove) await run(`Regel ${id} löschen`, () => this.request('DELETE', obj('bi_rule', id)))
    return report
  }

  async deletePack(id: string): Promise<void> {
    await this.request('DELETE', `/objects/bi_pack/${encodeURIComponent(id)}`)
  }

  async loadStatus(): Promise<StatusSnapshot> {
    type Row<T> = { value?: { extensions?: T }[] }
    const [hosts, services] = await Promise.all([
      this.request<Row<{ name: string; alias?: string; state: number; has_been_checked?: number }>>(
        'GET',
        '/domain-types/host/collections/all?columns=name&columns=alias&columns=state&columns=has_been_checked'
      ),
      this.request<
        Row<{ host_name: string; description: string; state: number; plugin_output?: string; has_been_checked?: number }>
      >(
        'GET',
        '/domain-types/service/collections/all?columns=host_name&columns=description&columns=state&columns=plugin_output&columns=has_been_checked'
      )
    ])
    return {
      hosts: (hosts.value ?? []).flatMap((r): HostStatus[] =>
        r.extensions
          ? [
              {
                name: r.extensions.name,
                alias: r.extensions.alias ?? r.extensions.name,
                state: r.extensions.has_been_checked === 0 ? -1 : r.extensions.state
              }
            ]
          : []
      ),
      services: (services.value ?? []).flatMap((r): ServiceStatus[] =>
        r.extensions
          ? [
              {
                host: r.extensions.host_name,
                description: r.extensions.description,
                state: r.extensions.has_been_checked === 0 ? -1 : r.extensions.state,
                output: r.extensions.plugin_output ?? ''
              }
            ]
          : []
      )
    }
  }

  async aggregationStatus(names: string[]): Promise<Record<string, AggregationStatus>> {
    if (!names.length) return {}
    const data = await this.request<{ aggregations?: Record<string, { state: number; output?: string }> }>(
      'POST',
      '/domain-types/bi_aggregation/actions/aggregation_state/invoke',
      { filter_names: names }
    )
    const out: Record<string, AggregationStatus> = {}
    for (const [name, v] of Object.entries(data.aggregations ?? {})) {
      out[name] = { state: v.state as AggregationStatus['state'], output: v.output ?? '' }
    }
    return out
  }

  links = {
    editRule: (packId: string, ruleId: string) =>
      this.guiRoot
        ? `${this.guiRoot}wato.py?mode=bi_edit_rule&pack=${encodeURIComponent(packId)}&id=${encodeURIComponent(ruleId)}`
        : null,
    activateChanges: () => (this.guiRoot ? `${this.guiRoot}wato.py?mode=changelog` : null),
    biPacks: () => (this.guiRoot ? `${this.guiRoot}wato.py?mode=bi_packs` : null)
  }
}
