import { type App, type Component, createApp } from 'vue'

export function render(component: Component, props: Record<string, unknown> = {}, setup?: (app: App) => void): string {
  const host = document.createElement('div')
  document.body.append(host)
  const app = createApp(component, props)
  setup?.(app)
  app.mount(host)
  const text = (host.textContent ?? '').replaceAll(/\s+/g, ' ').trim()
  app.unmount()
  host.remove()
  return text
}

/** Разметка без служебных комментариев Vue. */
export function mount(component: Component, setup?: (app: App) => void): string {
  const host = document.createElement('div')
  const app = createApp(component)
  setup?.(app)
  app.mount(host)
  const html = host.innerHTML.replaceAll(/<!--.*?-->/g, '')
  app.unmount()
  return html
}
