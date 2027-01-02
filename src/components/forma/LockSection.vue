<script setup lang="ts">
import { tv } from 'tailwind-variants'
import { computed, ref, watch } from 'vue'

import { LOCK_KINDS, parseLock, withLock, type LockKind, type LockRule } from '@praxis/forma'

import { useEditorStore } from '@/app/editor/active-store'
import AppCheckbox from '@/components/ui/toggle/AppCheckbox.vue'
import AppInput from '@/components/ui/input/AppInput.vue'
import PanelSection from '@/components/ui/panel/PanelSection.vue'
import AppSelect from '@/components/ui/select/AppSelect.vue'
import theme from '@/theme/forma'

/** What agents may change in the selected layer and everything inside it. */
const store = useEditorStore()
const ui = tv(theme)()

const node = computed(() => store.selectedNode.value)

const rule = computed<LockRule | null>(() => {
  void store.state.sceneVersion
  const kept = node.value?.pluginData.find(
    ({ pluginId, key }) => pluginId === 'praxis-forma' && key === 'lock'
  )
  if (!kept) return null
  try {
    return parseLock(JSON.parse(kept.value))
  } catch {
    return null
  }
})

type Mode = 'open' | 'locked' | 'some'
const modes: { value: Mode; label: string }[] = [
  { value: 'open', label: 'AI can edit' },
  { value: 'some', label: 'AI can edit some of it' },
  { value: 'locked', label: 'Locked for AI' }
]

function write(next: LockRule | null) {
  const layer = node.value
  if (!layer) return
  store.updateNodeWithUndo(
    layer.id,
    { pluginData: withLock(layer.pluginData, next && { ...next }) },
    next ? 'Lock for AI' : 'Unlock for AI'
  )
}

const mode = computed<Mode>({
  get: () => {
    if (!rule.value || rule.value.edit === 'all') return 'open'
    return rule.value.edit === 'none' ? 'locked' : 'some'
  },
  set: (value) => {
    if (value === 'open') write(null)
    else write({ ...rule.value, edit: value === 'locked' ? 'none' : ['text', 'image'] })
  }
})

const allowed = computed<readonly LockKind[]>(() =>
  Array.isArray(rule.value?.edit) ? rule.value.edit : []
)

function allow(kind: LockKind, on: boolean) {
  const edit = LOCK_KINDS.filter((item) => (item === kind ? on : allowed.value.includes(item)))
  write({ ...rule.value, edit })
}

const draftReason = ref('')
watch(
  () => [node.value?.id, rule.value?.reason] as const,
  ([, next]) => {
    draftReason.value = next ?? ''
  },
  { immediate: true }
)

function commitReason() {
  if (!rule.value) return
  const trimmed = draftReason.value.trim()
  if (trimmed === (rule.value.reason ?? '')) return
  const { reason: _old, ...rest } = rule.value
  write(trimmed ? { ...rest, reason: trimmed } : rest)
}

const kindNames: Record<LockKind, string> = {
  text: 'Text',
  image: 'Images',
  colour: 'Colours and effects',
  style: 'Fonts and other styles',
  position: 'Position',
  size: 'Size',
  structure: 'Adding, removing and reordering'
}
</script>

<template>
  <PanelSection v-if="node" label="AI access" data-test-id="forma-lock">
    <AppSelect v-model="mode" label="What AI can change" :options="modes" />
    <div v-if="mode === 'some'" class="mt-2 flex flex-col gap-1.5">
      <label v-for="kind in LOCK_KINDS" :key="kind" class="flex items-center gap-2 text-xs">
        <AppCheckbox
          :model-value="allowed.includes(kind)"
          :aria-label="kindNames[kind]"
          @update:model-value="(on) => allow(kind, on)"
        />
        {{ kindNames[kind] }}
      </label>
    </div>
    <AppInput
      v-if="mode !== 'open'"
      :key="node.id"
      v-model="draftReason"
      class="mt-2"
      placeholder="Why, so the agent knows"
      aria-label="Reason for the lock"
      @change="commitReason"
      @blur="commitReason"
      @keydown.enter="commitReason"
    />
    <p v-if="mode !== 'open'" class="mt-1.5" :class="ui.sub()">
      Applies to everything inside this layer too. You can always edit it.
    </p>
  </PanelSection>
</template>
