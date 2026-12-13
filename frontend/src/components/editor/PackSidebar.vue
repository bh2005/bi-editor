<script setup lang="ts">
import { computed, ref } from 'vue'

import CmkButton from '@/components/cmk/CmkButton.vue'

import { addAggregation, removeAggregation, removeRule, updateAggregation } from '@/bi/mutations'
import { buildAggregationTree } from '@/bi/tree'
import { useEditorStore } from '@/stores/editor'

const store = useEditorStore()
const filter = ref('')

const groups = computed(() => {
  const out = new Map<string, { id: string; title: string; disabled: boolean }[]>()
  for (const a of store.pack?.aggregations ?? []) {
    const title = (store.pack && buildAggregationTree(store.pack, a.id)?.title) || a.id
    const hay = `${title} ${a.id} ${a.comment}`.toLowerCase()
    if (filter.value && !hay.includes(filter.value.toLowerCase())) continue
    const g = a.groups.names[0] ?? 'Ohne Gruppe'
    if (!out.has(g)) out.set(g, [])
    out.get(g)!.push({ id: a.id, title, disabled: Boolean(a.computation_options?.disabled) })
  }
  return [...out.entries()].sort(([a], [b]) => a.localeCompare(b))
})

function newAggregation() {
  if (!store.pack) return
  const title = prompt('Titel der neuen Aggregation:', 'Neuer Prozess')
  if (!title) return
  const group = prompt('Gruppe:', store.aggregation?.groups.names[0] ?? 'Main') || 'Main'
  const { pack, aggregationId } = addAggregation(store.pack, title, group)
  store.commit(pack)
  store.selectAggregation(aggregationId)
  store.select(`agg:${aggregationId}`)
}

function editAggregation() {
  if (!store.pack || !store.aggregation) return
  const a = store.aggregation
  const group = prompt('Gruppe(n), durch Komma getrennt:', a.groups.names.join(', '))
  if (group === null) return
  const comment = prompt('Kommentar:', a.comment) ?? a.comment
  store.commit(
    updateAggregation(store.pack, a.id, (x) => {
      x.groups.names = group
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
      x.comment = comment
    })
  )
}

function deleteAggregation() {
  if (!store.pack || !store.aggregation) return
  if (!confirm(`Aggregation „${store.aggregation.id}“ löschen? Die Regeln bleiben erhalten.`)) return
  store.commit(removeAggregation(store.pack, store.aggregation.id))
}

function deleteRule(id: string) {
  if (!store.pack) return
  try {
    store.commit(removeRule(store.pack, id))
  } catch (e) {
    store.toast('error', e instanceof Error ? e.message : String(e))
  }
}
</script>

<template>
  <aside class="bi-sidebar">
    <section class="bi-card">
      <h3 class="bi-card__title">Aggregationen</h3>
      <div class="bi-pad">
        <input v-model="filter" class="bi-input bi-full" placeholder="Filtern…" />
      </div>
      <div v-for="[group, items] in groups" :key="group" class="bi-group">
        <div class="bi-group__name">{{ group }}</div>
        <button
          v-for="it in items"
          :key="it.id"
          type="button"
          class="bi-agg"
          :class="{ 'bi-agg--active': it.id === store.aggregationId }"
          @click="store.selectAggregation(it.id)"
        >
          {{ it.title }}
          <span v-if="it.disabled" class="bi-off" title="In Checkmk deaktiviert">aus</span>
        </button>
      </div>
      <p v-if="!groups.length" class="bi-muted bi-pad">Keine Aggregationen.</p>
      <div v-if="store.editMode" class="bi-buttons">
        <CmkButton @click="newAggregation">+ Neu</CmkButton>
        <CmkButton :disabled="!store.aggregation" @click="editAggregation">Gruppe…</CmkButton>
        <CmkButton variant="danger" :disabled="!store.aggregation" @click="deleteAggregation">Löschen</CmkButton>
      </div>
    </section>

    <section v-if="store.orphanRules.length" class="bi-card">
      <h3 class="bi-card__title">Regeln ohne Aggregation</h3>
      <ul class="bi-list">
        <li v-for="r in store.orphanRules" :key="r.id">
          <span :title="r.properties.title"><code>{{ r.id }}</code></span>
          <button v-if="store.editMode" type="button" class="bi-x" title="Regel löschen" @click="deleteRule(r.id)">
            ✕
          </button>
        </li>
      </ul>
    </section>

    <section v-if="store.problems.length" class="bi-card">
      <h3 class="bi-card__title">Prüfung ({{ store.problems.length }})</h3>
      <ul class="bi-list">
        <li v-for="(p, i) in store.problems" :key="i" :class="p.severity === 'error' ? 'bi-error' : 'bi-warn'">
          {{ p.message }}
        </li>
      </ul>
    </section>
  </aside>
</template>

<style scoped>
.bi-sidebar {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 0;
  overflow: auto;
}

.bi-full {
  width: 100%;
}

.bi-group {
  padding: 0 6px 6px;
}

.bi-group__name {
  padding: 4px 6px 2px;
  color: var(--text-muted);
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.bi-agg {
  display: block;
  width: 100%;
  padding: 4px 8px;
  border-radius: 4px;
  color: var(--text);
  font-size: 12px;
  text-align: left;
  background: none;
  cursor: pointer;
}

.bi-off {
  margin-left: 4px;
  padding: 0 5px;
  border-radius: 3px;
  color: var(--text-muted);
  font-size: 10px;
  background: var(--bg-hover);
}

.bi-agg:hover {
  background: var(--bg-hover);
}

.bi-agg--active {
  background: color-mix(in srgb, var(--color-corporate-green-50, #15d1a0) 22%, transparent);
  font-weight: 700;
}

.bi-buttons {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 4px 12px 12px;
}

.bi-list {
  list-style: none;
  padding: 6px 12px 10px;
  font-size: 12px;
}

.bi-list li {
  display: flex;
  justify-content: space-between;
  gap: 6px;
  padding: 2px 0;
}

.bi-x {
  color: var(--text-muted);
  background: none;
  cursor: pointer;
}

.bi-warn {
  color: var(--color-state-warning);
}
</style>
