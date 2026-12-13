<script setup lang="ts">
import CmkButton from '@/components/cmk/CmkButton.vue'
import CmkSwitch from '@/components/cmk/CmkSwitch.vue'

import { useEditorStore } from '@/stores/editor'

import { toggleTheme } from '../../theme'

const store = useEditorStore()
const version = __APP_VERSION__
const favicon = `${import.meta.env.BASE_URL}favicon.svg`

async function switchPack(id: string) {
  if (id === store.pack?.id) return
  if (store.dirtyCount && !confirm('Ungespeicherte Änderungen verwerfen?')) return
  await store.openPack(id)
}

function createPack() {
  if (store.dirtyCount && !confirm('Ungespeicherte Änderungen verwerfen?')) return
  const title = prompt('Titel des neuen BI-Pakets:', 'Neues Paket')
  if (!title) return
  const suggested = title.toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'pack'
  const id = prompt('Paket-ID (Kleinbuchstaben, Ziffern, _):', suggested)
  if (!id) return
  if (!/^[a-z0-9_]+$/.test(id) || store.packs.some((p) => p.id === id)) {
    store.toast('error', `Ungültige oder vergebene Paket-ID „${id}“`)
    return
  }
  store.newPack(id, title)
}
</script>

<template>
  <header class="bi-header">
    <div class="bi-brand">
      <img :src="favicon" alt="" width="22" height="22" />
      <span>BI Editor</span>
      <small>{{ version }}</small>
    </div>

    <nav class="bi-tabs" aria-label="BI-Pakete">
      <template v-if="store.packs.length <= 8">
        <button
          v-for="p in store.packs"
          :key="p.id"
          type="button"
          class="bi-tab"
          :class="{ 'bi-tab--active': p.id === store.pack?.id }"
          :title="p.id"
          @click="switchPack(p.id)"
        >
          {{ p.title }}
        </button>
      </template>
      <select
        v-else
        class="bi-input"
        :value="store.pack?.id"
        @change="switchPack(($event.target as HTMLSelectElement).value)"
      >
        <option v-for="p in store.packs" :key="p.id" :value="p.id">{{ p.title }}</option>
      </select>
      <button v-if="store.editMode" type="button" class="bi-tab bi-tab--add" title="Neues Paket" @click="createPack">
        +
      </button>
    </nav>

    <div class="bi-header__right">
      <span class="bi-source" :class="`bi-source--${store.backend.kind}`">{{ store.backend.label }}</span>
      <template v-if="store.editMode">
        <CmkButton title="Rückgängig (Strg+Z)" :disabled="!store.canUndo" @click="store.undo()">↶</CmkButton>
        <CmkButton title="Wiederholen (Strg+Y)" :disabled="!store.canRedo" @click="store.redo()">↷</CmkButton>
      </template>
      <label class="bi-switch">
        <CmkSwitch v-model="store.editMode" />
        Bearbeiten
      </label>
      <CmkButton v-if="store.dirtyCount && store.original" @click="store.discard()">Verwerfen</CmkButton>
      <CmkButton
        variant="primary"
        title="Speichern (Strg+S)"
        :disabled="!store.dirtyCount || store.saving"
        @click="store.save()"
      >
        {{ store.saving ? 'Speichere…' : store.dirtyCount ? `Speichern (${store.dirtyCount})` : 'Gespeichert' }}
      </CmkButton>
      <button type="button" class="bi-icon-btn" title="Hell/Dunkel umschalten" @click="toggleTheme()">◐</button>
    </div>
  </header>
</template>

<style scoped>
.bi-header {
  display: flex;
  gap: 16px;
  align-items: center;
  padding: 8px 14px;
  border-bottom: 1px solid var(--border);
  background: var(--bg-surface);
}

.bi-brand {
  display: flex;
  gap: 8px;
  align-items: center;
  font-weight: 700;
}

.bi-brand small {
  color: var(--text-muted);
  font-weight: 400;
}

.bi-tabs {
  display: flex;
  flex: 1;
  min-width: 0;
  overflow-x: auto;
}

.bi-tab {
  padding: 4px 18px;
  border: 1px solid var(--toggle-button-group-border-color, var(--border));
  border-left-width: 0;
  color: var(--toggle-button-group-inactive-text-color, var(--text-muted));
  font-size: 12px;
  white-space: nowrap;
  background: var(--toggle-button-group-inactive-bg-color, var(--bg));
  cursor: pointer;
}

.bi-tab:first-child {
  border-left-width: 1px;
  border-radius: 4px 0 0 4px;
}

.bi-tab:last-child {
  border-radius: 0 4px 4px 0;
}

.bi-tab:only-child {
  border-radius: 4px;
}

.bi-tab:hover {
  background: var(--toggle-button-group-hover-bg-color, var(--bg-hover));
}

.bi-tab--active {
  color: #000;
  font-weight: 700;
  background: var(--color-corporate-green-50, #15d1a0);
}

.bi-tab--active:hover {
  background: var(--color-corporate-green-50, #15d1a0);
}

.bi-tab--add {
  padding: 4px 10px;
}

.bi-header__right {
  display: flex;
  gap: 8px;
  align-items: center;
}

.bi-switch {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  font-size: 12px;
  cursor: pointer;
}

.bi-source {
  padding: 2px 8px;
  border-radius: 10px;
  font-size: 11px;
  background: var(--bg-hover);
  color: var(--text-muted);
}

.bi-source--demo {
  color: #000;
  background: var(--color-state-warning);
}

.bi-icon-btn {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  color: var(--text);
  background: var(--bg-hover);
  cursor: pointer;
}
</style>
