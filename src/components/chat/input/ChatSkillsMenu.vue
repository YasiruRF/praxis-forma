<script setup lang="ts">
import { useFileDialog } from '@vueuse/core'
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from 'reka-ui'
import { ref } from 'vue'

import { addSkillFiles } from '@/app/ai/skills/add-with-feedback'
import { useEditorStore } from '@/app/editor/active-store'
import { openSettingsDialog } from '@/app/settings/dialog'
import IconButton from '@/components/ui/button/IconButton.vue'
import AppDropdownMenuRoot from '@/components/ui/menu/AppDropdownMenuRoot.vue'
import { menuItem, useMenuUI } from '@/components/ui/menu/menu'

import GuidelinesDialog from './GuidelinesDialog.vue'

/** Teaches the AI how this team designs: a skill from a file, or guidelines typed here. */
const store = useEditorStore()
const menu = useMenuUI()
const item = menuItem()
const guidelinesOpen = ref(false)
const documentPath = ref<string | null>(null)

const { open, onChange } = useFileDialog({
  accept: '.zip,.skill,.md,.markdown,.txt',
  multiple: true,
  reset: true
})
onChange((files) => {
  if (files) void addSkillFiles([...files], store.getDocumentFilePath())
})

function openGuidelines() {
  documentPath.value = store.getDocumentFilePath()
  guidelinesOpen.value = true
}
</script>

<template>
  <AppDropdownMenuRoot>
    <DropdownMenuTrigger as-child>
      <IconButton label="Skills and guidelines" size="sm" data-test-id="chat-skills">
        <icon-lucide-book-plus class="size-4" />
      </IconButton>
    </DropdownMenuTrigger>
    <DropdownMenuPortal>
      <DropdownMenuContent side="top" align="start" :side-offset="6" :class="menu.content">
        <DropdownMenuItem :class="item" @select="openGuidelines">
          Write design guidelines…
        </DropdownMenuItem>
        <DropdownMenuItem :class="item" @select="open()">
          Upload a skill or guidelines…
        </DropdownMenuItem>
        <DropdownMenuSeparator :class="menu.separator" />
        <DropdownMenuItem :class="item" @select="openSettingsDialog('skills')">
          Manage skills…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenuPortal>
  </AppDropdownMenuRoot>
  <GuidelinesDialog v-model:open="guidelinesOpen" :document-path="documentPath" />
</template>
