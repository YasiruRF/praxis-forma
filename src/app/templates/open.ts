import { errorMessage } from '@open-pencil/std/errors'
import { randomHex } from '@open-pencil/std/random'

import { toast } from '@/app/shell/ui'
import { openFileInNewTab } from '@/app/tabs/open/file'

/** The designs that ship with the app, by file name in `public/templates`. */
export const TEMPLATES = [
  { id: 'event-poster-a3', label: 'Event Poster, A3' },
  { id: 'flyer-a5', label: 'Flyer, A5' },
  { id: 'business-card', label: 'Business Card' },
  { id: 'instagram-carousel', label: 'Instagram Carousel' },
  { id: 'slides', label: 'Slides' }
] as const

/** Opens a template as a new document, which has an id and so a history of its own. */
export async function openTemplate({ id, label }: (typeof TEMPLATES)[number]): Promise<void> {
  try {
    const response = await fetch(`${import.meta.env.BASE_URL}templates/${id}.forma`)
    if (!response.ok) throw new Error(`The template could not be loaded (${response.status})`)
    // The first id in the file is the document's.
    const text = (await response.text()).replace(/"id":"[^"]*"/, `"id":"${randomHex(12)}"`)
    await openFileInNewTab(new File([text], `${label.split(',')[0]}.forma`), { untitled: true })
  } catch (error) {
    toast.error(errorMessage(error))
  }
}
