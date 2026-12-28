/** What `/metrics` says: the sum of the lines of this name that have all these labels, `0` when there is none. */
export async function scrape(url: string) {
  const text = await (await fetch(`${url}/metrics`)).text()
  const lines = text.split('\n').flatMap((line) => {
    const {
      name = '',
      labels = '',
      value,
    } = /^(?<name>\w+)(?:\{(?<labels>.*)\})? (?<value>\S+)$/u.exec(line)?.groups ?? {}
    return value === undefined ? [] : [{ name, labels: `,${labels},`, value: Number(value) }]
  })
  return Object.assign(
    (name: string, labels: Readonly<Record<string, string>> = {}): number =>
      lines
        .filter(
          (line) =>
            line.name === name &&
            Object.entries(labels).every(([key, said]) => line.labels.includes(`,${key}="${said}",`)),
        )
        .reduce((sum, { value }) => sum + value, 0),
    { text, lines },
  )
}
