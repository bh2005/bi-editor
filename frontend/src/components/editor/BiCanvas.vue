<script setup lang="ts">
// Zeichenfläche: Baumlayout, Pan (Hintergrund ziehen), Zoom (Mausrad),
// Auswahl (Klick), Kontextmenü (Rechtsklick), Auf-/Zuklappen.
import { computed, nextTick, onMounted, ref, watch } from 'vue'

import { NODE_H, NODE_W, layoutTree } from '@/bi/layout'
import { useEditorStore } from '@/stores/editor'

import { STATE_LABEL, stateFill, stateText } from './stateStyle'

const emit = defineEmits<{ contextmenu: [key: string, x: number, y: number] }>()
const store = useEditorStore()

const svg = ref<SVGSVGElement | null>(null)
const view = ref({ x: 20, y: 20, k: 1 })

const layout = computed(() => (store.tree ? layoutTree(store.tree, store.collapsed) : null))

function fit() {
  const el = svg.value
  const l = layout.value
  if (!el || !l) return
  const { width, height } = el.getBoundingClientRect()
  const pad = 32
  const k = Math.min(1.15, (width - pad * 2) / l.width, (height - pad * 2) / (l.height + 16))
  // Nicht kleiner als lesbar: breite Bäume links ausrichten und per Ziehen erkunden.
  const kk = Math.max(MIN_FIT, k)
  // Passt der Baum nicht in die Breite, die Wurzel mittig zeigen – dort beginnt man zu lesen.
  const root = l.nodes[0]
  const x =
    l.width * kk <= width - pad * 2 || !root
      ? (width - l.width * kk) / 2
      : width / 2 - (root.x + NODE_W / 2) * kk
  view.value = { k: kk, x, y: pad }
}

function zoom(factor: number) {
  const el = svg.value
  if (!el) return
  const { width, height } = el.getBoundingClientRect()
  zoomAt(width / 2, height / 3, view.value.k * factor)
}
function zoomAt(mx: number, my: number, target: number) {
  const { x, y, k } = view.value
  const nk = Math.min(3, Math.max(0.15, target))
  view.value = { k: nk, x: mx - ((mx - x) * nk) / k, y: my - ((my - y) * nk) / k }
}
const MIN_FIT = 0.8
defineExpose({ fit })

// Ausgewählten Kasten ins Bild holen, falls er (z. B. frisch angelegt) außerhalb liegt.
watch(
  () => [store.selectedKey, layout.value] as const,
  async ([key]) => {
    await nextTick()
    const el = svg.value
    const p = layout.value?.nodes.find((n) => n.node.key === key)
    if (!el || !p) return
    const { width, height } = el.getBoundingClientRect()
    const { x, y, k } = view.value
    const sx = x + p.x * k
    const sy = y + p.y * k
    const margin = 24
    if (sx < margin || sy < margin || sx + NODE_W * k > width - margin || sy + NODE_H * k > height - margin) {
      view.value = { k, x: width / 2 - (p.x + NODE_W / 2) * k, y: height / 2 - (p.y + NODE_H / 2) * k }
    }
  }
)

// Neu einpassen, wenn sich der Baum grundlegend ändert: andere Aggregation oder
// Wechsel zwischen Vorlage und einzelnen Treffern (passiert auch, sobald die
// Zustände nach dem Laden eintreffen und der Baum aufklappt).
watch(
  () => [store.aggregationId, store.expanding] as const,
  () => nextTick(fit)
)
onMounted(() => nextTick(fit))

// ── Pan & Zoom ───────────────────────────────────────────────────────────────
let drag: { sx: number; sy: number; vx: number; vy: number; moved: boolean } | null = null

function onPointerDown(e: PointerEvent) {
  if (e.button !== 0) return
  drag = { sx: e.clientX, sy: e.clientY, vx: view.value.x, vy: view.value.y, moved: false }
  ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
}
function onPointerMove(e: PointerEvent) {
  if (!drag) return
  const dx = e.clientX - drag.sx
  const dy = e.clientY - drag.sy
  if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true
  view.value = { ...view.value, x: drag.vx + dx, y: drag.vy + dy }
}
function onPointerUp() {
  if (drag && !drag.moved) store.select(null)
  drag = null
}
function onWheel(e: WheelEvent) {
  const el = svg.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  zoomAt(e.clientX - rect.left, e.clientY - rect.top, view.value.k * Math.exp(-e.deltaY * 0.0015))
}

function truncate(s: string, n: number) {
  return s.length > n ? s.slice(0, n - 1) + '…' : s
}

function onNodeClick(key: string) {
  store.select(key)
}
function onNodeContext(e: MouseEvent, key: string) {
  store.select(key)
  emit('contextmenu', key, e.clientX, e.clientY)
}
</script>

