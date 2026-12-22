import { expect, jest, test } from 'bun:test'

import { createApp, nextTick } from 'vue'

import Ticker from '../app/components/Ticker.vue'

test('таймеры компонента настоящие, и поддельные их берут', async () => {
  jest.useFakeTimers()
  const host = document.createElement('div')
  const app = createApp(Ticker)
  try {
    app.mount(host)
    jest.advanceTimersByTime(3000)
    await nextTick()
    expect(host.textContent).toBe('3 простой')
  } finally {
    app.unmount()
    jest.useRealTimers()
  }
})
