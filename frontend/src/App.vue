<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'

import CmkAlertBox from '@/components/cmk/CmkAlertBox.vue'
import CmkButton from '@/components/cmk/CmkButton.vue'
import CmkSwitch from '@/components/cmk/CmkSwitch.vue'
import ActionsPanel from '@/components/editor/ActionsPanel.vue'
import AppHeader from '@/components/editor/AppHeader.vue'
import BiCanvas from '@/components/editor/BiCanvas.vue'
import ContextMenu from '@/components/editor/ContextMenu.vue'
import InfoPanel from '@/components/editor/InfoPanel.vue'
import NodeEditor from '@/components/editor/NodeEditor.vue'
import PackSidebar from '@/components/editor/PackSidebar.vue'

import { removeNode } from '@/bi/mutations'
import { addAggregation } from '@/bi/mutations'
import { useEditorStore } from '@/stores/editor'

const store = useEditorStore()
const canvas = ref<InstanceType<typeof BiCanvas> | null>(null)
const stage = ref<HTMLElement | null>(null)
const ctx = ref<{ key: string; x: number; y: number } | null>(null)

function fullscreen() {
  if (document.fullscreenElement) void document.exitFullscreen()
  else void stage.value?.requestFullscreen()
}

function firstAggregation() {
  if (!store.pack) return
  const { pack, aggregationId } = addAggregation(store.pack, store.pack.title)
  store.commit(pack)
  store.selectAggregation(aggregationId)
}

function onKey(e: KeyboardEvent) {
  const typing = (e.target as HTMLElement)?.closest?.('input, textarea, select')
  const mod = e.ctrlKey || e.metaKey
  if (mod && e.key.toLowerCase() === 's') {
    e.preventDefault()
    if (store.dirtyCount) void store.save()
    return
  }
  if (typing) return
  if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
    e.preventDefault()
    store.undo()
  } else if (mod && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) {
    e.preventDefault()
    store.redo()
  } else if ((e.key === 'Delete' || e.key === 'Backspace') && store.editMode) {
    const r = store.selected?.ref
    if (store.pack && r?.owner === 'rule') {
      store.commit(removeNode(store.pack, r.ruleId, r.index))
      store.select(null)
    }
  } else if (e.key === 'f') {
    canvas.value?.fit()
  } else if (e.key === 'Escape') {
    store.select(null)
  }
}

function onBeforeUnload(e: BeforeUnloadEvent) {
  if (store.dirtyCount) e.preventDefault()
}

let timer: number | undefined
onMounted(() => {
  void store.init()
  window.addEventListener('keydown', onKey)
  window.addEventListener('beforeunload', onBeforeUnload)
  timer = window.setInterval(() => void store.refreshStatus(), 60_000)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  window.removeEventListener('beforeunload', onBeforeUnload)
  window.clearInterval(timer)
})
</script>

