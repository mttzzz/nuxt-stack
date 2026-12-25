/* A process that shuts down following the scenario from its argument (shutdown.test.ts): `process.exit` and
   the shutdown flag are per process. It prints its readiness for the signal and every step to stdout. */
import { trackBackgroundWork, trackRequest } from '../../../src/server/requests.ts'
import { defineGracefulShutdown, installDefaultShutdown, type ShutdownStep } from '../../../src/server/shutdown.ts'

export interface Scenario {
  /** Who attached the signal handlers, in order: the package plugin, the package entry, the project itself. By default only the plugin. */
  handlers?: ('plugin' | 'default' | 'own')[]
  requestsTimeoutMs?: number
  /** An in-flight request that will never finish. */
  hangingRequest?: boolean
  /** After-response work that will never finish. */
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
/* No Nitro schedules here: the built server checks them (build.test.ts). */
const nitroApp = { hooks: { callHook: () => {} } }
const install = {
  plugin: () => Reflect.apply(plugin, undefined, [nitroApp]),
  default: () => Reflect.apply(installDefaultShutdown, undefined, [nitroApp.hooks]),
  /* A project drain during which the signal repeated: the `once` handler is already removed by then. */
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
/* Without an open handle the process would exit on its own. */
setInterval(() => {}, 1_000)
process.stdout.write('ready\n')
