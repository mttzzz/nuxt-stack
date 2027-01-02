/* Toasts as a project may have them: as wide as their words, and those in the face of code. */
export default defineAppConfig({
  ui: {
    toast: {
      slots: {
        root: 'w-fit max-w-full mx-auto py-2 items-center',
        description: 'font-mono text-xs',
        actions: 'self-center',
      },
    },
  },
})
