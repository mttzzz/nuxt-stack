/* Клиент, который соединения не закрывает. Обычным процессом: `bun test` вышел бы сам, что бы после набора ни висело. */
import { connect } from 'node:net'

import { type Answer, drip, SILENCE, tear, visit } from '../../../src/test/bad-service/server.ts'

const healthy = () => Response.json({ id: 7 })
const answers: Record<string, Answer> = { молчит: SILENCE, цедит: drip(healthy), 'рвёт ответ': tear(healthy) }

const { outcome, requests } = await visit(
  (baseUrl) => {
    const { hostname, port } = new URL(baseUrl)
    connect(Number(port), hostname).write('GET /items/7 HTTP/1.1\r\nhost: example.com\r\n\r\n')
    return Promise.withResolvers<never>().promise
  },
  answers[process.argv[2] ?? '']!,
  300,
)
console.log(`${outcome === undefined ? 'клиент всё ещё ждёт' : 'клиент ответил'}: ${requests[0]?.target}`)
