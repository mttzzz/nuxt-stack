import { expect, test } from 'bun:test'

import { hasKeyInside, isSecretPhrase, isSecretValue, spoken } from '../../src/keep/late/secret-words.ts'

/* Names of fields as portals have them. A miss to the left lies in the storage of a browser, a miss to the right is typed again. */

test.each([
  'API Key',
  'Client Secret',
  'API-ключ',
  'Ключ сервиса',
  'signing secret',
  'ПИН-код',
  'Номер карты',
  'Card number',
  'pass',
  'pwd',
  'Passcode',
  'Cookie',
  'Bearer',
  'Webhook URL',
  'Токен бота',
  'Пароль от почты',
  'Код из письма',
  'Код из СМС',
  'Код подтверждения',
  'Код доступа',
  'Проверочный код',
  'One-time code',
  'Key',
  'Вебхук',
  'СМС-код',
  'SMS code',
  'Учётные данные',
  'Данные для входа',
  'Номер банковской карты',
])('a secret: %s', (label) => {
  expect(isSecretPhrase(label)).toBe(true)
})

test.each([
  'Код страны',
  'Код (ISO)',
  'Код (BIC/SWIFT)',
  'Код товара',
  'Секретарь',
  'QR-код',
  'Key account',
  'Token limit',
  'Максимум токенов',
  'Client ID',
  'Сумма',
  'Ключевой клиент',
  'Пинта',
  'Промокод',
  'Keywords',
  'Включить',
  'Паспорт',
  'Расчётный счёт',
  'IBAN',
  'Данные для отгрузки',
])('no secret: %s', (label) => {
  expect(isSecretPhrase(label)).toBe(false)
})

test.each(['onecApiKey', 'authToken', 'webhookSecret', 'apiKey', 'password', 'otp'])(
  'a key of the state: %s',
  (key) => {
    expect(isSecretPhrase(spoken(key))).toBe(true)
  },
)

test.each(['amoStatusKey', 'countryCode', 'tokenLimit', 'keyAccount', 'clientId'])('an ordinary one: %s', (key) => {
  expect(isSecretPhrase(spoken(key))).toBe(false)
})

test.each([
  '-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBg',
  'postgres://app:hunter2@db.example.com/app',
  'Bearer abcdefgh12345678',
  'https://hooks.example.com/services/T0AB/B0CD/a1b2c3d4e5f6a7b8c9d0e1f2',
  'sk1abcdefghijklmnopqrstuvwxyz0123456789',
  'whsec_C2FVsBQI/hrQ+tsA9/Y8k/JmNp7xZ',
  'q9X/2b+Lk7/Zt4P/a8QwE=',
  'xoxb-17Tg-h3Kd9-Lm2Pq8Rz',
])('a value that is a secret: %s', (value) => {
  expect(isSecretValue(value)).toBe(true)
})

test.each([
  'otchet-za-2026-god-itogovaya-versiya.pdf',
  'claude-opus-4-20260101-preview',
  'https://example.com/novosti/2026/kak-my-rabotaem-v-prazdniki',
  'Позвонить утром, заказ 1234567890123456789012',
  'someone.with.a.long.name2026@example.com',
  '+375291234567',
  'a/b/c',
  'https://example.com/Novosti/2026/OtchetZaGod/Chast2/Prilozhenie',
  '/home/Projects/Reports2026/DataTable/KeptDraft',
  '550e8400-e29b-41d4-a716-446655440000',
  'BY20OLMP31350000001000000933',
])('an ordinary value: %s', (value) => {
  expect(isSecretValue(value)).toBe(false)
})

/* Two portals have the number of an account typed by hand; a mistake in it does not make it a key. */
test('a number of an account is none by its label, and a key in the same field is one', () => {
  for (const label of ['IBAN', 'Расчётный счёт', 'Счет']) {
    expect(isSecretValue('BY21OLMP31350000001000000933', [label])).toBe(false)
    expect(isSecretValue('sk1abcdefghijklmnopqrstuvwxyz0123456789', [label])).toBe(true)
  }
  expect(isSecretValue('AKIA2E0A8F3B244C9986', ['IBAN'])).toBe(true)
})

test('a key in the middle of a description is one; a link, a picture and the marks of an editor are none', () => {
  const key = 'sk1abcdefghijklmnopqrstuvwxyz0123456789'
  for (const text of [
    `Ключ такой: ${key}, не терять`,
    `<p>Ключ <strong>${key}</strong> здесь</p>`,
    `Вход:\nBearer ${key}`,
  ]) {
    expect(hasKeyInside(text)).toBe(true)
  }
  for (const text of [
    key,
    'Таблица: https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit там всё',
    '<p>Схема <img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAUA9a8k3"> ниже</p>',
    '<p class="a1b2c3d4e5f6a7b8c9d0e1f2">Два слова</p>',
    'Запись cm5x8k2p3 и отчёт otchet-za-2026-god-itogovaya-versiya.pdf',
  ]) {
    expect(hasKeyInside(text)).toBe(false)
  }
})
