/* Своя тема проекта на тех же местах, что и заводская: обе обязаны действовать, а в споре главнее эта. */
export default defineAppConfig({
  ui: {
    tooltip: { slots: { content: 'ring-2' } },
    select: { slots: { content: 'ring-2' } },
    selectMenu: { slots: { content: 'max-w-80' } },
    dashboardGroup: { base: 'bg-default' },
  },
})
