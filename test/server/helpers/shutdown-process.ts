/* Процесс, который выключается по сценарию из аргумента (shutdown.test.ts): `process.exit` и признак выключения — на процесс.
   Готовность к сигналу и каждый шаг он печатает в stdout. */
import { trackBackgroundWork, trackRequest } from '../../../src/server/requests.ts'
import { defineGracefulShutdown, installDefaultShutdown, type ShutdownStep } from '../../../src/server/shutdown.ts'

export interface Scenario {
  /** Кто подключил обработчики сигнала, по порядку: плагин пакета, вход пакета, сам проект. По умолчанию — один плагин. */
  handlers?: ('plugin' | 'default' | 'own')[]
  requestsTimeoutMs?: number
  /** Запрос в работе, который не завершится никогда. */
  hangingRequest?: boolean
  /** Работа после ответа, которая не завершится никогда. */
  hangingWork?: boolean
  drain?: StepScenario[]
  close?: StepScenario[]
}

interface StepScenario {
  name: string
  timeoutMs: number
  outcome: 'ok' | 'hang' | 'fail'
}

const scenario: Scenario = JSON.parse(process.argv[2] ?? '{}')

function step({ name, timeoutMs, outcome }: StepScenario): ShutdownStep {
  return {
    name,
    timeoutMs,
    async close() {
      if (outcome === 'hang') await Promise.withResolvers<void>().promise
      if (outcome === 'fail') throw new Error(`${name} сломан`)
      process.stdout.write(`step ${name}\n`)
    },
  }
}

const { plugin } = defineGracefulShutdown({
  ...scenario,
  drain: scenario.drain?.map(step) ?? [],
  close: scenario.close?.map(step) ?? [],
})
/* Расписаний Nitro здесь нет: их проверяет собранный сервер (build.test.ts). */
const nitroApp = { hooks: { callHook: () => {} } }
const install = {
  plugin: () => Reflect.apply(plugin, undefined, [nitroApp]),
  default: () => Reflect.apply(installDefaultShutdown, undefined, [nitroApp.hooks]),
  /* Дренаж проекта, посреди которого сигнал повторился: обработчик `once` к этому времени уже снят. */
  own: () =>
    process.once('SIGTERM', () => {
      process.kill(process.pid, 'SIGTERM')
      setTimeout(() => {
        process.stdout.write('step own\n')
        process.exit(7)
      }, 200)
    }),
}
for (const handler of scenario.handlers ?? ['plugin']) install[handler]()

if (scenario.hangingRequest === true) void trackRequest(() => Promise.withResolvers<Response>().promise)
if (scenario.hangingWork === true) trackBackgroundWork(() => Promise.withResolvers<void>().promise)
/* Без открытого дела процесс вышел бы сам. */
setInterval(() => {}, 1_000)
process.stdout.write('ready\n')
