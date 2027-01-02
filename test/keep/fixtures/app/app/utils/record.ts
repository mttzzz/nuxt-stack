/* The server of the fixture: a record that outlives a reload, what was sent to it, and an answer that takes its time. */

export interface Client {
  id: number
  name: string
  phone: string
  owner: number
  price: number
  salary: string
  apiKey: string
  note: string
  updatedAt: string
}

const FIRST: Client = {
  id: 1,
  name: 'Анна',
  phone: '100',
  owner: 1,
  price: 100,
  salary: '5000',
  apiKey: '',
  note: '',
  updatedAt: '2027-01-01T00:00:01.000Z',
}

export const PEOPLE = [
  { label: 'Анна', value: 1 },
  { label: 'Борис', value: 2 },
  { label: 'Вера', value: 3 },
]

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export async function readClient(): Promise<Client> {
  await wait(150)
  return { ...FIRST, ...JSON.parse(localStorage.getItem('client') ?? '{}') }
}

export async function writeClient(changes: object): Promise<Client> {
  const sent = JSON.parse(localStorage.getItem('sent') ?? '[]')
  localStorage.setItem('sent', JSON.stringify([...sent, changes]))
  await $fetch('/api/save', { method: 'POST', body: changes })
  const row = { ...(await readClient()), ...changes, updatedAt: new Date().toISOString() }
  localStorage.setItem('client', JSON.stringify(row))
  return row
}
