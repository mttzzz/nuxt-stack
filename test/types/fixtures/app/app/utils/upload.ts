import { uploadFiles } from '@mttzzz/nuxt-stack/uploads/client'

/* The write endpoint's response reaches the page with its own type. */
export const upload = async (files: File[]): Promise<string> => {
  const { count } = await uploadFiles(files, {
    ticket: (file) => $fetch('/api/uploads', { method: 'POST', body: file }),
    save: (keys) => $fetch<{ count: string }>('/api/files', { method: 'POST', body: { keys, title: 'акт' } }),
  })
  return count
}
