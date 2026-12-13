import { defineStore } from 'pinia'
import { computed, ref, shallowRef, watch } from 'vue'

import { createBackend } from '@/api'
import type { AggregationStatus, BiBackend } from '@/api/backend'
import { type StatusSnapshot, evaluateAggregation, makeExpander } from '@/bi/evaluate'
import { clone, diffPacks, diffSize, validatePack } from '@/bi/mutations'
import { buildAggregationTree, findTreeNode, unreachableRules } from '@/bi/tree'
import type { BiPack, PackSummary } from '@/bi/types'

const HISTORY_LIMIT = 100
const EXPAND_KEY = 'bi-editor.expandHits'

export interface Toast {
  id: number
  kind: 'success' | 'error' | 'info'
  text: string
}

export const useEditorStore = defineStore('editor', () => {
  const backend = shallowRef<BiBackend>(createBackend())

  const packs = ref<PackSummary[]>([])
  const pack = ref<BiPack | null>(null)
  /** Stand in Checkmk (zuletzt geladen/gespeichert); null = Paket ist neu. */
  const original = ref<BiPack | null>(null)
  const aggregationId = ref<string | null>(null)
  const selectedKey = ref<string | null>(null)
  const collapsed = ref<Set<string>>(new Set())
  const editMode = ref(false)
  /** „Treffer einzeln“: Suchen und Regex-Blätter je Treffer als eigenen Kasten zeigen. */
  const expandHits = ref(localStorage.getItem(EXPAND_KEY) !== 'false')
  watch(expandHits, (v) => {
    localStorage.setItem(EXPAND_KEY, String(v))
    void refreshCmkStatus()
  })
  const loading = ref(false)
  const saving = ref(false)
  const error = ref<string | null>(null)

  const past = ref<string[]>([])
  const future = ref<string[]>([])

  const status = shallowRef<StatusSnapshot | null>(null)
  const statusAt = ref<Date | null>(null)
  const statusError = ref<string | null>(null)
  const cmkStatus = ref<Record<string, AggregationStatus>>({})

  const toasts = ref<Toast[]>([])
  let toastSeq = 0
  function toast(kind: Toast['kind'], text: string) {
    const id = ++toastSeq
    toasts.value.push({ id, kind, text })
    setTimeout(() => (toasts.value = toasts.value.filter((t) => t.id !== id)), kind === 'error' ? 9000 : 4000)
  }

  // ── abgeleitete Werte ──────────────────────────────────────────────────────

  const aggregation = computed(() => pack.value?.aggregations.find((a) => a.id === aggregationId.value) ?? null)
  /** Einzeln nur, wenn auch Zustände da sind – ohne sie gibt es keine Treffer. */
  const expanding = computed(() => expandHits.value && status.value !== null)
  const tree = computed(() =>
    pack.value && aggregationId.value
      ? buildAggregationTree(
          pack.value,
          aggregationId.value,
          expanding.value && status.value ? makeExpander(status.value) : undefined
        )
      : null
  )
  const evaluation = computed(() =>
    pack.value && aggregationId.value && status.value
      ? evaluateAggregation(pack.value, aggregationId.value, status.value, { expand: expanding.value })
      : null
  )
  const selected = computed(() => findTreeNode(tree.value, selectedKey.value))
  const diff = computed(() => (pack.value ? diffPacks(original.value ?? emptyLike(pack.value), pack.value) : null))
  const dirtyCount = computed(() => (diff.value ? diffSize(diff.value) + (original.value ? 0 : 1) : 0))
  const problems = computed(() => (pack.value ? validatePack(pack.value) : []))
  const orphanRules = computed(() => (pack.value ? unreachableRules(pack.value) : []))
  const canUndo = computed(() => past.value.length > 0)
  const canRedo = computed(() => future.value.length > 0)

  function emptyLike(p: BiPack): BiPack {
    return { ...p, rules: [], aggregations: [] }
  }

  // ── Laden ──────────────────────────────────────────────────────────────────

  async function init() {
    loading.value = true
    error.value = null
    try {
      packs.value = await backend.value.listPacks()
      const fromHash = parseHash()
      const first = packs.value.find((p) => p.id === fromHash.pack) ?? packs.value[0]
      if (first) await openPack(first.id, fromHash.aggregation)
    } catch (e) {
      error.value = message(e)
    } finally {
      loading.value = false
    }
  }

  async function openPack(id: string, aggId?: string | null) {
    loading.value = true
    error.value = null
    try {
      const loaded = await backend.value.loadPack(id)
      pack.value = clone(loaded)
      original.value = loaded
      past.value = []
      future.value = []
      collapsed.value = new Set()
      selectedKey.value = null
      const agg = loaded.aggregations.find((a) => a.id === aggId) ?? loaded.aggregations[0]
      aggregationId.value = agg?.id ?? null
      writeHash()
      void refreshStatus()
    } catch (e) {
      error.value = message(e)
    } finally {
      loading.value = false
    }
  }

  function selectAggregation(id: string) {
    aggregationId.value = id
    selectedKey.value = null
    collapsed.value = new Set()
    writeHash()
    void refreshCmkStatus()
  }

  function select(key: string | null) {
    selectedKey.value = key
  }

  function toggleCollapse(key: string) {
    const next = new Set(collapsed.value)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    collapsed.value = next
  }

  // ── Bearbeiten ─────────────────────────────────────────────────────────────

  /** Übernimmt einen neuen Paketstand als einen Undo-Schritt. */
  function commit(next: BiPack) {
    if (!pack.value) return
    past.value.push(JSON.stringify(pack.value))
    if (past.value.length > HISTORY_LIMIT) past.value.shift()
    future.value = []
    pack.value = next
    if (aggregationId.value && !next.aggregations.some((a) => a.id === aggregationId.value)) {
      aggregationId.value = next.aggregations[0]?.id ?? null
    }
  }

  /** Übernimmt einen Stand, in dem an die Regel des Kastens `parentKey` ein Kind angehängt wurde,
   *  klappt den Kasten auf und wählt das neue Kind aus. */
  function commitNewChild(parentKey: string, ruleId: string, next: BiPack) {
    commit(next)
    if (collapsed.value.has(parentKey)) toggleCollapse(parentKey)
    const index = (next.rules.find((r) => r.id === ruleId)?.nodes.length ?? 1) - 1
    selectedKey.value = `${parentKey}/${index}`
  }

  function undo() {
    const prev = past.value.pop()
    if (!prev || !pack.value) return
    future.value.push(JSON.stringify(pack.value))
    pack.value = JSON.parse(prev) as BiPack
  }

  function redo() {
    const nxt = future.value.pop()
    if (!nxt || !pack.value) return
    past.value.push(JSON.stringify(pack.value))
    pack.value = JSON.parse(nxt) as BiPack
  }

  function discard() {
    if (!original.value) return
    commit(clone(original.value))
  }

  function newPack(id: string, title: string) {
    const p: BiPack = { id, title, contact_groups: [], public: true, rules: [], aggregations: [] }
    pack.value = p
    original.value = null
    past.value = []
    future.value = []
    aggregationId.value = null
    selectedKey.value = null
    editMode.value = true
    if (!packs.value.some((x) => x.id === id)) packs.value = [...packs.value, { id, title }]
    writeHash()
  }

  async function save() {
    if (!pack.value || !diff.value) return
    const errs = problems.value.filter((p) => p.severity === 'error')
    if (errs.length) {
      toast('error', `Nicht gespeichert: ${errs[0]!.message}`)
      return
    }
    saving.value = true
    try {
      const report = await backend.value.savePack(original.value, pack.value, diff.value)
      if (report.errors.length) {
        toast('error', report.errors.map((e) => `${e.what}: ${e.message}`).join(' · '))
        // Neu laden, damit der Arbeitsstand wieder zum Server passt — eigene Änderungen bleiben erhalten.
        const working = clone(pack.value)
        original.value = await backend.value.loadPack(pack.value.id).catch(() => original.value)
        pack.value = working
      } else {
        original.value = clone(pack.value)
        toast(
          'success',
          backend.value.kind === 'checkmk'
            ? `${report.applied.length} Änderung(en) gespeichert – in Checkmk noch aktivieren.`
            : 'Gespeichert.'
        )
        packs.value = await backend.value.listPacks()
        void refreshCmkStatus()
      }
    } catch (e) {
      toast('error', message(e))
    } finally {
      saving.value = false
    }
  }

  // ── Status ─────────────────────────────────────────────────────────────────

  async function refreshStatus() {
    statusError.value = null
    try {
      status.value = await backend.value.loadStatus()
      statusAt.value = new Date()
    } catch (e) {
      statusError.value = message(e)
    }
    await refreshCmkStatus()
  }

  async function refreshCmkStatus() {
    const root = tree.value
    if (!root) return
    // Ist die Wurzel eine Suche, berechnet Checkmk je Treffer eine eigene Aggregation.
    const names = root.kind === 'group' ? root.children.map((c) => c.title) : [root.title]
    try {
      cmkStatus.value = await backend.value.aggregationStatus(names)
    } catch {
      cmkStatus.value = {}
    }
  }

  // ── URL-Hash: #/<pack>/<aggregation> ───────────────────────────────────────

  function parseHash(): { pack: string | null; aggregation: string | null } {
    const [, p, a] = window.location.hash.split('/').map(decodeURIComponent)
    return { pack: p || null, aggregation: a || null }
  }

  function writeHash() {
    if (!pack.value) return
    const h = `#/${encodeURIComponent(pack.value.id)}${aggregationId.value ? '/' + encodeURIComponent(aggregationId.value) : ''}`
    if (window.location.hash !== h) history.replaceState(null, '', h)
  }

  return {
    backend,
    packs,
    pack,
    original,
    aggregationId,
    aggregation,
    selectedKey,
    selected,
    collapsed,
    editMode,
    expandHits,
    expanding,
    loading,
    saving,
    error,
    status,
    statusAt,
    statusError,
    cmkStatus,
    tree,
    evaluation,
    diff,
    dirtyCount,
    problems,
    orphanRules,
    canUndo,
    canRedo,
    toasts,
    toast,
    init,
    openPack,
    selectAggregation,
    select,
    toggleCollapse,
    commit,
    commitNewChild,
    undo,
    redo,
    discard,
    newPack,
    save,
    refreshStatus
  }
})

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}
