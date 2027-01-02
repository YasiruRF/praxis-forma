<script setup lang="ts">
import { ref, watch } from 'vue'

import { errorMessage } from '@open-pencil/std/errors'

import { addSkill, guidelinesSkill } from '@/app/ai/skills/add'
import { toast } from '@/app/shell/ui'
import AppButton from '@/components/ui/button/AppButton.vue'
import AppDialogCancel from '@/components/ui/dialog/AppDialogCancel.vue'
import AppFormDialog from '@/components/ui/dialog/AppFormDialog.vue'
import AppFormField from '@/components/ui/input/AppFormField.vue'
import AppInput from '@/components/ui/input/AppInput.vue'
import AppTextarea from '@/components/ui/input/AppTextarea.vue'

/** Guidelines in the person's own words, which the AI then follows in every design. */
const { documentPath = null } = defineProps<{
  documentPath?: string | null
}>()
const open = defineModel<boolean>('open', { default: false })

const name = ref('')
const text = ref('')
const saving = ref(false)
const error = ref<string | null>(null)
const duplicateName = ref<string | null>(null)

watch(open, (next) => {
  if (!next) return
  name.value = ''
  text.value = ''
  error.value = null
  duplicateName.value = null
})

async function save(replace = false) {
  if (!text.value.trim() || saving.value) return
  saving.value = true
  error.value = null
  duplicateName.value = null
  const skill = guidelinesSkill(name.value.trim() || 'Design guidelines', text.value)
  try {
    const added = await addSkill(skill, replace, documentPath)
    if (added.status === 'exists') {
      duplicateName.value = skill.name
      error.value = `There is already one called “${skill.name}”. Replace it to update your guidelines.`
      return
    }
    if (added.status === 'app') {
      toast.info(
        `Added “${skill.name}” for your chats. To share it, save the design in your project folder with the desktop app, then add it again.`
      )
    } else if (added.trusted) {
      toast.info(`Added “${skill.name}” to the project, for everyone who shares it.`)
    } else {
      toast.info(`Added “${skill.name}” to the project. Check it in Settings → Skills.`)
    }
    open.value = false
  } catch (failure) {
    error.value = errorMessage(failure)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <AppFormDialog
    v-model:open="open"
    heading="Design guidelines"
    description="The AI follows these in every design. Plain sentences work best."
    size="md"
    :error="error"
    @submit="save(false)"
  >
    <div class="flex flex-col gap-3" data-test-id="guidelines-form">
      <AppFormField label="Name">
        <template #default="{ id }">
          <AppInput :id="id" v-model="name" placeholder="Brand guidelines" />
        </template>
      </AppFormField>
      <AppFormField label="Guidelines">
        <template #default="{ id }">
          <AppTextarea
            :id="id"
            v-model="text"
            :rows="12"
            autofocus
            placeholder="Headlines are in Inter Bold, sentence case.
Use #E4572E for one thing in each design.
Keep the logo at least 10 mm from every edge.
Never use gradients or stock icons."
          />
        </template>
      </AppFormField>
    </div>
    <template #footer>
      <AppDialogCancel :disabled="saving">Cancel</AppDialogCancel>
      <AppButton
        v-if="duplicateName"
        type="button"
        color="primary"
        variant="solid"
        :disabled="!text.trim() || saving"
        @click="save(true)"
      >
        Replace existing
      </AppButton>
      <AppButton
        v-else
        type="submit"
        color="primary"
        variant="solid"
        :disabled="!text.trim() || saving"
      >
        Save guidelines
      </AppButton>
    </template>
  </AppFormDialog>
</template>
