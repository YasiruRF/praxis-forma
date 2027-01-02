<script setup lang="ts">
import { onMounted, ref } from 'vue'

import {
  clearGitHubToken,
  githubTokenStatus,
  keepGitHubToken,
  NEW_TOKEN_PAGE
} from '@/app/forma/sync/github'
import { openExternalLink } from '@/app/shell/ui'
import AppButton from '@/components/ui/button/AppButton.vue'
import AppAlert from '@/components/ui/feedback/AppAlert.vue'
import AppFormField from '@/components/ui/input/AppFormField.vue'
import AppPasswordInput from '@/components/ui/input/AppPasswordInput.vue'

/** Takes a GitHub token, which goes to this computer's password store and never to a file. */
const emit = defineEmits<{ done: [] }>()
const token = ref('')
const error = ref<string | null>(null)
const hasSavedToken = ref(false)
const busy = ref(false)

onMounted(async () => {
  try {
    hasSavedToken.value = (await githubTokenStatus()) === 'configured'
  } catch {
    hasSavedToken.value = false
  }
})

async function save() {
  if (busy.value) return
  busy.value = true
  error.value = null
  try {
    await keepGitHubToken(token.value)
    token.value = ''
    hasSavedToken.value = true
    emit('done')
  } catch {
    // Do not expose raw OS keychain errors or mark the entered token invalid.
    error.value =
      'Could not save the token in this computer’s password store. Unlock your keyring and try again.'
  } finally {
    busy.value = false
  }
}

async function signOut() {
  if (busy.value) return
  busy.value = true
  error.value = null
  try {
    await clearGitHubToken()
    hasSavedToken.value = false
  } catch {
    error.value = 'Could not remove the saved token from this computer’s password store.'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="mt-2 flex flex-col gap-2" data-test-id="forma-sync-sign-in">
    <ol class="list-decimal space-y-0.5 ps-4">
      <li>
        <button
          type="button"
          class="cursor-pointer text-accent underline"
          @click="openExternalLink(NEW_TOKEN_PAGE)"
        >
          Make a token on GitHub
        </button>
        and press Generate at the bottom of that page.
      </li>
      <li>
        Paste it here. It can open every project your account can, and is kept in this computer’s
        password store.
      </li>
    </ol>
    <AppAlert v-if="error" tone="error" :heading="error" />
    <AppFormField label="GitHub token">
      <template #default="{ id }">
        <AppPasswordInput
          :id="id"
          v-model="token"
          size="sm"
          autocomplete="off"
          @keydown.enter.prevent="token.trim() && save()"
        />
      </template>
    </AppFormField>
    <div class="flex flex-wrap gap-1.5">
      <AppButton size="xs" color="primary" :disabled="!token.trim() || busy" @click="save">
        Sign in
      </AppButton>
      <AppButton
        v-if="hasSavedToken"
        size="xs"
        variant="outline"
        :disabled="busy"
        @click="signOut"
      >
        Remove saved token
      </AppButton>
    </div>
  </div>
</template>
