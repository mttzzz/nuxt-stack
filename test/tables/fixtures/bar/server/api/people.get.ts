import { defineHandler, getQuery } from 'nuxt/server'

/* The project's select endpoint: search, the first `limit`, and names by `selectedIds`. */
const PEOPLE = [
  'Анна Ковалёва',
  'Игорь Петров',
  'Мария Лис',
  'Олег Сидоров',
  'Пётр Волков',
  'Светлана Орлова',
  'Юрий Зайцев',
].map((label, index) => ({ value: index + 1, label }))

export default defineHandler((event) => {
  const { search = '', selectedIds, limit = '100' } = getQuery<Record<string, string>>(event)
  if (selectedIds !== undefined) {
    const wanted = new Set(selectedIds.split(','))
    return PEOPLE.filter(({ value }) => wanted.has(String(value)))
  }
  const needle = search.toLowerCase()
  return PEOPLE.filter(({ label }) => label.toLowerCase().includes(needle)).slice(0, Number(limit))
})
