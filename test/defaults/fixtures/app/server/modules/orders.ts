/* Модуль предметной области проекта, а не Nitro: исполнять его на сборке нельзя. */
export default {
  setup() {
    throw new Error('server/modules исполнен как модуль Nitro')
  },
}
