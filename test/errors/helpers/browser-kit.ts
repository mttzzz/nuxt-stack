/* Test page entry: ofetch and the package are bundled as in the app; failures are real, from `fault-server.ts` and the engine. */

import {
  MutationObserver,
  type MutationObserverResult,
  type QueryClient,
  QueryObserver,
  type QueryObserverResult,
} from '@tanstack/vue-query'
import { ofetch } from 'ofetch'

import { createFailureText, describeFailure, MalformedResponseError, timeoutSignal } from '../../../src/errors/index.ts'
import { createQueryClient, retryRead } from '../../../src/query/index.ts'

const failureText = createFailureText()

const after = (ms: number) => {
  const controller = new AbortController()
  setTimeout(() => controller.abort(), ms)
  return controller.signal
}

const get = (path: string, signal?: AbortSignal) => ofetch(path, { retry: 0, ...(signal && { signal }) })
const send = (path: string, method: 'POST' | 'PATCH') => ofetch(path, { method, body: { name: 'x' }, retry: 0 })

/* Deadlines and cancellations are real: what is checked is what the engine throws. */
const scenarios = {
  drop: () => get('/drop'),
  dropPost: () => send('/drop', 'POST'),
  dropPatch: () => send('/drop', 'PATCH'),
  cut: () => get('/cut'),
  truncated: async () => {
    const data: unknown = await get('/truncated')
    if (typeof data !== 'object') throw new MalformedResponseError('ожидали объект')
  },
  abortBefore: () => get('/hang', after(100)),
  abortMid: () => get('/stall', after(400)),
  timeoutMid: () => get('/stall', timeoutSignal(500)),
  abortCombined: () => get('/hang', timeoutSignal(5000, after(100))),
  timeoutSignal: () => get('/hang', timeoutSignal(300)),
  timeoutOption: () => ofetch('/hang', { retry: 0, timeout: 300 }),
  timeoutCombined: () => get('/hang', timeoutSignal(300, new AbortController().signal)),
  gateway: () => get('/gateway'),
  gatewayPost: () => send('/gateway', 'POST'),
  ownRefusal: () => send('/own', 'POST'),
  plain401: () => get('/plain401'),
  betterAuth: () => send('/better-auth', 'POST'),
  issues: () => send('/issues', 'POST'),
  serverError: () => get('/server'),
}

export type Scenario = keyof typeof scenarios

export interface Observed {
  /* What the engine threw. */
  thrown: string
  cause?: string
  kind: string
  status?: number
  code?: string
  text?: string
  unknown: boolean
  shown?: string
}

async function observe(scenario: Scenario): Promise<Observed | undefined> {
  try {
    await scenarios[scenario]()
    return undefined
  } catch (thrown) {
    const error = thrown instanceof Error ? thrown : new Error(String(thrown))
    const { kind, status, code, text, isOutcomeUnknown } = describeFailure(error)
    const shown = failureText(error, { fallback: 'Не получилось' })
    return {
      thrown: error.name,
      ...(error.cause instanceof Error && { cause: error.cause.name }),
      kind,
      ...(status !== undefined && { status }),
      ...(code !== undefined && { code }),
      ...(text !== undefined && { text }),
      unknown: isOutcomeUnknown,
      ...(shown !== undefined && { shown }),
    }
  }
}

/* The application's query client: the test reads its state. */
let client: QueryClient
const reads = new Map<string, { getCurrentResult: () => QueryObserverResult }>()
const writes = new Map<string, { getCurrentResult: () => MutationObserverResult }>()

const query = {
  start(staleTime: number) {
    client?.unmount()
    client?.clear()
    reads.clear()
    writes.clear()
    client = createQueryClient({ staleTime, refetchOnReturn: false })
    client.mount()
  },
  read(path: string) {
    const observer = new QueryObserver(client, { queryKey: [path], queryFn: () => get(path) })
    observer.subscribe(() => {})
    reads.set(path, observer)
  },
  write(path: string) {
    const observer = new MutationObserver(client, { mutationFn: () => send(path, 'POST') })
    writes.set(path, observer)
    observer.mutate().catch(() => {})
  },
  readState(path: string) {
    const { status, fetchStatus, data, error, errorUpdateCount } = reads.get(path)!.getCurrentResult()
    const failure = error ? describeFailure(error) : undefined
    return { status, fetchStatus, data, errorUpdateCount, kind: failure?.kind, offline: failure?.offline }
  },
  writeState(path: string) {
    const { status, isPaused, error } = writes.get(path)!.getCurrentResult()
    return { status, isPaused, kind: error ? describeFailure(error).kind : undefined }
  },
}

/* A read that bypasses vue-query: the first attempt is cut off, the next one succeeds. */
const retried = { attempts: 0, failed: 0, result: undefined as unknown }

function retry() {
  Object.assign(retried, { attempts: 0, failed: 0, result: undefined })
  void retryRead(async () => {
    retried.attempts += 1
    try {
      return await get(retried.attempts === 1 ? '/drop' : '/data')
    } catch (error) {
      retried.failed += 1
      throw error
    }
  }).then((result) => (retried.result = result))
}

export const kit = { observe, query, retry, retried }

Object.assign(globalThis, { kit })
