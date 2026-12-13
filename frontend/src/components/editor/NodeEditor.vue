<script setup lang="ts">
// Bearbeitet den ausgewählten Kasten. Jede abgeschlossene Eingabe (change)
// wird als ein Undo-Schritt übernommen.
import { computed, ref, watch } from 'vue'

import CmkButton from '@/components/cmk/CmkButton.vue'

import {
  appendChild,
  appendNewRule,
  getNodeAt,
  moveNode,
  nodeFactories,
  removeNode,
  replaceNode,
  updateRule
} from '@/bi/mutations'
import { ruleUsages } from '@/bi/tree'
import type { Action, AggregationFunction, BiNode, Search } from '@/bi/types'
import { useEditorStore } from '@/stores/editor'

const store = useEditorStore()

const sel = computed(() => store.selected)
const node = computed<BiNode | null>(() => (store.pack && sel.value ? getNodeAt(store.pack, sel.value.ref) : null))
const rule = computed(() =>
  sel.value?.kind === 'rule' ? (store.pack?.rules.find((r) => r.id === sel.value!.ruleId) ?? null) : null
)
const usages = computed(() => (rule.value && store.pack ? ruleUsages(store.pack, rule.value.id).length : 0))
const ruleIds = computed(() => store.pack?.rules.map((r) => r.id) ?? [])
const callTarget = computed(() =>
  node.value?.action.type === 'call_a_rule'
    ? store.pack?.rules.find((r) => r.id === (node.value!.action as { rule_id: string }).rule_id)
    : undefined
)

const csv = (s: string) =>
  s
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean)

// ── Knoten (Aktion + Suche) ─────────────────────────────────────────────────

function setNode(mut: (n: BiNode) => void) {
  if (!store.pack || !sel.value || !node.value) return
  const n = JSON.parse(JSON.stringify(node.value)) as BiNode
  mut(n)
  store.commit(replaceNode(store.pack, sel.value.ref, n))
}

function setActionType(type: Action['type']) {
  setNode((n) => {
    const host = 'host_regex' in n.action ? n.action.host_regex : '$HOSTNAME$'
    if (type === 'state_of_host') n.action = { type, host_regex: host }
    if (type === 'state_of_service') n.action = { type, host_regex: host, service_regex: 'CPU load' }
    if (type === 'state_of_remaining_services') n.action = { type, host_regex: host }
    if (type === 'call_a_rule') n.action = { type, rule_id: ruleIds.value[0] ?? '', params: { arguments: [] } }
  })
}

function setActionField(field: string, value: string) {
  setNode((n) => {
    if (field === 'args' && n.action.type === 'call_a_rule') n.action.params.arguments = csv(value)
    else (n.action as unknown as Record<string, string>)[field] = value
  })
}

type SearchMode = 'empty' | 'host_name' | 'all_hosts' | 'other'
const searchMode = computed<SearchMode>(() => {
  const s = node.value?.search
  if (!s || s.type === 'empty') return 'empty'
  if (s.type === 'host_search') {
    const c = s.conditions
    const plain = !c.host_folder && !Object.keys(c.host_tags ?? {}).length && !(c.host_label_groups ?? []).length
    if (plain && c.host_choice.type === 'host_name_regex') return 'host_name'
    if (plain && c.host_choice.type === 'all_hosts') return 'all_hosts'
  }
  return 'other'
})
const searchPattern = computed(() => {
  const s = node.value?.search
  return s?.type === 'host_search' && s.conditions.host_choice.type === 'host_name_regex'
    ? String(s.conditions.host_choice.pattern ?? '')
    : ''
})

function setSearch(mode: SearchMode, pattern = searchPattern.value || '.*') {
  if (mode === 'other') return
  setNode((n) => {
    let s: Search = { type: 'empty' }
    if (mode !== 'empty') {
      s = {
        type: 'host_search',
        conditions: {
          host_folder: '',
          host_choice: mode === 'host_name' ? { type: 'host_name_regex', pattern } : { type: 'all_hosts' },
          host_tags: {},
          host_label_groups: []
        },
        refer_to: { type: 'host' }
      }
    }
    n.search = s
  })
}

