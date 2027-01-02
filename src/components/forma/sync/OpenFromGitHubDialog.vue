<script setup lang="ts">
import { open } from '@tauri-apps/plugin-dialog'
import { filename } from 'pathe/utils'
import { computed, ref, shallowRef, watch } from 'vue'

import { errorMessage } from '@open-pencil/std/errors'

import { openFromGitHubDialogOpen } from '@/app/forma/sync/github'
import { nativeSync, toSyncError, type SyncError } from '@/app/forma/sync/native'
import { openFileFromPath } from '@/app/shell/menu/files'
import { toast } from '@/app/shell/ui'
import AppButton from '@/components/ui/button/AppButton.vue'
import AppDialogCancel from '@/components/ui/dialog/AppDialogCancel.vue'
import AppFormDialog from '@/components/ui/dialog/AppFormDialog.vue'
import AppAlert from '@/components/ui/feedback/AppAlert.vue'
import AppFormField from '@/components/ui/input/AppFormField.vue'
import AppInput from '@/components/ui/input/AppInput.vue'
import Tip from '@/components/ui/overlay/Tip.vue'

import GitHubSignIn from './GitHubSignIn.vue'

/** Gets a teammate's project from GitHub into a folder here, and opens a design from it. */
const address = ref('')
const parent = ref<string | null>(null)
const busy = ref(false)
const problem = shallowRef<SyncError | null>(null)
const copied = shallowRef<{ folder: string; designs: string[] } | null>(null)

watch(openFromGitHubDialogOpen, (isOpen) => {
  if (!isOpen) return
  copied.value = null
  problem.value = null
  address.value = ''
})

const asksToSignIn = computed(
  () => problem.value?.code === 'sign-in' || problem.value?.code === 'not-found'
)

async function pickFolder() {
  const picked = await open({ directory: true, multiple: false })
  if (typeof picked === 'string') parent.value = picked
}

async function show(path: string) {
  openFromGitHubDialogOpen.value = false
  try {
    await openFileFromPath(path)
  } catch (error) {
    toast.error(errorMessage(error))
  }
}

async function copy() {
  if (!address.value.trim() || busy.value) return
  if (!parent.value) await pickFolder()
  if (!parent.value) return
  busy.value = true
  problem.value = null
  try {
    const found = await nativeSync.clone(parent.value, address.value)
    if (found.designs.length === 1) await show(found.designs[0])
    else copied.value = found
  } catch (error) {
    problem.value = toSyncError(error)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <AppFormDialog
    v-model:open="openFromGitHubDialogOpen"
    heading="Open from GitHub"
    description="Gets a copy of a project your team shares, ready to sync."
    size="md"
    @submit="copy"
  >
    <div v-if="copied" class="text-xs" data-test-id="forma-clone-designs">
      <p v-if="copied.designs.length === 0">
        The project was copied to {{ copied.folder }}. It has no designs yet: save one in that
        folder, then press Sync.
      </p>
      <template v-else>
        <p class="mb-2">Which design do you want to open?</p>
        <div class="max-h-64 overflow-y-auto rounded-md border border-border">
          <Tip v-for="design in copied.designs" :key="design" :text="design">
            <button
              type="button"
              class="block w-full cursor-pointer truncate border-b border-border px-2 py-1.5 text-start last:border-0 hover:bg-hover"
              @click="show(design)"
            >
              {{ filename(design) }}
            </button>
          </Tip>
        </div>
      </template>
    </div>
    <div v-else class="flex flex-col gap-3 text-xs" data-test-id="forma-clone">
      <AppFormField label="GitHub address" hint="Such as github.com/praxis/posters">
        <template #default="{ id }"><AppInput :id="id" v-model="address" autofocus /></template>
      </AppFormField>
      <div class="flex min-w-0 items-center gap-2">
        <AppButton size="sm" variant="outline" @click="pickFolder">Choose folder…</AppButton>
        <Tip v-if="parent" :text="parent">
          <span class="min-w-0 truncate text-muted">{{ parent }}</span>
        </Tip>
        <span v-else class="min-w-0 truncate text-muted">
          The project goes into a new folder there.
        </span>
      </div>
      <div v-if="problem" data-test-id="forma-clone-problem">
        <AppAlert
          tone="error"
          :heading="
            asksToSignIn
              ? 'GitHub did not find this project, or needs you to sign in.'
              : problem.message
          "
        />
        <GitHubSignIn v-if="asksToSignIn" @done="copy" />
      </div>
    </div>
    <template #footer>
      <AppDialogCancel :disabled="busy">{{ copied ? 'Close' : 'Cancel' }}</AppDialogCancel>
      <AppButton
        v-if="!copied"
        type="submit"
        color="primary"
        variant="solid"
        :disabled="!address.trim() || busy"
      >
        {{ busy ? 'Getting it…' : 'Get project' }}
      </AppButton>
    </template>
  </AppFormDialog>
</template>
