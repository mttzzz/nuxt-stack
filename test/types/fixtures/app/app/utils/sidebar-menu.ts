import SidebarMenu from '@mttzzz/nuxt-stack/sidebar/menu'

/* A project's items have fields of its own, and are its own interface. */
interface Entry {
  label: string
  icon: string
  to?: string
  value: string
  roles?: ('admin' | 'user')[]
  badge?: number | string | { label: string; color: 'error' | 'warning'; variant: 'solid' | 'subtle' }
  claimBadges?: { newCount: number }
  defaultOpen?: boolean
  children?: Entry[]
}

export function menus(items: Entry[], collapsed: boolean | undefined): unknown[] {
  return [
    SidebarMenu({ items, collapsed }),
    SidebarMenu({ items: [items, items], color: 'neutral', variant: 'pill' }),
    SidebarMenu({ items, 'onUpdate:modelValue': (opened) => opened?.join() }),
    // @ts-expect-error -- a badge is a number, a string or the props of `UBadge`
    SidebarMenu({ items: [{ label: 'Заявки', badge: true }] }),
    // @ts-expect-error -- the menu is vertical
    SidebarMenu({ items, orientation: 'horizontal' }),
  ]
}
