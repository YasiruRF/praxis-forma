<script setup lang="ts">
import { ref } from 'vue'

import { errorMessage } from '@open-pencil/std/errors'

import { keepGitHubToken, NEW_TOKEN_PAGE } from '@/app/forma/sync/github'
import { openExternalLink } from '@/app/shell/ui'
import AppButton from '@/components/ui/button/AppButton.vue'
import AppFormField from '@/components/ui/input/AppFormField.vue'
import AppPasswordInput from '@/components/ui/input/AppPasswordInput.vue'

/** Takes a GitHub token, which goes to this computer's password store and never to a file. */
const emit = defineEmits<{ done: [] }>()
const token = ref('')
const error = ref<string | null>(null)

async function save() {
  error.value = null
  try {
    await keepGitHubToken(token.value)
    token.value = ''
    emit('done')
  } catch (failure) {
    error.value = errorMessage(failure)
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
    <AppFormField label="GitHub token" :error="error">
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
    <div>
      <AppButton size="xs" color="primary" :disabled="!token.trim()" @click="save">
        Sign in
      </AppButton>
    </div>
  </div>
</template>
