<script setup lang="ts">
import { ref } from 'vue'

import { guidelinesDialogOpen, guidelinesSkill } from '@/app/ai/skills/add'
import { addSkillWithFeedback } from '@/app/ai/skills/add-with-feedback'
import AppButton from '@/components/ui/button/AppButton.vue'
import AppFormDialog from '@/components/ui/dialog/AppFormDialog.vue'
import AppFormField from '@/components/ui/input/AppFormField.vue'
import AppInput from '@/components/ui/input/AppInput.vue'
import AppTextarea from '@/components/ui/input/AppTextarea.vue'

/** Guidelines in the person's own words, which the AI then follows in every design. */
const name = ref('')
const text = ref('')
const saving = ref(false)

async function save() {
  if (!text.value.trim() || saving.value) return
  saving.value = true
  try {
    const added = await addSkillWithFeedback(
      guidelinesSkill(name.value.trim() || 'Design guidelines', text.value)
    )
    // Kept when one by this name stays, so nothing typed is lost.
    if (!added) return
    guidelinesDialogOpen.value = false
    name.value = ''
    text.value = ''
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <AppFormDialog
    v-model:open="guidelinesDialogOpen"
    heading="Design guidelines"
    description="The AI follows these in every design. Plain sentences work best."
    size="md"
    @submit="save"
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
      <AppButton variant="ghost" @click="guidelinesDialogOpen = false">Cancel</AppButton>
      <AppButton type="submit" color="primary" variant="solid" :disabled="!text.trim() || saving">
        Save guidelines
      </AppButton>
    </template>
  </AppFormDialog>
</template>
