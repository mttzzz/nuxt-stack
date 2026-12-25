import { defineHandler } from 'nitro/h3'

import { client } from '../utils/db'

/* Базу берут и плагин, и ручка: её модуль едет общим чанком, который вход исполняет раньше себя. */
export default defineHandler(() => ({ status: 'ok', max: client.options.max }))