<template>
  <div class="bi-zoom">
    <button type="button" title="Vergrößern" @click="zoom(1.2)">+</button>
    <button type="button" title="Verkleinern" @click="zoom(1 / 1.2)">−</button>
    <button type="button" title="100 %" @click="zoom(1 / view.k)">{{ Math.round(view.k * 100) }}%</button>
    <button type="button" title="Einpassen (F)" @click="fit">⤢</button>
  </div>
  <svg
    ref="svg"
    class="bi-canvas"
    @pointerdown.self="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @wheel.prevent="onWheel"
  >
    <g v-if="layout" :transform="`translate(${view.x},${view.y}) scale(${view.k})`">
      <path v-for="e in layout.edges" :key="'e' + e.key" :d="e.d" class="bi-edge" />
      <g
        v-for="p in layout.nodes"
        :key="p.node.key"
        class="bi-node"
        :class="{
          'bi-node--selected': store.selectedKey === p.node.key,
          'bi-node--search': p.node.searchLabel,
          'bi-node--broken': p.node.kind === 'missing' || p.node.kind === 'cycle'
        }"
        :transform="`translate(${p.x},${p.y})`"
        @pointerdown.stop
        @click.stop="onNodeClick(p.node.key)"
        @contextmenu.prevent.stop="onNodeContext($event, p.node.key)"
      >
        <title>
          {{ p.node.title }}&#10;{{ p.node.subtitle
          }}{{ p.node.searchLabel ? '\n' + p.node.searchLabel : ''
          }}{{ store.evaluation?.get(p.node.key)?.output ? '\n' + store.evaluation.get(p.node.key)!.output : '' }}
        </title>
        <rect
          v-if="store.selectedKey === p.node.key"
          class="bi-node__halo"
          :x="-4"
          :y="-4"
          :width="NODE_W + 8"
          :height="NODE_H + 8"
          rx="7"
        />
        <rect
          class="bi-node__box"
          :width="NODE_W"
          :height="NODE_H"
          rx="4"
          :style="{ fill: stateFill(store.evaluation?.get(p.node.key)?.state) }"
        />
        <text
          class="bi-node__title"
          :x="NODE_W / 2"
          y="19"
          :style="{ fill: stateText(store.evaluation?.get(p.node.key)?.state) }"
        >
          {{ truncate(p.node.title, 24) }}
        </text>
        <text
          class="bi-node__sub"
          :x="NODE_W / 2"
          y="35"
          :style="{ fill: stateText(store.evaluation?.get(p.node.key)?.state) }"
        >
          {{ truncate(p.node.searchLabel ? `${p.node.searchLabel}` : p.node.subtitle, 30) }}
        </text>
        <g v-if="(store.evaluation?.get(p.node.key)?.instances ?? 0) > 1" class="bi-node__badge">
          <rect :x="NODE_W - 24" y="-8" width="30" height="15" rx="7" />
          <text :x="NODE_W - 9" y="3">×{{ store.evaluation!.get(p.node.key)!.instances }}</text>
        </g>
        <g
          v-if="p.node.children.length"
          class="bi-node__toggle"
          :transform="`translate(${NODE_W / 2},${NODE_H})`"
          @click.stop="store.toggleCollapse(p.node.key)"
        >
          <circle r="7" />
          <text y="3.5">{{ p.collapsedChildren ? '+' : '−' }}</text>
        </g>
        <text v-if="p.collapsedChildren" class="bi-node__hidden" :x="NODE_W / 2 + 12" :y="NODE_H + 14">
          {{ p.collapsedChildren }} ausgeblendet
        </text>
        <text
          v-if="store.evaluation?.get(p.node.key)?.state !== undefined && store.evaluation?.get(p.node.key)?.state !== null"
          class="bi-node__state"
          x="5"
          y="10"
          :style="{ fill: stateText(store.evaluation?.get(p.node.key)?.state) }"
        >
          {{ STATE_LABEL[store.evaluation!.get(p.node.key)!.state!] }}
        </text>
      </g>
    </g>
  </svg>
</template>

<style scoped>
.bi-zoom {
  position: absolute;
  top: 10px;
  right: 10px;
  z-index: 2;
  display: flex;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg-surface);
}

.bi-zoom button {
  min-width: 26px;
  height: 24px;
  padding: 0 6px;
  border-left: 1px solid var(--border);
  color: var(--text);
  font-size: 12px;
  background: none;
  cursor: pointer;
}

.bi-zoom button:first-child {
  border-left: 0;
}

.bi-zoom button:hover {
  background: var(--bg-hover);
}

.bi-canvas {
  display: block;
  width: 100%;
  height: 100%;
  cursor: grab;
  user-select: none;
  background-image: radial-gradient(var(--bi-grid-dot) 1px, transparent 1px);
  background-size: 20px 20px;
}

.bi-canvas:active {
  cursor: grabbing;
}

.bi-edge {
  fill: none;
  stroke: var(--bi-edge);
  stroke-width: 1.5;
}

.bi-node {
  cursor: pointer;
}

.bi-node__box {
  stroke: rgb(0 0 0 / 25%);
  stroke-width: 1;
  transition: fill 200ms ease;
}

.bi-node:hover .bi-node__box {
  filter: brightness(1.08);
}

.bi-node--search .bi-node__box {
  stroke: var(--text);
  stroke-dasharray: 5 3;
  stroke-width: 1.5;
}

.bi-node--broken .bi-node__box {
  stroke: var(--color-state-critical);
  stroke-dasharray: 4 3;
  stroke-width: 2;
}

.bi-node__halo {
  fill: none;
  stroke: var(--color-corporate-green-50, #15d1a0);
  stroke-width: 2.5;
}

.bi-node__title {
  font-size: 12px;
  font-weight: 700;
  text-anchor: middle;
  pointer-events: none;
}

.bi-node__sub {
  font-size: 10.5px;
  text-anchor: middle;
  opacity: 0.85;
  pointer-events: none;
}

.bi-node__state {
  font-size: 8px;
  font-weight: 700;
  opacity: 0.7;
  pointer-events: none;
}

.bi-node__badge rect {
  fill: var(--ux-theme-4, #3e4a5b);
}

.bi-node__badge text {
  fill: #fff;
  font-size: 9.5px;
  font-weight: 700;
  text-anchor: middle;
  pointer-events: none;
}

.bi-node__toggle circle {
  fill: var(--bg-surface);
  stroke: var(--bi-edge);
  stroke-width: 1.2;
}

.bi-node__toggle text {
  fill: var(--text);
  font-size: 11px;
  font-weight: 700;
  text-anchor: middle;
  pointer-events: none;
}

.bi-node__hidden {
  fill: var(--text-muted);
  font-size: 10px;
}
</style>
