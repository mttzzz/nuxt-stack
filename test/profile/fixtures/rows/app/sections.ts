/* One row of every kind, as a portal describes them. */
import { devicesRow } from '@mttzzz/nuxt-stack/profile/devices'

import type { ProfileSection, TelegramRow } from '../node_modules/@mttzzz/nuxt-stack/src/profile/types.ts'
import { data, stand, write } from './stand.ts'

export const telegramRow = (): TelegramRow => ({
  id: 'telegram',
  kind: 'telegram',
  label: 'Telegram',
  ...data.telegram,
  bot: 'my_app_bot',
  without: 'Сообщения будут приходить на почту.',
  invite: async () => {
    await write('invite')
    stand.invites += 1
    return {
      url: `https://t.me/my_app_bot?start=${stand.invites}`,
      expiresAt: new Date(Date.now() + stand.life).toISOString(),
    }
  },
  refresh: () =>
    write('refresh', [], () => {
      if (stand.found === undefined) return
      data.telegram = { state: stand.found, account: '@anna_kov', last: 'Подключён только что' }
    }),
  check: async () => {
    await write('check')
    return stand.verdict
  },
  disconnect: () => write('disconnect', [], () => (data.telegram.state = 'off')),
})

export const phoneRow = () => ({
  id: 'phone',
  kind: 'text' as const,
  type: 'tel' as const,
  label: 'Телефон',
  value: data.phone,
  empty: 'Не указан',
  needed: 'Без телефона нельзя подать заявку',
  max: 20,
  save: (value: string) => write('phone', [value], () => (data.phone = value)),
})

export const soundRow = () => ({
  id: 'sound',
  kind: 'switch' as const,
  label: 'Звук сообщения',
  hint: 'Когда приходит ответ',
  on: data.sound,
  save: (on: boolean) => write('sound', [on], () => (data.sound = on)),
})

export const langRow = () => ({
  id: 'lang',
  kind: 'choice' as const,
  label: 'Язык писем',
  value: data.lang,
  options: [
    { value: 'ru', label: 'Русский' },
    { value: 'be', label: 'Беларуская' },
    { value: 'en', label: 'English' },
  ],
  save: (value: string) => write('lang', [value], () => (data.lang = value)),
})

export function sectionsOf(): ProfileSection[] {
  return [
    {
      id: 'contacts',
      title: 'Контакты',
      icon: 'i-lucide-user',
      rows: [
        phoneRow(),
        {
          id: 'about',
          kind: 'text',
          type: 'multiline',
          label: 'О себе',
          hint: 'Видят покупатели',
          value: data.about,
          max: 200,
          clearable: true,
          save: (value) => write('about', [value], () => (data.about = value)),
        },
        {
          id: 'email',
          kind: 'text',
          label: 'Почта',
          value: data.email,
          confirm: {
            send: (value) => write('send', [value]),
            check: async (value, code) => {
              await write('confirm', [value, code])
              await $fetch('/api/code', { method: 'POST', body: { code } })
              data.email = value
            },
          },
        },
        { id: 'company', kind: 'text', label: 'Компания', value: 'Уютный дом', locked: 'Назначает администратор' },
        { id: 'contract', kind: 'text', label: 'Номер договора', value: 'Д-2031', copy: true },
      ],
    },
    {
      id: 'notify',
      title: 'Уведомления',
      icon: 'i-lucide-bell',
      rows: [
        telegramRow(),
        soundRow(),
        { id: 'payments', kind: 'switch', label: 'Входящие платежи', on: true, locked: 'Приходят всем бухгалтерам' },
        {
          id: 'chat',
          kind: 'choice',
          label: 'Сообщения из чатов',
          value: data.chat,
          options: [
            { value: 'all', label: 'Все', hint: 'Каждое сообщение в ваших чатах' },
            { value: 'important', label: 'Только важные', hint: 'Когда вас упомянули или ответили вам' },
            { value: 'none', label: 'Не присылать' },
          ],
          save: (value) => write('chat', [value], () => (data.chat = value)),
        },
        langRow(),
      ],
    },
    {
      id: 'security',
      title: 'Вход',
      icon: 'i-lucide-key-round',
      rows: [
        {
          id: 'password',
          kind: 'password',
          label: 'Пароль',
          value: data.changed,
          min: 8,
          save: (present, next) => write('password', [present, next], () => (data.changed = 'Изменён только что')),
          forgot: async () => {
            await write('forgot')
            return data.link
          },
        },
        devicesRow({
          sessions: data.sessions,
          end: (id) => write('end', [id], () => (data.sessions = data.sessions.filter((one) => one.id !== id))),
          endOthers: () => write('others', [], () => (data.sessions = data.sessions.filter((one) => one.current))),
        }),
      ],
    },
    {
      id: 'other',
      title: 'Прочее',
      icon: 'i-lucide-ellipsis',
      rows: [
        {
          id: 'sent',
          kind: 'link',
          label: 'Что мы вам присылали',
          icon: 'i-lucide-history',
          to: '/blank',
          value: '12 за месяц',
          count: 2,
        },
        {
          id: 'browser',
          kind: 'action',
          label: 'Этот браузер',
          value: data.browser,
          button: 'Подключить этот браузер',
          run: () => write('browser', [], () => (data.browser = 'Подключён')),
        },
        {
          id: 'programs',
          kind: 'action',
          label: 'Подключённые программы',
          button: 'Отключить все',
          question: { title: 'Отключить все программы?', text: 'Их придётся подключить заново.', yes: 'Отключить' },
          run: () => write('programs'),
        },
        {
          id: 'memory',
          kind: 'chips',
          label: 'Скрыто в календаре',
          items: data.memory.map((one) => ({
            ...one,
            remove: () =>
              write('forget', [one.id], () => (data.memory = data.memory.filter(({ id }) => id !== one.id))),
          })),
          reset: {
            label: 'Вернуть как было',
            question: { title: 'Вернуть всё в календарь?', yes: 'Вернуть' },
            run: () => write('reset', [], () => (data.memory = [])),
          },
        },
        { id: 'pinned', kind: 'chips', label: 'Закреплённые салоны', items: [] },
        {
          id: 'apps',
          kind: 'list',
          label: 'Программы',
          nouns: ['программа', 'программы', 'программ'],
          end: 'Отключить',
          empty: 'Ничего не подключено',
          question: (item) => ({ title: `Отключить ${item.label}?`, yes: 'Отключить' }),
          add: { label: 'Подключить Claude', run: () => write('add') },
          items: data.apps.map((id) => ({
            id,
            label: id,
            detail: 'С 3 декабря',
            end: () => write('unplug', [id], () => (data.apps = data.apps.filter((one) => one !== id))),
          })),
        },
        { id: 'card', kind: 'own', label: 'Визитка покупателю' },
      ],
    },
  ]
}
