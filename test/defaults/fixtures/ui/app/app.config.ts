/* The project's own theme in the same places as the stock one: both must apply, and in a conflict this one wins. */
export default defineAppConfig({
  ui: {
    tooltip: { slots: { content: 'ring-2' } },
    select: { slots: { content: 'ring-2' } },
    selectMenu: { slots: { content: 'max-w-80' } },
    dashboardGroup: { base: 'bg-default' },
    dashboardNavbar: { slots: { title: 'max-sm:leading-snug' } },
  },
})
