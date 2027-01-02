import { expect, test } from 'bun:test'

import { isSecretPhrase, isSecretValue, spoken } from '../../src/keep/secret-words.ts'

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
])('an ordinary value: %s', (value) => {
  expect(isSecretValue(value)).toBe(false)
})
