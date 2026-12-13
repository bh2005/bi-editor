<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue'

import { appendChild, appendNewRule, nodeFactories, removeNode } from '@/bi/mutations'
import { useEditorStore } from '@/stores/editor'

const props = defineProps<{ nodeKey: string; x: number; y: number }>()
const emit = defineEmits<{ close: [] }>()
const store = useEditorStore()

const node = computed(() => store.selected?.key === props.nodeKey ? store.selected : null)
const ruleId = computed(() => (node.value?.kind === 'rule' ? node.value.ruleId : null))
const link = computed(() =>
  store.pack && node.value?.ruleId ? store.backend.links.editRule(store.pack.id, node.value.ruleId) : null
)

function run(fn: () => void) {
  fn()
  emit('close')
}
function addHost() {
  if (!store.pack || !ruleId.value) return
  const p = store.pack.rules.find((r) => r.id === ruleId.value)?.params.arguments[0]
  store.commitNewChild(props.nodeKey, ruleId.value, appendChild(store.pack, ruleId.value, nodeFactories.host(p ? `$${p}$` : 'myhost')))
}
function addService() {
  if (!store.pack || !ruleId.value) return
  const p = store.pack.rules.find((r) => r.id === ruleId.value)?.params.arguments[0]
  store.commitNewChild(props.nodeKey, ruleId.value, appendChild(store.pack, ruleId.value, nodeFactories.service(p ? `$${p}$` : 'myhost')))
}
function addRule() {
  if (!store.pack || !ruleId.value) return
  const title = prompt('Titel der neuen Regel:', 'Neue Regel')
  if (title) store.commitNewChild(props.nodeKey, ruleId.value, appendNewRule(store.pack, ruleId.value, title).pack)
}
function remove() {
  const r = node.value?.ref
  if (!store.pack || r?.owner !== 'rule') return
  store.commit(removeNode(store.pack, r.ruleId, r.index))
  store.select(null)
}

const onKey = (e: KeyboardEvent) => e.key === 'Escape' && emit('close')
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <div class="bi-ctx-backdrop" @pointerdown="emit('close')" @contextmenu.prevent="emit('close')">
    <ul v-if="node" class="bi-ctx" :style="{ left: `${x}px`, top: `${y}px` }" @pointerdown.stop>
      <li class="bi-ctx__head">{{ node.title }}</li>
      <template v-if="store.editMode && ruleId">
        <li><button type="button" @click="run(addHost)">+ Host</button></li>
        <li><button type="button" @click="run(addService)">+ Service</button></li>
        <li><button type="button" @click="run(addRule)">+ Unterregel</button></li>
      </template>
      <li v-if="node.children.length">
        <button type="button" @click="run(() => store.toggleCollapse(node!.key))">
          {{ store.collapsed.has(node.key) ? 'Aufklappen' : 'Zuklappen' }}
        </button>
      </li>
      <li v-if="link"><a :href="link" target="_top" @click="emit('close')">In Checkmk öffnen ↗</a></li>
      <li v-if="store.editMode && node.ref.owner === 'rule'" class="bi-ctx__danger">
        <button type="button" @click="run(remove)">{{ node.instance ? 'Entfernen (alle Treffer)' : 'Entfernen' }}</button>
      </li>
      <li v-if="!store.editMode" class="bi-ctx__hint">Zum Ändern Bearbeitungsmodus einschalten</li>
    </ul>
  </div>
</template>

<style scoped>
.bi-ctx-backdrop {
  position: fixed;
  inset: 0;
  z-index: 50;
}

.bi-ctx {
  position: fixed;
  min-width: 180px;
  padding: 4px;
  list-style: none;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--default-bg-color, var(--bg-surface));
  box-shadow: 0 8px 24px rgb(0 0 0 / 35%);
  font-size: 12px;
}

.bi-ctx__head {
  padding: 4px 8px 6px;
  color: var(--text-muted);
  font-weight: 700;
  border-bottom: 1px solid var(--border);
  margin-bottom: 4px;
}

.bi-ctx button,
.bi-ctx a {
  display: block;
  width: 100%;
  padding: 4px 8px;
  border-radius: 4px;
  color: var(--text);
  text-align: left;
  text-decoration: none;
  background: none;
  cursor: pointer;
}

.bi-ctx button:hover,
.bi-ctx a:hover {
  background: var(--bg-hover);
}

.bi-ctx__danger button {
  color: var(--color-state-critical);
}

.bi-ctx__hint {
  padding: 4px 8px;
  color: var(--text-muted);
  font-style: italic;
}
</style>
