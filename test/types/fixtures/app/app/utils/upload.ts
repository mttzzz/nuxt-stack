import { uploadFiles } from '@mttzzz/nuxt-stack/uploads/client'

/* Ответ ручки записи доходит до страницы со своим типом. */
export const upload = async (files: File[]): Promise<string> => {
  const { count } = await uploadFiles(files, {
    ticket: (file) => $fetch('/api/uploads', { method: 'POST', body: file }),
    save: (keys) => $fetch<{ count: string }>('/api/files', { method: 'POST', body: { keys, title: 'акт' } }),
  })
  return count
}
