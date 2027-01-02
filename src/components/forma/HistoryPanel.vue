<script setup lang="ts">
import {
  describeChanges,
  groupHistory,
  unitWords,
  type DescribedChange,
  type HistoryGroup,
  type RevertPlan
} from '@praxis/forma'
import { tv } from 'tailwind-variants'
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, useTemplateRef, watch } from 'vue'

import { errorMessage } from '@open-pencil/std/errors'

import { useEditorStore } from '@/app/editor/active-store'
import { groupPictures } from '@/app/forma/picture'
import { useDateFormat } from '@/app/i18n/date'
import { toast } from '@/app/shell/ui'
import AppButton from '@/components/ui/button/AppButton.vue'
import IconButton from '@/components/ui/button/IconButton.vue'
import AppInput from '@/components/ui/input/AppInput.vue'
import PanelHeader from '@/components/ui/panel/PanelHeader.vue'
import theme from '@/theme/forma'

/**
 * The document's history in the right sidebar: who changed what, newest first. One request to an
 * agent is one entry, which can be taken back on its own whatever was done since.
 */
const store = useEditorStore()
const ui = tv(theme)()
const dates = useDateFormat()
const PAGE = 100
const CHANGES_SHOWN = 12

const limit = ref(PAGE)
const groups = computed(() => {
  void store.forma.revision.value
  return groupHistory(store.forma.history.value?.all ?? [])
})
const shown = computed(() => groups.value.slice(0, limit.value))
const conflicts = computed(() => store.forma.conflicts.value)

const openId = ref<string | null>(null)
const changes = shallowRef<DescribedChange[]>([])
const pictures = shallowRef<ReturnType<typeof groupPictures>>(null)
const plan = shallowRef<{ group: HistoryGroup; plan: RevertPlan } | null>(null)
const busy = ref(false)

const idsOf = (group: HistoryGroup) => new Set(group.entries.map(({ id }) => id))

function dropPictures() {
  for (const url of [pictures.value?.before, pictures.value?.after]) {
    if (url) URL.revokeObjectURL(url)
  }
  pictures.value = null
}
onBeforeUnmount(dropPictures)

// Revoke thumbnails if the active history graph changes or an edit re-ids the expanded group.
watch(
  () => store.forma.history.value,
  () => {
    openId.value = null
    plan.value = null
    dropPictures()
  }
)
watch(groups, (next) => {
  if (openId.value && !next.some((group) => group.id === openId.value)) {
    openId.value = null
    plan.value = null
    dropPictures()
  }
})

function toggle(group: HistoryGroup) {
  dropPictures()
  plan.value = null
  if (openId.value === group.id) {
    openId.value = null
    return
  }
  openId.value = group.id
  changes.value = store.forma.describe(idsOf(group))
  // A picture is an aid: a version that cannot be drawn still lists its changes.
  try {
    pictures.value = groupPictures(store, group)
  } catch (error) {
    console.warn('[Forma] Could not draw a version:', error)
  }
}

function askUndo(group: HistoryGroup) {
  const next = store.forma.planUndo(idsOf(group))
  if (next.changes.length === 0) {
    toast.info('Everything in this step was changed again later, so there is nothing to undo.')
    return
  }
  plan.value = { group, plan: next }
}

async function run(action: () => Promise<unknown>) {
  if (busy.value) return
  busy.value = true
  try {
    await action()
    openId.value = null
    plan.value = null
    dropPictures()
  } catch (error) {
    toast.error(errorMessage(error))
  } finally {
    busy.value = false
  }
}

const undo = (group: HistoryGroup) => run(() => store.forma.undoEntries(idsOf(group), group.title))
const restore = (group: HistoryGroup) => run(() => store.forma.restore(group.id, group.title))

function layerName(e: string) {
  if (e === 'doc') return 'Document'
  const name = store.forma.history.value?.current.get(e)?.name
  return typeof name === 'string' && name ? name : 'A removed layer'
}

function changeText({ name, what, from, to }: DescribedChange) {
  const said = to === undefined ? '' : ` ${from ?? 'default'} → ${to}`
  return `${name}: ${what}${said}`
}

