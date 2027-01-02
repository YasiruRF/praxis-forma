<script setup lang="ts">
import { useDocumentVisibility, useIntervalFn } from '@vueuse/core'
import { tv } from 'tailwind-variants'
import { computed, onActivated, onDeactivated, ref, watch } from 'vue'

import { useCollabIdentity } from '@/app/collab/identity'
import { isFormaName } from '@/app/document/io/names'
import { useEditorStore } from '@/app/editor/active-store'
import { githubPage } from '@/app/forma/sync/files'
import { NEW_REPOSITORY_PAGE } from '@/app/forma/sync/github'
import type { ChangedFile, Side, SyncProblem, Undecided } from '@/app/forma/sync/native'
import { formaSyncFor } from '@/app/forma/sync/session'
import { openExternalLink } from '@/app/shell/ui'
import AppButton from '@/components/ui/button/AppButton.vue'
import IconButton from '@/components/ui/button/IconButton.vue'
import AppAlert from '@/components/ui/feedback/AppAlert.vue'
import AppFormField from '@/components/ui/input/AppFormField.vue'
import AppInput from '@/components/ui/input/AppInput.vue'
import Tip from '@/components/ui/overlay/Tip.vue'
import PanelHeader from '@/components/ui/panel/PanelHeader.vue'
import AppCheckbox from '@/components/ui/toggle/AppCheckbox.vue'
import theme from '@/theme/forma'

import GitHubSignIn from './GitHubSignIn.vue'

/** Shares the design's folder on GitHub with buttons: one that does it all, and each step alone. */
const REFRESH_MS = 5000
const FILES_SHOWN = 100

const store = useEditorStore()
const ui = tv(theme)()
const sync = computed(() => formaSyncFor(store))
const status = computed(() => sync.value.status.value)
const busy = computed(() => sync.value.busy.value)
const problem = computed(() => sync.value.problem.value)
const groups = computed(() => sync.value.groups.value)
const undecided = computed(() => sync.value.undecided.value)
const page = computed(() => githubPage(status.value?.address ?? null))

const savedAsForma = ref(false)
const visibility = useDocumentVisibility()
const active = ref(true)
function look() {
  savedAsForma.value = isFormaName(store.getDocumentFilePath())
  if (savedAsForma.value && active.value && visibility.value === 'visible') {
    void sync.value.refreshQuietly()
  }
}
watch(() => sync.value, look, { immediate: true })
const { pause, resume } = useIntervalFn(look, REFRESH_MS)
onDeactivated(() => {
  active.value = false
  pause()
})
onActivated(() => {
  active.value = true
  resume()
  look()
})

async function saveAs() {
  await store.saveFigFileAs()
  look()
}

const address = ref('')
/** Whether the address of a folder that has one is being replaced. */
const changing = ref(false)
function change() {
  address.value = status.value?.address ?? ''
  changing.value = true
}
async function connect() {
  changing.value = false
  await sync.value.connect(address.value)
}
const identity = useCollabIdentity()
const name = ref(identity.hasChosenName.value ? identity.name.value : '')
const email = ref('')

const help: Partial<Record<SyncProblem, string>> = {
  'no-git': 'Forma uses Git to sync, and this computer does not have it, or has an old one.',
  'sign-in': 'GitHub needs you to sign in. It also says this when the address is wrong.',
  'not-found':
    'GitHub has no project at this address that you can see. Check the address, or sign in to an account that can open it.',
  offline: 'GitHub could not be reached. Your work is safe here. Try again when you are online.',
  behind: 'Your team sent changes first. Press Sync to bring them in and send yours.',
  blocked:
    'Your team changed files that you also changed but did not tick. Tick them, then sync again.',
  identity: 'Say who these changes are by. Your team sees this in the project on GitHub.'
}
const said = computed(() => {
  if (!problem.value) return ''
  return help[problem.value.code] ?? problem.value.message
})
const asksToSignIn = computed(
  () => problem.value?.code === 'sign-in' || problem.value?.code === 'not-found'
)
const details = computed(() => {
  const shown = problem.value
  return shown && ['blocked', 'offline'].includes(shown.code) ? shown.message : ''
})

const marks = { new: 'New', changed: 'Changed', deleted: 'Deleted' }
const ownTicked = computed(() => groups.value.own.length > 0)

const upToDate = computed(() => {
  const now = status.value
  return now && now.files.length === 0 && now.ahead === 0 && now.behind === 0
})

