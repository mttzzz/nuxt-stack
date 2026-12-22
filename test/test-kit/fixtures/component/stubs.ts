export const $fetch = (url: string) => Promise.resolve(`заглушка ${url}`)
export const useToast = () => ({ add: (): string => 'тост проекта' })
/* Это имя Nuxt подставляет и сам: заглушка проекта главнее. */
export const useRuntimeConfig = () => ({ public: { title: 'конфиг проекта' } })
