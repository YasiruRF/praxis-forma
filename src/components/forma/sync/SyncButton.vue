<script setup lang="ts">
import { computed } from 'vue'

import { useEditorStore } from '@/app/editor/active-store'
import { formaSyncFor, toggleSyncPanel } from '@/app/forma/sync/session'
import { canRunHostProcesses } from '@/app/tauri/capabilities'
import IconButton from '@/components/ui/button/IconButton.vue'

/** Opens the Sync panel. Desktop only, as a browser page cannot run Git. */
const store = useEditorStore()
const sync = computed(() => formaSyncFor(store))
const available = canRunHostProcesses()
</script>

<template>
  <IconButton
    v-if="available"
    label="Sync with GitHub"
    data-test-id="forma-sync-button"
    toggle
    :active="store.forma.syncOpen.value"
    @click="toggleSyncPanel(store)"
  >
    <icon-lucide-refresh-cw
      class="size-3.5"
      :class="sync.busy.value && 'animate-spin motion-reduce:animate-none'"
    />
  </IconButton>
</template>