function show(e: string) {
  const id = e.slice(2)
  if (!e.startsWith('n:') || !store.graph.getNode(id)) return
  const page = store.graph.closest(id, (node) => node.type === 'CANVAS')
  const select = () => store.select([id])
  if (page && page.id !== store.state.currentPageId) void store.switchPage(page.id).then(select)
  else select()
}

const conflictText = {
  'both-changed': 'Changed here and outside.',
  'removed-theirs': 'Removed outside, but changed here.',
  'removed-ours': 'Removed here, but changed outside.',
  'move-loop': 'Moved inside itself by the outside edit.',
  locked: 'Locked here, but changed outside.'
}

const wanted = (conflict: (typeof conflicts.value)[number]) => {
  const [said] = describeChanges(
    conflict.theirs.map((change, index) => ({ ...change, from: conflict.ours[index]?.to })),
    store.forma.history.value?.current
  )
  return said?.from !== undefined ? `Yours: ${said.from}. Outside: ${said.to ?? 'default'}.` : ''
}

const name = ref('')
const nameField = useTemplateRef<HTMLElement>('nameField')
watch(
  () => store.forma.naming.value,
  async (naming) => {
    if (!naming) return
    await nextTick()
    nameField.value?.querySelector('input')?.focus()
  },
  { immediate: true }
)
function saveName() {
  const text = name.value.trim()
  if (text) store.forma.checkpoint(text)
  name.value = ''
  store.forma.naming.value = false
}
</script>

