/* A plain `.ts` under app/: of its own directories it sees only shared/utils. */
export function usePrice(value: number) {
  const price = ref(formatMoney(value))
  const signIn = () => authClient.getSession()
  return { price, signIn }
}
