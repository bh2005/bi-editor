<script setup lang="ts">
import { computed } from 'vue'

import { ruleUsages } from '@/bi/tree'
import { useEditorStore } from '@/stores/editor'

import { STATE_LABEL, stateFill, stateText } from './stateStyle'

const store = useEditorStore()

const node = computed(() => store.selected ?? store.tree)
const result = computed(() => (node.value ? store.evaluation?.get(node.value.key) : undefined))
const rule = computed(() =>
  node.value?.ruleId ? (store.pack?.rules.find((r) => r.id === node.value!.ruleId) ?? null) : null
)
const usages = computed(() => (rule.value && store.pack ? ruleUsages(store.pack, rule.value.id).length : 0))
// Checkmk-Zustand gibt es für Aggregationswurzeln: die Wurzel oder – bei Suche an der Wurzel – deren Treffer.
const isRoot = computed(
  () =>
    node.value &&
    store.tree &&
    (node.value.key === store.tree.key || (store.tree.kind === 'group' && store.tree.children.some((c) => c.key === node.value!.key)))
)
const cmk = computed(() => (isRoot.value && node.value ? store.cmkStatus[node.value.title] : undefined))
const args = computed(() =>
  node.value ? Object.entries(node.value.args).map(([k, v]) => `${k} = ${v}`).join(', ') : ''
)
const KIND: Record<string, string> = {
  rule: 'Regel',
  host: 'Hoststatus',
  service: 'Servicestatus',
  remaining: 'Übrige Services',
  missing: 'Fehlende Regel',
  cycle: 'Zyklischer Aufruf',
  group: 'Aggregation je Suchtreffer'
}
</script>

<template>
  <section class="bi-card">
    <h3 class="bi-card__title">Information</h3>
    <dl v-if="node" class="bi-info">
      <dt>Bezeichnung</dt>
      <dd :title="node.title">{{ node.title }}</dd>
      <dt>Typ</dt>
      <dd>{{ KIND[node.kind] ?? node.kind }}</dd>
      <dt>Status</dt>
      <dd>
        <span
          class="bi-pill"
          :style="{ background: stateFill(result?.state), color: stateText(result?.state) }"
        >
          {{ result?.state === null || result?.state === undefined ? 'nicht ausgewertet' : STATE_LABEL[result.state] }}
        </span>
      </dd>
      <template v-if="result?.output">
        <dt>Ausgabe</dt>
        <dd>{{ result.output }}</dd>
      </template>
      <template v-if="cmk">
        <dt>Checkmk</dt>
        <dd>
          <span class="bi-pill" :style="{ background: stateFill(cmk.state), color: stateText(cmk.state) }">
            {{ STATE_LABEL[cmk.state] }}
          </span>
          <span v-if="result && result.state !== cmk.state" class="bi-muted"> weicht ab (ungespeichert?)</span>
        </dd>
      </template>
      <template v-if="node.instance">
        <dt>Treffer von</dt>
        <dd>{{ node.instance.of }}</dd>
      </template>
      <template v-if="node.searchLabel">
        <dt>Suche</dt>
        <dd>{{ node.searchLabel }}</dd>
      </template>
      <template v-if="rule">
        <dt>Funktion</dt>
        <dd>{{ node.subtitle }}</dd>
        <dt>Regel-ID</dt>
        <dd>
          <code>{{ rule.id }}</code>
          <span v-if="usages > 1" class="bi-muted"> · {{ usages }}× verwendet</span>
        </dd>
      </template>
      <template v-if="args">
        <dt>Argumente</dt>
        <dd>{{ args }}</dd>
      </template>
      <template v-if="store.statusAt">
        <dt>Stand</dt>
        <dd>{{ store.statusAt.toLocaleTimeString() }}</dd>
      </template>
    </dl>
    <p v-else class="bi-muted bi-pad">Keine Aggregation ausgewählt.</p>
    <p v-if="store.statusError" class="bi-error bi-pad">Status: {{ store.statusError }}</p>
  </section>
</template>

<style scoped>
.bi-info {
  display: grid;
  grid-template-columns: 92px 1fr;
  gap: 5px 10px;
  padding: 10px 12px 12px;
  font-size: 12px;
}

.bi-info dt {
  color: var(--text-muted);
}

.bi-info dd {
  min-width: 0;
  overflow-wrap: anywhere;
}
</style>