<template>
  <div class="bi-app">
    <AppHeader />
    <CmkAlertBox v-if="store.error" variant="error" class="bi-alert">{{ store.error }}</CmkAlertBox>
    <main class="bi-main">
      <PackSidebar />

      <section ref="stage" class="bi-card bi-stage">
        <h3 class="bi-card__title bi-stage__title">
          <span>Business Process<template v-if="store.tree">: {{ store.tree.title }}</template></span>
          <span class="bi-muted bi-stage__meta">
            <label
              class="bi-hits"
              :title="
                store.status
                  ? 'Suchen und Regex-Knoten je Treffer als eigenen Kasten zeigen'
                  : 'Erst verfügbar, wenn Zustände geladen sind'
              "
            >
              <CmkSwitch v-model="store.expandHits" :disabled="!store.status" />
              Treffer einzeln
            </label>
            <span v-if="store.aggregation?.computation_options?.disabled" class="bi-disabled">
              In Checkmk deaktiviert – Vorschau zeigt, wie sie rechnen würde
            </span>
            {{ store.aggregation?.comment }}
          </span>
        </h3>
        <div class="bi-stage__body">
          <BiCanvas v-if="store.tree" ref="canvas" @contextmenu="(key, x, y) => (ctx = { key, x, y })" />
          <div v-else-if="store.loading" class="bi-empty">Lade…</div>
          <div v-else-if="store.pack" class="bi-empty">
            <p>Dieses Paket hat noch keine Aggregation.</p>
            <CmkButton v-if="store.editMode" variant="primary" @click="firstAggregation">Aggregation anlegen</CmkButton>
            <p v-else class="bi-muted">Bearbeitungsmodus einschalten, um eine anzulegen.</p>
          </div>
          <div v-else class="bi-empty">Kein BI-Paket gefunden.</div>
        </div>
        <footer class="bi-legend">
          <span><i style="background: var(--color-state-ok)" />OK</span>
          <span><i style="background: var(--color-state-warning)" />WARN</span>
          <span><i style="background: var(--color-state-critical)" />CRIT</span>
          <span><i style="background: var(--color-state-unknown)" />UNKN</span>
          <span><i class="bi-legend__dashed" />pro Suchtreffer</span>
          <span class="bi-muted">Ziehen: verschieben · Mausrad: zoomen · Rechtsklick: Menü · F: einpassen</span>
        </footer>
      </section>

      <aside class="bi-right">
        <InfoPanel />
        <NodeEditor v-if="store.editMode" />
        <ActionsPanel @fit="canvas?.fit()" @fullscreen="fullscreen" />
      </aside>
    </main>

    <ContextMenu v-if="ctx" :node-key="ctx.key" :x="ctx.x" :y="ctx.y" @close="ctx = null" />

    <div class="bi-toasts">
      <div v-for="t in store.toasts" :key="t.id" class="bi-toast" :class="`bi-toast--${t.kind}`">{{ t.text }}</div>
    </div>
  </div>
</template>

<style scoped>
.bi-app {
  display: flex;
  flex-direction: column;
  height: 100vh;
}

.bi-alert {
  margin: 10px 14px 0;
}

.bi-main {
  display: grid;
  flex: 1;
  grid-template-columns: 230px minmax(0, 1fr) 320px;
  gap: 12px;
  min-height: 0;
  padding: 12px 14px;
}

.bi-stage {
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.bi-stage__title {
  display: flex;
  justify-content: space-between;
  gap: 12px;
}

.bi-stage__meta {
  display: inline-flex;
  gap: 12px;
  align-items: center;
  font-weight: 400;
}

.bi-hits {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  color: var(--text);
  cursor: pointer;
}

.bi-disabled {
  margin-right: 8px;
  padding: 1px 8px;
  border-radius: 3px;
  color: #000;
  font-size: 11px;
  background: var(--color-state-warning);
}

.bi-stage__body {
  position: relative;
  flex: 1;
  min-height: 0;
}

.bi-empty {
  display: flex;
  flex-direction: column;
  gap: 10px;
  align-items: center;
  justify-content: center;
  height: 100%;
  color: var(--text-muted);
}

.bi-right {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 0;
  overflow: auto;
}

.bi-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
  padding: 6px 12px;
  border-top: 1px solid var(--border);
  font-size: 11px;
}

.bi-legend span {
  display: inline-flex;
  gap: 5px;
  align-items: center;
}

.bi-legend i {
  display: inline-block;
  width: 12px;
  height: 9px;
  border-radius: 2px;
}

.bi-legend__dashed {
  border: 1.5px dashed var(--text);
}

.bi-toasts {
  position: fixed;
  right: 16px;
  bottom: 16px;
  z-index: 60;
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-width: 420px;
}

.bi-toast {
  padding: 8px 12px;
  border-radius: 6px;
  font-size: 12px;
  box-shadow: 0 6px 18px rgb(0 0 0 / 30%);
  background: var(--default-bg-color, var(--bg-surface));
  border-left: 4px solid var(--text-muted);
}

.bi-toast--success {
  border-left-color: var(--color-state-ok);
}

.bi-toast--error {
  border-left-color: var(--color-state-critical);
}

@media (width <= 1100px) {
  .bi-main {
    grid-template-columns: minmax(0, 1fr) 300px;
  }

  .bi-main > :first-child {
    display: none;
  }
}
</style>
