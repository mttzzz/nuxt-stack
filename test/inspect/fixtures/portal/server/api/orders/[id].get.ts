import { defineHandler } from 'nitro/h3'

/* Склада у заказа ещё нет, а страница показывает его как есть. */
export default defineHandler(() => ({ client: 'Анна Ковалёва', store: 'undefined' }))
