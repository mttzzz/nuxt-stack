export const $fetch = (url: string) => Promise.resolve(`заглушка ${url}`)
export const useToast = () => ({ add: (): string => 'тост проекта' })
/* Nuxt also provides this name itself: the project's stub takes precedence. */
export const useRuntimeConfig = () => ({ public: { title: 'конфиг проекта' } })