// ── Regel ───────────────────────────────────────────────────────────────────

function patchRule(mut: Parameters<typeof updateRule>[2]) {
  if (store.pack && rule.value) store.commit(updateRule(store.pack, rule.value.id, mut))
}

const fnType = computed(() => rule.value?.aggregation_function.type ?? 'worst')

function setFnType(type: AggregationFunction['type']) {
  patchRule((r) => {
    r.aggregation_function =
      type === 'count_ok'
        ? { type, levels_ok: { type: 'count', value: 1 }, levels_warn: { type: 'count', value: 1 } }
        : { type, count: 1, restrict_state: 2 }
  })
}

function setFnField(path: string, value: string) {
  patchRule((r) => {
    const f = r.aggregation_function as unknown as Record<string, unknown>
    const [a, b] = path.split('.') as [string, string | undefined]
    if (b) {
      const lvl = f[a] as Record<string, unknown>
      lvl[b] = b === 'value' ? Number(value) : value
    } else {
      f[a] = Number(value)
    }
  })
}

// ── Struktur ────────────────────────────────────────────────────────────────

const existingRule = ref('')
watch(ruleIds, (ids) => {
  if (!ids.includes(existingRule.value)) existingRule.value = ids[0] ?? ''
}, { immediate: true })

function addChild(kind: 'host' | 'service' | 'newRule' | 'call') {
  if (!store.pack || !rule.value || !sel.value) return
  const params = rule.value.params.arguments
  const hostDefault = params[0] ? `$${params[0]}$` : 'myhost'
  const id = rule.value.id
  let next = null
  if (kind === 'host') next = appendChild(store.pack, id, nodeFactories.host(hostDefault))
  if (kind === 'service') next = appendChild(store.pack, id, nodeFactories.service(hostDefault))
  if (kind === 'call' && existingRule.value) {
    const target = store.pack.rules.find((r) => r.id === existingRule.value)
    const args = (target?.params.arguments ?? []).map((p) => (params.includes(p) ? `$${p}$` : ''))
    next = appendChild(store.pack, id, nodeFactories.call(existingRule.value, args))
  }
  if (kind === 'newRule') {
    const title = prompt('Titel der neuen Regel:', 'Neue Regel')
    if (!title) return
    next = appendNewRule(store.pack, id, title).pack
  }
  if (next) store.commitNewChild(sel.value.key, id, next)
}

function move(delta: number) {
  const r = sel.value?.ref
  if (!store.pack || r?.owner !== 'rule') return
  store.commit(moveNode(store.pack, r.ruleId, r.index, delta))
  const parentKey = sel.value!.key.slice(0, sel.value!.key.lastIndexOf('/'))
  store.select(`${parentKey}/${r.index + delta}`)
}

function remove() {
  const r = sel.value?.ref
  if (!store.pack || r?.owner !== 'rule') return
  store.commit(removeNode(store.pack, r.ruleId, r.index))
  store.select(null)
}

// ── JSON ────────────────────────────────────────────────────────────────────

const showJson = ref(false)
const jsonText = ref('')
const jsonError = ref('')
watch([node, showJson], () => {
  jsonText.value = node.value ? JSON.stringify(node.value, null, 2) : ''
  jsonError.value = ''
})
function applyJson() {
  try {
    const parsed = JSON.parse(jsonText.value) as BiNode
    if (!parsed?.search?.type || !parsed?.action?.type) throw new Error('„search.type“ und „action.type“ werden benötigt')
    setNode((n) => Object.assign(n, parsed))
  } catch (e) {
    jsonError.value = e instanceof Error ? e.message : String(e)
  }
}

const val = (e: Event) => (e.target as HTMLInputElement).value
</script>

