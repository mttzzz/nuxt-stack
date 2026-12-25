import type { Event, Mechanism, StackFrame } from '@sentry/core'

/* ЗАМЕЧЕННОЕ ВО ВКЛАДКЕ. Всё, о чём она сообщает в Sentry, проходит здесь: до загрузки SDK его копит ../plugin.client.ts, потом принимает
   ../sdk.client.ts. Из `@sentry` ни в этом модуле, ни у тех, кто в него пишет, нет ничего: они едут в первом файле страницы. */

export interface Problem {
  level: 'warning' | 'error'
  /** Кто поймал — именами самого SDK. Нет — сообщил код приложения. */
  mechanism?: Mechanism
  /** Брошенное; у строки логгера и консоли — ошибка среди аргументов, если она там есть. */
  thrown?: unknown
  /** Место, названное окном: у брошенного не-исключения своего стека нет. */
  frame?: StackFrame
  line?: Line
}

export interface Line {
  /** Нет — писали мимо логгера. */
  tag?: string
  message: string
  args: unknown[]
  /** Ошибка, чей стек начинается с того, кто написал. */
  site: Error
}

export interface Noticed extends Problem {
  /** То же готовым событием, на случай если SDK не придёт. Время и адрес в нём — той минуты, когда заметили: пока SDK грузится, человек
   *  успеет перейти на другую страницу. */
  event: Event & { timestamp: number; request: { url: string } }
}

interface Outlet {
  /** Нет — Sentry здесь молчит: dev, тестовый стенд, отключённый маршрут. */
  take?: (problem: Problem) => void
  /** Печатает мимо тех, кто слушает консоль: о строке логгера уже сообщил он сам. */
  print: (method: 'warn' | 'error', args: unknown[]) => void
}

export const outlet: Outlet = {
  print(method, args) {
    console[method](...args)
  },
}
