/* Чтение, каким его делают проекты: со сроком и с повтором, когда вернулась сеть. */
export function useRead<T>(url: string) {
  const read = useLazyFetch<T>(url, { retry: 0, timeout: 20_000 })
  onMounted(() =>
    addEventListener('online', () => {
      if (read.error.value) void read.refresh()
    }),
  )
  return read
}