const allChosen = computed(() =>
  undecided.value.every(({ path }) => sync.value.choices.value[path] !== undefined)
)
function choose(file: Undecided, side: Side) {
  sync.value.choices.value = { ...sync.value.choices.value, [file.path]: side }
}
const sideText = (file: Undecided, side: Side) => {
  const whose = side === 'ours' ? 'mine' : 'theirs'
  return file[side] ? `Keep ${whose}` : `Delete it, as ${side === 'ours' ? 'I' : 'they'} did`
}

const tick = (file: ChangedFile, on: unknown) => sync.value.tick(file, on === true)
</script>

<template>
  <section :class="ui.panel()" aria-label="Sync with GitHub" data-test-id="forma-sync">
    <PanelHeader>
      <template #icon><icon-lucide-refresh-cw class="size-3.5" /></template>
      Sync
      <template #actions>
        <IconButton v-if="page" label="Open on GitHub" @click="openExternalLink(page)">
          <icon-lucide-external-link class="size-3.5" />
        </IconButton>
        <IconButton label="Close" @click="store.forma.syncOpen.value = false">
          <icon-lucide-x class="size-3.5" />
        </IconButton>
      </template>
    </PanelHeader>

    <div v-if="!savedAsForma" :class="ui.section()">
      <p>Save this design as a Praxis Forma file, in a folder of its own, to share it.</p>
      <div :class="ui.buttons()">
        <AppButton size="xs" color="primary" @click="saveAs">Save As…</AppButton>
      </div>
    </div>

    <div v-else :class="ui.list()">
      <div v-if="problem" :class="ui.section()" data-test-id="forma-sync-problem">
        <AppAlert tone="error" :heading="said" :description="details || undefined" />
        <div v-if="problem.code === 'no-git'" :class="ui.buttons()">
          <AppButton
            size="xs"
            color="primary"
            @click="openExternalLink('https://git-scm.com/downloads')"
          >
            Get Git
          </AppButton>
          <AppButton size="xs" variant="outline" @click="sync.retry()">Try again</AppButton>
        </div>
        <GitHubSignIn v-else-if="asksToSignIn" @done="sync.retry()" />
        <form
          v-else-if="problem.code === 'identity'"
          :class="ui.form()"
          class="mt-2"
          data-test-id="forma-sync-identity"
          @submit.prevent="sync.sign(name, email)"
        >
          <AppFormField label="Name">
            <template #default="{ id }"><AppInput :id="id" v-model="name" size="sm" /></template>
          </AppFormField>
          <AppFormField label="Email">
            <template #default="{ id }">
              <AppInput :id="id" v-model="email" type="email" size="sm" />
            </template>
          </AppFormField>
          <div>
            <AppButton
              type="submit"
              size="xs"
              color="primary"
              :disabled="!name.trim() || !email.trim()"
            >
              Continue
            </AppButton>
          </div>
        </form>
      </div>

      <div v-if="undecided.length > 0" :class="ui.section()" data-test-id="forma-sync-undecided">
        <div :class="ui.heading()">
          <icon-lucide-git-merge class="size-3.5" />
          Choose which to keep
        </div>
        <p :class="ui.sub()">
          You and your team both changed these, and Forma cannot combine them. Nothing has been
          merged yet.
        </p>
        <div v-for="file in undecided" :key="file.path" :class="ui.card()">
          <Tip :text="file.path"><p class="truncate">{{ file.path }}</p></Tip>
          <div :class="ui.buttons()">
            <AppButton
              v-for="side in ['ours', 'theirs'] as const"
              :key="side"
              size="xs"
              variant="outline"
              :color="sync.choices.value[file.path] === side ? 'primary' : undefined"
              :aria-pressed="sync.choices.value[file.path] === side"
              @click="choose(file, side)"
            >
              {{ sideText(file, side) }}
            </AppButton>
          </div>
        </div>
      </div>

      <p v-if="!status && !problem" :class="ui.status()">Looking at the folder…</p>

      <div
        v-else-if="status && (changing || !status.repository || !status.address)"
        :class="ui.section()"
        data-test-id="forma-sync-connect"
      >
        <p>Share this folder’s designs with your team through a GitHub project.</p>
        <Tip :text="status.folder"><p class="mt-1 truncate" :class="ui.sub()">{{ status.folder }}</p></Tip>
        <form :class="ui.form()" class="mt-2.5" @submit.prevent="connect">
          <AppFormField label="GitHub address" hint="Such as github.com/praxis/posters">
            <template #default="{ id }"><AppInput :id="id" v-model="address" size="sm" /></template>
          </AppFormField>
          <div class="flex flex-wrap gap-1.5">
            <AppButton
              type="submit"
              size="xs"
              color="primary"
              :disabled="!address.trim() || !!busy"
            >
              {{ busy ?? 'Connect' }}
            </AppButton>
            <AppButton size="xs" variant="outline" @click="openExternalLink(NEW_REPOSITORY_PAGE)">
              Make a new one on GitHub
            </AppButton>
            <AppButton v-if="changing" size="xs" @click="changing = false">Cancel</AppButton>
          </div>
        </form>
      </div>

      <template v-else-if="status">
        <div :class="ui.section()">
          <AppInput
            v-model="sync.message.value"
            size="sm"
            :placeholder="
              sync.ticked.value.length > 0 ? sync.suggestedMessage.value : 'What changed'
            "
            aria-label="What changed"
          />
          <AppButton
            class="mt-2 w-full"
            color="primary"
            variant="solid"
            :disabled="!!busy || (undecided.length > 0 && !allChosen)"
            data-test-id="forma-sync-now"
            @click="sync.sync()"
          >
            {{ busy ?? 'Sync' }}
          </AppButton>
          <div class="mt-1.5 grid grid-cols-3 gap-1.5">
            <AppButton
              size="xs"
              variant="outline"
              :disabled="!!busy"
              data-test-id="forma-sync-commit"
              @click="sync.commit()"
            >
              Commit
            </AppButton>
            <AppButton
              size="xs"
              variant="outline"
              :disabled="!!busy"
              data-test-id="forma-sync-pull"
              @click="sync.pull()"
            >
              Pull
            </AppButton>
            <AppButton
              size="xs"
              variant="outline"
              :disabled="!!busy || status.ahead === 0"
              data-test-id="forma-sync-push"
              @click="sync.push()"
            >
              Push
            </AppButton>
          </div>
          <p class="mt-2" :class="ui.sub()" data-test-id="forma-sync-state">
            <template v-if="upToDate">Nothing waiting to be sent.</template>
            <template v-else>
              <template v-if="status.ahead > 0">{{ status.ahead }} to push. </template>
              <template v-if="status.behind > 0">{{ status.behind }} to pull. </template>
            </template>
            Sync saves open designs, commits what is ticked, gets your team’s changes and sends
            yours.
          </p>
          <p class="mt-2 flex min-w-0 items-center gap-1.5" :class="ui.sub()">
            <Tip v-if="status.address" :text="status.address">
              <span class="min-w-0 truncate">{{ status.address }}</span>
            </Tip>
            <button
              type="button"
              class="shrink-0 cursor-pointer underline hover:text-surface"
              @click="change"
            >
              Change
            </button>
          </p>
        </div>

        <div v-if="status.files.length > 0" :class="ui.section()">
          <template
            v-for="[heading, files] in [
              ['Designs', groups.designs],
              ['Other files', groups.others]
            ] as const"
            :key="heading"
          >
            <div v-if="files.length > 0" class="mb-2">
              <div :class="ui.heading()">{{ heading }}</div>
              <label
                v-for="file in files.slice(0, FILES_SHOWN)"
                :key="file.path"
                :class="ui.file()"
                data-test-id="forma-sync-file"
              >
                <AppCheckbox
                  :model-value="sync.isTicked(file)"
                  :aria-label="file.path"
                  @update:model-value="tick(file, $event)"
                />
                <Tip :text="file.path"><span :class="ui.path()">{{ file.path }}</span></Tip>
                <span :class="ui.sub()">{{ marks[file.state] }}</span>
              </label>
              <p v-if="files.length > FILES_SHOWN" :class="ui.sub()">
                and {{ files.length - FILES_SHOWN }} more
              </p>
            </div>
          </template>
          <p v-if="ownTicked" :class="ui.sub()">Design history goes along.</p>
          <p v-if="groups.others.some((file) => file.state === 'new')" :class="ui.sub()">
            New files that are not designs stay here until you tick them.
          </p>
          <p v-if="status.moreFiles" :class="ui.sub()">
            This folder has too many changed files to list them all.
          </p>
        </div>
      </template>
    </div>
  </section>
</template>