<template>
  <section :class="ui.panel()" aria-label="History" data-test-id="forma-history">
    <PanelHeader>
      <template #icon><icon-lucide-history class="size-3.5" /></template>
      History
      <template #actions>
        <IconButton
          v-if="store.forma.recording.value"
          label="Name this version"
          data-test-id="forma-name-version"
          @click="store.forma.naming.value = !store.forma.naming.value"
        >
          <icon-lucide-bookmark-plus class="size-3.5" />
        </IconButton>
        <IconButton label="Close" @click="store.forma.panelOpen.value = false">
          <icon-lucide-x class="size-3.5" />
        </IconButton>
      </template>
    </PanelHeader>

    <form
      v-if="store.forma.naming.value && store.forma.recording.value"
      ref="nameField"
      :class="ui.section()"
      @submit.prevent="saveName"
    >
      <AppInput
        v-model="name"
        placeholder="Name, such as “Sent to print”"
        aria-label="Version name"
      />
      <div :class="ui.buttons()">
        <AppButton type="submit" color="primary" size="xs" :disabled="!name.trim()">
          Save version
        </AppButton>
        <AppButton size="xs" @click="store.forma.naming.value = false">Cancel</AppButton>
      </div>
    </form>

    <p v-if="!store.forma.recording.value" :class="ui.status()">
      History is kept for .forma files. Use File → Save As and choose Praxis Forma to start one for
      this document.
    </p>

    <div v-else :class="ui.list()">
      <div v-if="conflicts.length > 0" :class="ui.section()" data-test-id="forma-conflicts">
        <div :class="ui.heading()">
          <icon-lucide-git-merge class="size-3.5" />
          {{ conflicts.length }} to decide
        </div>
        <p :class="ui.sub()">Your version was kept in each case.</p>
        <div v-for="conflict in conflicts" :key="conflict.id" :class="ui.card()">
          <button type="button" :class="ui.change()" @click="show(conflict.e)">
            {{ layerName(conflict.e)
            }}<template v-if="conflict.unit !== '*'">: {{ unitWords(conflict.unit) }}</template>
          </button>
          <p :class="ui.sub()">{{ conflictText[conflict.kind] }} {{ wanted(conflict) }}</p>
          <div :class="ui.buttons()">
            <AppButton
              size="xs"
              color="primary"
              :disabled="busy"
              @click="store.forma.dismissConflict(conflict.id)"
            >
              Keep mine
            </AppButton>
            <AppButton
              size="xs"
              variant="outline"
              :disabled="busy"
              @click="run(() => store.forma.takeTheirs(conflict.id))"
            >
              Use theirs
            </AppButton>
          </div>
        </div>
      </div>

      <p v-if="groups.length === 0" :class="ui.status()">
        Nothing yet. Every edit you or an agent makes is listed here.
      </p>

      <template v-for="(group, index) in shown" :key="group.entries[0].id">
        <button
          type="button"
          :class="ui.row()"
          :aria-expanded="openId === group.id"
          data-test-id="forma-history-entry"
          :data-kind="group.kind"
          @click="toggle(group)"
        >
          <span :class="ui.marker()" :data-kind="group.kind">
            <icon-lucide-sparkles v-if="group.kind === 'agent'" class="size-3.5" />
            <icon-lucide-bookmark v-else-if="group.kind === 'checkpoint'" class="size-3.5" />
            <icon-lucide-file-input v-else-if="group.kind === 'outside'" class="size-3.5" />
            <icon-lucide-git-merge v-else-if="group.kind === 'system'" class="size-3.5" />
            <icon-lucide-pencil v-else class="size-3.5" />
          </span>
          <span class="min-w-0">
            <span class="block" :class="ui.title()">{{ group.title }}</span>
            <span :class="ui.sub()">{{ group.who }}</span>
          </span>
          <span :class="ui.sub()">{{ dates.timeOrDay(group.at) }}</span>
        </button>

        <div v-if="openId === group.id" :class="ui.detail()">
          <div v-if="pictures?.before || pictures?.after" :class="ui.pictures()">
            <figure v-for="side in ['before', 'after'] as const" :key="side">
              <div :class="ui.picture()">
                <img
                  v-if="pictures[side]"
                  :src="pictures[side]"
                  alt=""
                  class="max-h-full max-w-full"
                />
              </div>
              <figcaption :class="ui.sub()">
                {{ side === 'before' ? 'Before' : 'After' }}
              </figcaption>
            </figure>
          </div>
          <button
            v-for="(change, at) in changes.slice(0, CHANGES_SHOWN)"
            :key="at"
            type="button"
            :class="ui.change()"
            @click="show(change.e)"
          >
            {{ changeText(change) }}
          </button>
          <p v-if="changes.length > CHANGES_SHOWN" :class="ui.sub()">
            and {{ changes.length - CHANGES_SHOWN }} more
          </p>

          <div
            v-if="plan?.group.id === group.id"
            :class="ui.card()"
            data-test-id="forma-undo-preview"
          >
            <p>
              This takes back {{ plan.plan.changes.length }}
              {{ plan.plan.changes.length === 1 ? 'change' : 'changes' }}.
              <template v-if="plan.plan.kept.length > 0">
                {{ plan.plan.kept.length }} edited later will stay as they are now:
                {{
                  [...new Set(plan.plan.kept.map((item) => layerName(item.e)))]
                    .slice(0, 4)
                    .join(', ')
                }}.
              </template>
              <template v-else>Nothing done later is affected.</template>
            </p>
            <div :class="ui.buttons()">
              <AppButton
                size="xs"
                color="primary"
                :disabled="busy"
                data-test-id="forma-undo-confirm"
                @click="undo(group)"
              >
                Undo it
              </AppButton>
              <AppButton size="xs" @click="plan = null">Cancel</AppButton>
            </div>
          </div>
          <div v-else :class="ui.buttons()">
            <AppButton
              v-if="group.kind !== 'checkpoint'"
              size="xs"
              variant="outline"
              :disabled="busy"
              data-test-id="forma-undo-this"
              @click="askUndo(group)"
            >
              Undo only this
            </AppButton>
            <AppButton
              v-if="index > 0"
              size="xs"
              variant="outline"
              :disabled="busy"
              data-test-id="forma-restore"
              @click="restore(group)"
            >
              Go back to here
            </AppButton>
          </div>
        </div>
      </template>

      <div v-if="groups.length > limit" class="flex justify-center py-2">
        <AppButton size="xs" @click="limit += PAGE">Show older</AppButton>
      </div>
    </div>
  </section>
</template>
