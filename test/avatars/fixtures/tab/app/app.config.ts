/* A portal with its own avatar theme: the package's picture keeps it. */
export default defineAppConfig({
  ui: { colors: { primary: 'violet', neutral: 'zinc' }, avatar: { slots: { root: 'fixture-themed' } } },
})
