<script setup lang="ts">
import { computed, ref, shallowRef, useId, watch } from 'vue'

import { checkForPrint, POINTS_PER_MM } from '@open-pencil/core/io/formats/pdf/print'
import type { PrintProblem } from '@open-pencil/core/io/formats/pdf/print'
import type { SceneNode } from '@open-pencil/scene-graph'
import { errorMessage } from '@open-pencil/std/errors'

import { useEditorStore } from '@/app/editor/active-store'
import { printDialogOpen } from '@/app/print/dialog'
import { framesToPrint, printToPDF, type PrintColour } from '@/app/print/export'
import { toast } from '@/app/shell/ui'
import AppButton from '@/components/ui/button/AppButton.vue'
import AppDialogBody from '@/components/ui/dialog/AppDialogBody.vue'
import AppDialogFooter from '@/components/ui/dialog/AppDialogFooter.vue'
import AppDialogHeader from '@/components/ui/dialog/AppDialogHeader.vue'
import AppDialogRoot from '@/components/ui/dialog/AppDialogRoot.vue'
import AppSelect from '@/components/ui/select/AppSelect.vue'
import AppCheckbox from '@/components/ui/toggle/AppCheckbox.vue'

/** Exports frames as a PDF for a print shop, after checking for what commonly goes wrong. */
const store = useEditorStore()
const id = useId()

const bleed = ref('3')
const marks = ref(true)
const colour = ref<PrintColour>('coated')
const custom = shallowRef<File | null>(null)
const busy = ref(false)
const frames = shallowRef<SceneNode[]>([])
const problems = shallowRef<PrintProblem[]>([])

const colours: { value: PrintColour; label: string }[] = [
  { value: 'coated', label: 'CMYK, coated paper (FOGRA39)' },
  { value: 'uncoated', label: 'CMYK, uncoated paper (FOGRA47)' },
  { value: 'custom', label: 'CMYK, my printer’s profile' },
  { value: 'rgb', label: 'RGB, for the printer to convert' }
]
const bleeds = ['0', '2', '3', '5'].map((value) => ({
  value,
  label: value === '0' ? 'None' : `${value} mm`
}))

watch([printDialogOpen, bleed], ([open]) => {
  if (!open) return
  frames.value = framesToPrint(store)
  const ids = frames.value.map((frame) => frame.id)
  problems.value = checkForPrint(store.graph, ids, Number(bleed.value))
})

const sizes = computed(() => {
  const mm = (points: number) => Math.round(points / POINTS_PER_MM)
  const all = new Set(frames.value.map((frame) => `${mm(frame.width)} × ${mm(frame.height)} mm`))
  return [...all].slice(0, 3).join(', ')
})

function pickProfile(event: Event) {
  custom.value = (event.target as HTMLInputElement).files?.[0] ?? null
}

function show(problem: PrintProblem) {
  store.select([problem.id])
  store.zoomToSelection()
  printDialogOpen.value = false
}

async function run() {
  busy.value = true
  try {
    const result = await printToPDF(store, {
      frames: frames.value,
      bleed: Number(bleed.value),
      marks: marks.value,
      colour: colour.value,
      custom: custom.value
    })
    if (!result) return
    printDialogOpen.value = false
    const left = result.inks?.leftInRGB ?? []
    if (left.length > 0) {
      toast.warning(`The PDF was saved, but ${[...new Set(left)].join(' and ')} stayed in RGB.`)
    } else toast.info('The print PDF was saved.')
  } catch (error) {
    toast.error(errorMessage(error))
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <AppDialogRoot v-model:open="printDialogOpen" size="md">
    <AppDialogHeader
      heading="Export for print"
      :description="
        frames.length === 0
          ? 'This page has no frame. Put the artwork in a frame the size of the finished piece.'
          : `${frames.length} ${frames.length === 1 ? 'page' : 'pages'}, ${sizes} once cut`
      "
    />
    <AppDialogBody>
      <div class="flex flex-col gap-3 text-xs" data-test-id="forma-print">
        <div>
          <div class="mb-1 text-muted">Colour</div>
          <AppSelect v-model="colour" label="Colour" :options="colours" />
        </div>
        <label v-if="colour === 'custom'" class="block">
          <span class="mb-1 block text-muted">Profile (.icc or .icm)</span>
          <input type="file" accept=".icc,.icm" @change="pickProfile" />
        </label>
        <div>
          <div class="mb-1 text-muted">Bleed</div>
          <AppSelect v-model="bleed" label="Bleed" :options="bleeds" />
        </div>
        <label :for="id" class="flex items-center gap-2">
          <AppCheckbox :id="id" v-model="marks" aria-label="Crop marks" />
          Crop marks
        </label>
        <div v-if="problems.length > 0" data-test-id="forma-print-problems">
          <div class="mb-1 font-semibold">{{ problems.length }} to check before printing</div>
          <div class="max-h-48 overflow-y-auto rounded-md border border-border">
            <button
              v-for="(problem, index) in problems.slice(0, 50)"
              :key="index"
              type="button"
              class="block w-full cursor-pointer border-b border-border px-2 py-1.5 text-start last:border-0 hover:bg-hover"
              @click="show(problem)"
            >
              <span class="font-medium">{{ problem.name }}</span>
              <span class="block text-muted">{{ problem.message }}</span>
            </button>
          </div>
        </div>
      </div>
    </AppDialogBody>
    <AppDialogFooter>
      <AppButton variant="ghost" @click="printDialogOpen = false">Cancel</AppButton>
      <AppButton
        color="primary"
        variant="solid"
        :disabled="busy || frames.length === 0"
        data-test-id="forma-print-save"
        @click="run"
      >
        {{ busy ? 'Making the PDF…' : 'Save PDF' }}
      </AppButton>
    </AppDialogFooter>
  </AppDialogRoot>
</template>