<template>
  <section v-if="sel && node" class="bi-card">
    <h3 class="bi-card__title">Bearbeiten</h3>
    <p v-if="sel.instance" class="bi-instance">
      Dieser Kasten ist ein Treffer von <strong>{{ sel.instance.of }}</strong>. Bearbeitet wird die
      Vorlage – Änderungen gelten für alle Treffer.
    </p>
    <div class="bi-form">
      <!-- Was dieser Kasten ist -->
      <label>Knotentyp</label>
      <select class="bi-input" :value="node.action.type" @change="setActionType(val($event) as Action['type'])">
        <option value="call_a_rule">Regel aufrufen</option>
        <option value="state_of_host">Hoststatus</option>
        <option value="state_of_service">Servicestatus</option>
        <option value="state_of_remaining_services">Übrige Services</option>
      </select>

      <template v-if="node.action.type === 'call_a_rule'">
        <label>Regel</label>
        <select class="bi-input" :value="node.action.rule_id" @change="setActionField('rule_id', val($event))">
          <option v-for="id in ruleIds" :key="id" :value="id">{{ id }}</option>
          <option v-if="!ruleIds.includes(node.action.rule_id)" :value="node.action.rule_id">
            {{ node.action.rule_id }} (fehlt)
          </option>
        </select>
        <label>Argumente</label>
        <input
          class="bi-input"
          :value="node.action.params.arguments.join(', ')"
          :placeholder="callTarget?.params.arguments.join(', ') || 'keine'"
          @change="setActionField('args', val($event))"
        />
      </template>
      <template v-else>
        <label>Host-Regex</label>
        <input class="bi-input" :value="node.action.host_regex" @change="setActionField('host_regex', val($event))" />
        <template v-if="node.action.type === 'state_of_service'">
          <label>Service-Regex</label>
          <input
            class="bi-input"
            :value="node.action.service_regex"
            @change="setActionField('service_regex', val($event))"
          />
        </template>
      </template>

      <label>Suche</label>
      <select class="bi-input" :value="searchMode" @change="setSearch(val($event) as SearchMode)">
        <option value="empty">keine (einmal auswerten)</option>
        <option value="host_name">für jeden Host mit Name ~ Regex</option>
        <option value="all_hosts">für jeden Host</option>
        <option v-if="searchMode === 'other'" value="other">erweitert (nur als JSON)</option>
      </select>
      <template v-if="searchMode === 'host_name'">
        <label>Host-Name ~</label>
        <input class="bi-input" :value="searchPattern" @change="setSearch('host_name', val($event))" />
        <p class="bi-hint">In der Aktion stehen <code>$HOSTNAME$</code>, <code>$HOSTALIAS$</code> und Regex-Gruppen <code>$1$</code>… zur Verfügung.</p>
      </template>
    </div>

    <!-- Die Regel hinter dem Kasten -->
    <template v-if="rule">
      <h4 class="bi-card__sub">
        Regel <code>{{ rule.id }}</code>
        <span v-if="usages > 1" class="bi-warn">· {{ usages }}× verwendet – Änderungen wirken überall</span>
      </h4>
      <div class="bi-form">
        <label>Titel</label>
        <input
          class="bi-input"
          :value="rule.properties.title"
          @change="patchRule((r) => (r.properties.title = val($event)))"
        />
        <label>Parameter</label>
        <input
          class="bi-input"
          :value="rule.params.arguments.join(', ')"
          placeholder="z. B. HOST"
          @change="patchRule((r) => (r.params.arguments = csv(val($event))))"
        />
        <label>Funktion</label>
        <select class="bi-input" :value="fnType" @change="setFnType(val($event) as AggregationFunction['type'])">
          <option value="worst">worst – schlechtester Zustand</option>
          <option value="best">best – bester Zustand</option>
          <option value="count_ok">count_ok – Anzahl OK</option>
        </select>
        <template v-if="rule.aggregation_function.type !== 'count_ok'">
          <label>n-ter Zustand</label>
          <input
            class="bi-input"
            type="number"
            min="1"
            :value="rule.aggregation_function.count"
            @change="setFnField('count', val($event))"
          />
          <label>höchstens</label>
          <select
            class="bi-input"
            :value="rule.aggregation_function.restrict_state"
            @change="setFnField('restrict_state', val($event))"
          >
            <option :value="2">CRIT (keine Begrenzung)</option>
            <option :value="1">WARN</option>
            <option :value="0">OK</option>
          </select>
        </template>
        <template v-else>
          <label>OK ab</label>
          <span class="bi-row">
            <input
              class="bi-input"
              type="number"
              min="0"
              :value="rule.aggregation_function.levels_ok.value"
              @change="setFnField('levels_ok.value', val($event))"
            />
            <select
              class="bi-input"
              :value="rule.aggregation_function.levels_ok.type"
              @change="setFnField('levels_ok.type', val($event))"
            >
              <option value="count">Stück</option>
              <option value="percentage">%</option>
            </select>
          </span>
          <label>WARN ab</label>
          <span class="bi-row">
            <input
              class="bi-input"
              type="number"
              min="0"
              :value="rule.aggregation_function.levels_warn.value"
              @change="setFnField('levels_warn.value', val($event))"
            />
            <select
              class="bi-input"
              :value="rule.aggregation_function.levels_warn.type"
              @change="setFnField('levels_warn.type', val($event))"
            >
              <option value="count">Stück</option>
              <option value="percentage">%</option>
            </select>
          </span>
        </template>
        <label>Kommentar</label>
        <textarea
          class="bi-input"
          rows="2"
          :value="rule.properties.comment"
          @change="patchRule((r) => (r.properties.comment = val($event)))"
        />
      </div>
      <div class="bi-buttons">
        <CmkButton @click="addChild('host')">+ Host</CmkButton>
        <CmkButton @click="addChild('service')">+ Service</CmkButton>
        <CmkButton @click="addChild('newRule')">+ Unterregel</CmkButton>
      </div>
      <div class="bi-buttons">
        <select v-model="existingRule" class="bi-input bi-grow">
          <option v-for="id in ruleIds" :key="id" :value="id">{{ id }}</option>
        </select>
        <CmkButton :disabled="!existingRule" @click="addChild('call')">+ Regel aufrufen</CmkButton>
      </div>
    </template>

    <div v-if="sel.ref.owner === 'rule'" class="bi-buttons">
      <CmkButton title="Nach links" @click="move(-1)">←</CmkButton>
      <CmkButton title="Nach rechts" @click="move(1)">→</CmkButton>
      <span class="bi-grow" />
      <CmkButton variant="danger" @click="remove">{{ sel.instance ? 'Entfernen (alle Treffer)' : 'Entfernen' }}</CmkButton>
    </div>

    <details class="bi-json" :open="showJson" @toggle="showJson = ($event.target as HTMLDetailsElement).open">
      <summary>JSON dieses Knotens</summary>
      <textarea v-model="jsonText" class="bi-input bi-mono" rows="10" spellcheck="false" />
      <p v-if="jsonError" class="bi-error">{{ jsonError }}</p>
      <div class="bi-buttons"><CmkButton @click="applyJson">Übernehmen</CmkButton></div>
    </details>
  </section>
