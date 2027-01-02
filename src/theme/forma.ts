import { focusStyles } from '@open-pencil/theme'

/** The history panel and the lock section. */
export default {
  slots: {
    panel: 'flex min-h-0 flex-1 flex-col',
    list: 'min-h-0 flex-1 overflow-y-auto py-1',
    section: 'border-b border-border px-3 py-2.5 text-xs',
    heading: 'mb-1.5 flex items-center gap-1.5 font-semibold text-surface',
    card: 'mt-2 rounded-md border border-border bg-panel-field p-2',
    row: `grid w-full cursor-pointer grid-cols-[1.25rem_minmax(0,1fr)_auto] items-start gap-x-1.5 rounded-md px-2 py-1.5 text-start text-xs hover:bg-hover focus-visible:bg-hover ${focusStyles.ring}`,
    marker: 'mt-0.5 flex justify-center text-muted data-[kind=agent]:text-accent',
    title: 'min-w-0 truncate font-medium text-surface',
    sub: 'text-2xs text-muted',
    detail: 'mb-1 ms-6 border-s border-border ps-3 pe-2 pb-2 text-xs',
    change: `block w-full cursor-pointer truncate rounded px-1 py-0.5 text-start text-2xs text-surface/80 hover:bg-hover focus-visible:bg-hover ${focusStyles.ring}`,
    buttons: 'mt-2 flex flex-wrap gap-1.5',
    pictures: 'my-1.5 grid grid-cols-2 gap-1.5',
    picture:
      'flex h-24 items-center justify-center overflow-hidden rounded border border-border bg-canvas p-1',
    form: 'flex flex-col gap-2.5',
    file: 'flex min-w-0 items-center gap-2 py-0.5',
    path: 'min-w-0 flex-1 truncate',
    status: 'px-4 py-3 text-xs text-muted'
  }
} as const
