<script setup lang="ts">
import { computed, ref } from 'vue'

import { DemoBackend } from '@/api/demo'
import { clone } from '@/bi/mutations'
import type { BiPack } from '@/bi/types'
import { useEditorStore } from '@/stores/editor'

const emit = defineEmits<{ fit: []; fullscreen: [] }>()
const store = useEditorStore()
const fileInput = ref<HTMLInputElement | null>(null)

const ruleLink = computed(() =>
  store.pack && store.selected?.ruleId ? store.backend.links.editRule(store.pack.id, store.selected.ruleId) : null
)

function exportJson() {
  if (!store.pack) return
  const blob = new Blob([JSON.stringify(store.pack, null, 2)], { type: 'application/json' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `bi-pack-${store.pack.id}.json`
  a.click()
  URL.revokeObjectURL(a.href)
}

async function importJson(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0]
  if (!file || !store.pack) return
  try {
    const data = JSON.parse(await file.text()) as Partial<BiPack>
    if (!Array.isArray(data.rules) || !Array.isArray(data.aggregations)) {
      throw new Error('Datei enthält kein BI-Paket (rules/aggregations fehlen)')
    }
    const next = clone(store.pack)
    // Inhalte übernehmen, Paket-ID bleibt die des geöffneten Pakets.
    next.rules = data.rules.map((r) => ({ ...r, pack_id: next.id }))
    next.aggregations = data.aggregations.map((a) => ({ ...a, pack_id: next.id }))
    if (data.title) next.title = data.title
    store.commit(next)
    store.toast('info', `Importiert: ${next.rules.length} Regeln, ${next.aggregations.length} Aggregationen – noch nicht gespeichert.`)
  } catch (err) {
    store.toast('error', err instanceof Error ? err.message : String(err))
  } finally {
    if (fileInput.value) fileInput.value.value = ''
  }
}

function resetDemo() {
  if (store.backend instanceof DemoBackend && confirm('Demo-Daten auf den Ausgangsstand zurücksetzen?')) {
    store.backend.reset()
    void store.init()
  }
}
</script>

<template>
  <section class="bi-card">
    <h3 class="bi-card__title">Aktionen</h3>
    <ul class="bi-actions">
      <li><button type="button" @click="store.refreshStatus()"><span>⟳</span>Status aktualisieren</button></li>
      <li><button type="button" @click="emit('fit')"><span>⤢</span>Einpassen</button></li>
      <li><button type="button" @click="emit('fullscreen')"><span>⛶</span>Vollbild</button></li>
      <li>
        <button type="button" @click="store.editMode = !store.editMode">
          <span>✎</span>{{ store.editMode ? 'Bearbeitungsmodus beenden' : 'Bearbeitungsmodus' }}
        </button>
      </li>
      <li><button type="button" :disabled="!store.pack" @click="exportJson"><span>⇩</span>Als JSON exportieren</button></li>
      <li v-if="store.editMode">
        <button type="button" :disabled="!store.pack" @click="fileInput?.click()"><span>⇧</span>JSON importieren</button>
        <input ref="fileInput" type="file" accept="application/json,.json" hidden @change="importJson" />
      </li>
      <li v-if="ruleLink">
        <a :href="ruleLink" target="_top"><span>↗</span>Regel in Checkmk öffnen</a>
      </li>
      <li v-if="store.backend.links.biPacks()">
        <a :href="store.backend.links.biPacks()!" target="_top"><span>↗</span>BI-Pakete in Checkmk</a>
      </li>
      <li v-if="store.backend.links.activateChanges()">
        <a :href="store.backend.links.activateChanges()!" target="_top"><span>✓</span>Änderungen aktivieren</a>
      </li>
      <li v-if="store.backend.kind === 'demo'">
        <button type="button" @click="resetDemo"><span>↺</span>Demo zurücksetzen</button>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.bi-actions {
  list-style: none;
  padding: 6px 6px 8px;
}

.bi-actions button,
.bi-actions a {
  display: flex;
  width: 100%;
  gap: 8px;
  align-items: center;
  padding: 4px 6px;
  border-radius: 4px;
  color: var(--text);
  font-size: 12px;
  text-align: left;
  text-decoration: none;
  background: none;
  cursor: pointer;
}

.bi-actions button:hover:not(:disabled),
.bi-actions a:hover {
  background: var(--bg-hover);
}

.bi-actions button:disabled {
  opacity: 0.5;
  cursor: default;
}

.bi-actions span {
  width: 16px;
  color: var(--text-muted);
  text-align: center;
}
</style>