</template>

<style scoped>
.bi-form {
  display: grid;
  grid-template-columns: 96px minmax(0, 1fr);
  gap: 6px 8px;
  align-items: center;
  padding: 10px 12px;
  font-size: 12px;
}

.bi-form > .bi-input,
.bi-row > .bi-input:first-child {
  width: 100%;
}

.bi-row > .bi-input:last-child {
  flex: 0 0 72px;
}

.bi-form label {
  color: var(--text-muted);
}

.bi-hint {
  grid-column: 1 / -1;
  color: var(--text-muted);
  font-size: 11px;
}

.bi-row {
  display: flex;
  gap: 6px;
}

.bi-buttons {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 0 12px 10px;
}

.bi-grow {
  flex: 1;
}

.bi-json {
  padding: 0 12px 12px;
  font-size: 12px;
}

.bi-json summary {
  cursor: pointer;
  color: var(--text-muted);
  margin-bottom: 6px;
}

.bi-mono {
  width: 100%;
  font-family: ui-monospace, monospace;
  font-size: 11px;
  margin-bottom: 6px;
}

.bi-instance {
  margin: 10px 12px 0;
  padding: 6px 8px;
  border-left: 3px solid var(--color-corporate-green-50, #15d1a0);
  border-radius: 3px;
  font-size: 12px;
  background: var(--bg-hover);
}

.bi-warn {
  color: var(--color-state-warning);
  font-weight: 400;
}
</style>
