/* Обычный `.ts` под app/: из своих каталогов видит только shared/utils. */
export function usePrice(value: number) {
  const price = ref(formatMoney(value))
  const signIn = () => authClient.getSession()
  return { price, signIn }
}
