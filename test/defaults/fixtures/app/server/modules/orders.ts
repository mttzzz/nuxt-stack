/* A domain module of the project, not a Nitro one: it must not be executed at build time. */
export default {
  setup() {
    throw new Error('server/modules исполнен как модуль Nitro')
  },
}
