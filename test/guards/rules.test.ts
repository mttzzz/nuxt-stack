import { afterAll, describe, expect, it } from 'bun:test'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { checkout } from '../../src/test/guards/checkout.ts'
import type { Rules } from '../../src/test/guards/guard.ts'
import { STANDARD_GUARDS, type StackGuardsOptions } from '../../src/test/guards/index.ts'
import { type Changes, createProject, GREEN, IMGPROXY, MODULES, OPTIONS, PRESET, TEMPLATE_SHA } from './project.ts'

type Name = keyof typeof STANDARD_GUARDS

const green = createProject()
const broken = createProject()
afterAll(() => {
  green.remove()
  broken.remove()
})

function rulesOf(name: Name, root: string, options: Partial<StackGuardsOptions> = {}): Rules {
  const setting = { ...OPTIONS, ...options }[name]
  return Reflect.apply(STANDARD_GUARDS[name].rules, undefined, [
    checkout(root),
    ...(setting === undefined ? [] : [setting]),
  ])
}

/** An edit of a file of the green project. */
function edit(file: string, from: string, to: string): Changes {
  const text = GREEN[file]
  if (!text?.includes(from)) throw new Error(`${file}: нет «${from}»`)
  return { [file]: text.replace(from, () => to) }
}

const removed = (file: string): Changes => ({ [file]: undefined })
const VALUES = 'deploy/values.yaml'
const DEPLOY = '.github/workflows/deploy.yml'
const IMGPROXY_VALUES = 'deploy/values-imgproxy.yaml'
const ORDERS = 'server/modules/orders/orders-list.ts'
const FEED = 'server/modules/orders/orders-feed.ts'
const REGISTRY = 'server/modules/identity/registry.ts'
const WHERE = '{ status: status ?? EmptyFilter, createdAt: { gte: since }, items: true }'
const CREATE = 'server/modules/orders/orders-create.ts'
const DEV_LOGIN = 'server/modules/identity/dev-login.ts'
const MENU = 'app/utils/menu.ts'
const PLUGIN = 'app/plugins/reload.client.ts'
const RESET = 'lanes/db-reset.sql'
const USERS = 'server/db/users.ts'
const LIVE_TABLES = 'server/realtime-tables.ts'
const ITEMS = "items: watch(items, ['orderId'], (row) => [`item/orders/${row.orderId}`]),"
const ofOrders = (owner = '{}', own = '{}'): string =>
  `items: watchOf(items, 'orderId', watch(orders, ['id'], (row) => [\`item/orders/\${row.id}\`], ${owner}), ${own}),`
const SCHEMA = 'server/db/schema.ts'
const REWRITTEN = `export const sync = (rows: Item[]) =>
  db.transaction(async (tx) => {
    await tx.delete(items).where(eq(items.orderId, 1))
    if (rows.length > 0) { await tx.insert(items).values(rows) }
  })
`

/** `items` written by the lines of one function. */
const syncing = (...lines: string[]): Changes => ({
  'server/utils/sync.ts': `export async function sync(tx: Tx, { order, rows, added, gone }: Input): Promise<void> {\n${lines.join('\n')}\n}\n`,
})
const EMPTY = 'await tx.delete(items).where(eq(items.orderId, order))'

/** A project with a single step in pre-push; `scripts` are appended to the shared ones, `own` are its own checks in `package.json`. */
function oneStep(run: string, scripts: Record<string, string> = {}, own: string[] = ['test:project']): Changes {
  const manifest: { scripts: Record<string, string> } = JSON.parse(GREEN['package.json'] ?? '')
  const all = { ...manifest.scripts, 'test:unit': 'bun test ./test/unit', check: 'nuxt-stack check', ...scripts }
  return {
    'package.json': JSON.stringify({ ...manifest, scripts: all, 'nuxt-stack': { check: own } }),
    'lefthook.yml': `pre-push:\n  jobs:\n    - run: ${run}\n`,
  }
}
/** The format where all files lie, the rest in the lane. */
const twoSteps = (first: string, second: string): Changes => oneStep(`${first}\n    - run: ${second}`)

const reload = (text: string): Changes => ({ [PLUGIN]: text })
const publicPage = (meta: string): Changes => ({
  'app/pages/join.vue': `<script setup lang="ts">\ndefinePageMeta({ ${meta} })\n</script>\n\n<template><p /></template>\n`,
})
const DRIZZLE_CONFIG = `const url = process.env.POSTGRES_URL
if (!url) throw new Error('POSTGRES_URL не задан')

export default { dialect: 'postgresql', schema: './server/db/schema.ts', out: './drizzle', dbCredentials: { url } }
`
const OLD_CHUNKS = "    deployGuard: { oldChunksFrom: 'https://my-app-files.example.com' },\n"
const SPACES = edit('nuxt.config.ts', 'my-app-files.example.com', 'my-app-files.fra1.digitaloceanspaces.com')

/* Egress rules the way they are written in values. */
const INTERNET =
  '{ to: [{ ipBlock: { cidr: 0.0.0.0/0, except: [10.0.0.0/8, 192.168.0.0/16] } }], ports: [{ protocol: TCP, port: 443 }] }'
const VPC_SPACES = '{ to: [{ ipBlock: { cidr: 10.20.30.40/32 } }], ports: [{ protocol: TCP, port: 443 }] }'
const egress = (...rules: string[]): Changes =>
  edit(VALUES, 'env:\n', `  networkPolicy:\n    enabled: true\n    egress: [${rules.join(', ')}]\nenv:\n`)

const SCREEN = 'app/pages/screen.vue'
const screen = (markup: string): Changes => ({ [SCREEN]: `<template>\n  ${markup}\n</template>\n` })

const LIST_IMPORT =
  "import { type List, useInfiniteRows, useInfiniteRows as rowsOf, useList } from '@mttzzz/nuxt-stack/tables'\n"
/** A portal with live messages, and a file of its reads. */
const live = (reads: string): Changes => ({
  ...edit('nuxt.config.ts', '  stack: {\n', '  stack: {\n    realtime: true,\n'),
  'server/live-tables.ts':
    "export const tables = defineTables({ orders: watch(orders, ['id'], () => []), admins: 'changed by a command' })\n",
  'shared/topics.ts': 'export interface Topics {\n  notice: Told<{ id: string }>\n}\n',
  'app/queries/orders.ts': reads,
})

const MESSAGES = 'i18n/locales/es.json'
/** A portal in two languages; `changes` go on top of it. */
const languages = (changes: Changes = {}): Changes => ({
  ...edit('package.json', '"@nuxt/ui": "^4.0.0"', '"@nuxt/ui": "^4.0.0", "@nuxtjs/i18n": "^10.8.0"'),
  ...edit(
    'nuxt.config.ts',
    '  stack: {\n',
    "  i18n: { locales: [{ code: 'en', file: 'en.json' }, { code: 'es', files: ['es.json'] }] },\n  stack: {\n",
  ),
  'i18n/locales/en.json':
    '{ "orders": { "title": "Orders", "count": "{n} order | {n} orders" }, "stack": { "query": { "again": "Retry" } } }',
  [MESSAGES]: '{ "orders": { "title": "Pedidos", "count": "{n} pedido | {n} pedidos" } }',
  [SCREEN]: `<script setup lang="ts">
const { t } = useI18n()
const title = t('orders.title')
const state = t(\`orders.\${name}\`)
emit('orders.gone')
</script>

<template><p>{{ $t("orders.count", 2) }}</p><!-- $t('orders.old') --></template>
`,
  ...changes,
})

interface Red {
  rule: string
  changes: Changes
  /** The part of the line the developer will see: where the breakage is and what to fix. */
  says: string
  options?: Partial<StackGuardsOptions>
}

/* Each rule has at least one breakage that it must catch. */
const QUERY_CLIENT: Changes = {
  'app/plugins/query.client.ts': `import { createQueryClient } from '@mttzzz/nuxt-stack/query'

export const queryClient = createQueryClient({ staleTime: 0, refetchOnReturn: true })
`,
}

/* Common to the per-location guards: an exception that covers nothing. */
const EMPTY_ROUTE = 'export default defineHandler(() => null)\n'

const unused = (name: Name): Red => ({
  rule: 'исключения ещё нужны',
  changes: {},
  options: { [name]: { except: { [SCREEN]: 'так задумано' } } },
  says: `${SCREEN}: исключение больше не нужно`,
})

const RED: Readonly<Record<Name, readonly Red[]>> = {
  themeSwitch: [
    ...(
      [
        ['<UColorModeButton />', '<UColorModeButton>'],
        ['<u-color-mode-switch />', '<UColorModeSwitch>'],
        ['<LazyUColorModeSelect />', '<UColorModeSelect>'],
        ['<UDashboardSearch />', '<UDashboardSearch> offers the theme'],
        ['<UContentSearch :color-mode="true" />', '<UContentSearch> offers the theme'],
        ['<UButton @click="$colorMode.preference = \'dark\'" />', 'sets the theme'],
        ['<USelect v-model="colorMode.preference" :items="modes" />', 'sets the theme'],
        ['<UButton :on-click="() => (colorMode.preference = \'light\')" />', 'sets the theme'],
      ] as const
    ).map(([markup, says]) => ({
      rule: 'the theme is switched in one place',
      changes: screen(markup),
      says: `${SCREEN}:2: ${says}`,
    })),
    {
      rule: 'the theme is switched in one place',
      changes: {
        'app/composables/theme.ts': "export const toDark = () => {\n  useColorMode().preference = 'dark'\n}\n",
      },
      says: 'app/composables/theme.ts:2: sets the theme',
    },
    {
      rule: 'the theme is switched in one place',
      changes: {
        [SCREEN]:
          "<script setup lang=\"ts\">\nconst mode = useColorMode()\nmode.preference = mode.value === 'dark' ? 'light' : 'dark'\n</script>\n\n<template><p /></template>\n",
      },
      says: `${SCREEN}:3: sets the theme`,
    },
    unused('themeSwitch'),
  ],
  apiRoutes: [
    ...(
      [
        ["$fetch<string>('/api/order')", 'GET /api/order — такой ручки нет'],
        /* An endpoint exists only deeper: /api/health/ready. */
        ["$fetch('/api/health')", 'GET /api/health — такой ручки нет'],
        ["$fetch('/api/orders', { method: 'DELETE' })", 'DELETE /api/orders — такой ручки нет'],
        ["$fetch(`/api/files/${key}`, { method: 'PUT', body })", 'PUT /api/files/* — такой ручки нет'],
        ['`/api/orders/${id}/lines`', '/api/orders/*/lines — такой ручки нет'],
        ["'/api/report/' + id", '/api/report/* — такой ручки нет'],
      ] as const
    ).map(([code, says]) => ({
      rule: 'у каждого адреса есть ручка',
      changes: { 'app/queries/lines.ts': `export const load = () =>\n  ${code}\n` },
      says: `app/queries/lines.ts:2: ${says}`,
    })),
    {
      rule: 'у каждого адреса есть ручка',
      changes: screen('<img :src="`/api/avatars/${id}`" alt="Фото" />'),
      says: `${SCREEN}:2: /api/avatars/* — такой ручки нет`,
    },
    {
      rule: 'у каждого адреса есть ручка',
      changes: screen('<a href="/api/export">Выгрузить</a>'),
      says: `${SCREEN}:2: /api/export — такой ручки нет`,
    },
    {
      rule: 'у каждого адреса есть ручка',
      changes: screen(`<UButton label="Выгрузить" @click="$fetch('/api/export')" />`),
      says: `${SCREEN}:2: GET /api/export — такой ручки нет`,
    },
    {
      /* A catch-all for the whole `/api` does not count as an endpoint. */
      rule: 'у каждого адреса есть ручка',
      changes: {
        'server/api/[...path].ts': "export { ordersList as default } from '~~/server/modules/orders'\n",
        ...screen('<a href="/api/export">Выгрузить</a>'),
      },
      says: `${SCREEN}:2: /api/export — такой ручки нет`,
    },
    unused('apiRoutes'),
  ],
  bunVersion: [
    {
      rule: 'каждый образ — точная версия с digest',
      changes: { 'Dockerfile.host': 'FROM oven/bun:1.5-alpine\n' },
      says: 'Dockerfile.host: FROM oven/bun:1.5-alpine — нужен вид oven/bun:X.Y.Z',
    },
    {
      rule: 'версия одна на все образы',
      changes: edit('lanes/runner.Dockerfile', 'oven/bun:1.5.0', 'oven/bun:1.4.9'),
      says: 'lanes/runner.Dockerfile: Bun 1.4.9, а в остальных образах 1.5.0',
    },
    {
      rule: 'сборка образа проверяет версию Bun',
      changes: edit('lanes/runner.Dockerfile', 'RUN test "$(bun --version)" = "1.5.0"', ''),
      says: 'lanes/runner.Dockerfile: нет строки RUN test',
    },
    {
      rule: 'CI собирает и проверяет тем же Bun',
      changes: edit(DEPLOY, "      bun_version: '1.5.0'\n", ''),
      says: "deploy.yml: bun_version должен быть '1.5.0'",
    },
    {
      rule: 'CI собирает и проверяет тем же Bun',
      changes: edit('.github/workflows/pins.yml', "'1.5.0'", "'1.4.9'"),
      says: 'pins.yml: у oven-sh/setup-bun',
    },
  ],
  checkScripts: [
    {
      rule: 'линт, формат и типы — общими командами',
      changes: edit('package.json', 'bun lint --no-script --type-aware -f unix', 'bun lint --no-script -f unix'),
      says: 'package.json: scripts.lint: "bun lint --no-script --type-aware -f unix"',
    },
    {
      rule: 'линт, формат и типы — общими командами',
      changes: edit('package.json', ' --checker bun', ''),
      says: 'package.json: scripts.typecheck:vue:',
    },
    {
      rule: 'линт, формат и типы — общими командами',
      changes: edit('package.json', 'nuxt-stack prepare', 'bun --bun nuxt prepare'),
      says: 'package.json: scripts.typecheck: "nuxt-stack prepare && bun run typecheck:ts && bun run typecheck:vue"',
    },
    {
      rule: 'перед пушем идут все три',
      changes: edit('lefthook.yml', 'bun run lint', 'bun run lint:changed'),
      says: 'lefthook.yml: в pre-push нет «bun run lint»',
    },
    {
      rule: 'перед пушем идут все три',
      changes: removed('lefthook.yml'),
      says: 'lefthook.yml: файла нет',
    },
    {
      rule: 'перед пушем идут все три',
      changes: oneStep('bun run test:unit'),
      says: 'lefthook.yml: в pre-push нет «bun run typecheck:vue»',
    },
    {
      rule: 'перед пушем идут все три',
      changes: oneStep('sh scripts/hook-run.sh bun run check --but fmt:check'),
      says: 'lefthook.yml: в pre-push нет «bun run fmt:check»',
    },
    {
      rule: 'формат проверяется там, где лежат все файлы',
      changes: oneStep('sh scripts/hook-run.sh bun run check'),
      says: 'lefthook.yml: «sh scripts/hook-run.sh bun run check» — начните с LANE_PLACE=',
    },
    {
      rule: 'формат проверяется там, где лежат все файлы',
      changes: edit(
        'lefthook.yml',
        'LANE_PLACE=home sh scripts/hook-run.sh bun run fmt:check',
        'sh scripts/hook-run.sh bun run fmt:check',
      ),
      says: 'lefthook.yml: «sh scripts/hook-run.sh bun run fmt:check» — начните с LANE_PLACE=',
    },
    {
      rule: 'других линтеров и форматтеров нет, а .vue проверяет одна версия',
      changes: edit('package.json', '"@example/tool"', '"vue-tsc"'),
      says: 'package.json: vue-tsc — его заменяет встроенное в Bun',
    },
    {
      rule: 'других линтеров и форматтеров нет, а .vue проверяет одна версия',
      changes: edit('package.json', 'vue-typecheck#v0.3.1', 'vue-typecheck#v0.2.0'),
      says: 'package.json: @mttzzz/vue-typecheck: "github:mttzzz/vue-typecheck#v0.3.1"',
    },
  ],
  clientData: [
    {
      rule: 'useFetch, useAsyncData и pinia не используются',
      changes: edit('app/pages/index.vue', "computed(() => '", "await useFetch<string>('/api') || computed(() => '"),
      says: 'app/pages/index.vue: данные сервера — через TanStack Query',
    },
    {
      rule: 'useFetch, useAsyncData и pinia не используются',
      changes: edit('package.json', '"nuxt": ', '"pinia": "^4.0.0",\n    "nuxt": '),
      says: 'pinia: данные сервера',
    },
    {
      rule: 'исключения ещё нужны',
      changes: { 'app/pages/share.vue': '<template><p>пусто</p></template>\n' },
      says: 'app/pages/share.vue: исключение больше не нужно',
    },
  ],
  browserTooltips: [
    ...[
      '<UButton icon="i-lucide-x" title="Удалить" />',
      '<span :title="order.note">Заказ</span>',
      '<u-icon name="i-lucide-info" title="Срок" />',
    ].map((markup) => ({
      rule: 'every tooltip is `UTooltip`, not `title`',
      changes: screen(markup),
      says: `${SCREEN}:2: <`,
    })),
    unused('browserTooltips'),
  ],
  controlNames: [
    ...(
      [
        ['<UButton icon="i-lucide-x" />', '<UButton> из одного значка, имени нет'],
        ['<UButton><UIcon name="i-lucide-x" /></UButton>', '<UButton> из одного значка'],
        ['<u-button icon="i-lucide-x"><!-- закрыть --></u-button>', '<UButton> из одного значка'],
        ['<UButton><span aria-hidden="true">×</span></UButton>', '<UButton> из одного значка'],
        ['<NuxtLink to="/"><img src="/icon.svg" alt="" /></NuxtLink>', '<NuxtLink> из одного значка'],
        ['<UTooltip text="Удалить"><LazyUButton icon="i-lucide-x" /></UTooltip>', '<UButton> из одного значка'],
        ['<UButton><span class="hidden sm:inline">Удалить</span></UButton>', '<UButton> на телефоне подпись спрятана'],
        [`<UButton label="Удалить" :ui="{ label: 'hidden sm:block' }" />`, '<UButton> на телефоне подпись спрятана'],
        ['<USelect :items="items" />', '<USelect> без подписи'],
        ['<UFormField name="price"><UInputNumber /></UFormField>', '<UInputNumber> без подписи'],
        ['<UModal><template #content>Заказ</template></UModal>', '<UModal> без названия'],
      ] as const
    ).map(([markup, says]) => ({
      rule: 'у каждой кнопки, ссылки, поля и окна есть имя',
      changes: screen(markup),
      says: `${SCREEN}:2: ${says}`,
    })),
    {
      /* The icon is a custom one with no words in it, and the caller forgot to name the link from outside. */
      rule: 'у каждой кнопки, ссылки, поля и окна есть имя',
      changes: edit('app/pages/names.vue', '<AppLogo aria-label="На главную" />', '<AppLogo />'),
      says: 'app/components/app-logo.vue:2: <NuxtLink> из одного значка',
    },
    {
      /* A name passed from outside lands on the root, not on the link inside it. */
      rule: 'у каждой кнопки, ссылки, поля и окна есть имя',
      changes: {
        'app/components/app-logo.vue': '<template>\n  <div><NuxtLink to="/"><svg /></NuxtLink></div>\n</template>\n',
      },
      says: 'app/components/app-logo.vue:2: <NuxtLink> из одного значка',
    },
    unused('controlNames'),
  ],
  listSearch: [
    ...[
      '<UInput v-model.lazy="list.search.value" />',
      '<u-input v-model.trim.lazy="table.search.value" />',
      '<UInput v-model="list.search.value" :model-modifiers="{ lazy: true }" />',
      '<SearchField v-model:search.lazy="props.list.search.value" />',
    ].map((markup) => ({
      rule: 'typed text is not erased',
      changes: screen(markup),
      says: `${SCREEN}:2: <`,
    })),
    ...[
      'const { search } = useList<Order>({ route, router })',
      'const { rows, search } = useAppList()',
      'const search = list.search',
    ].map((code) => ({
      rule: 'typed text is not erased',
      changes: {
        [SCREEN]: `<script setup lang="ts">\n${code}\n</script>\n\n<template>\n  <UInput v-model.lazy="search" />\n</template>\n`,
      },
      says: `${SCREEN}:6: <UInput>`,
    })),
    unused('listSearch'),
  ],
  declaredImports: [
    {
      rule: 'ни один пакет не объявлен дважды',
      changes: edit('package.json', '"@example/tool": "^1.0.0"', '"vue": "^3.4.0"'),
      says: 'package.json: vue и в dependencies, и в devDependencies',
    },
    {
      rule: 'каждый импортируемый пакет объявлен',
      changes: { 'scripts/lib/log.ts': "import { x } from '@example/deep/sub'\n\nexport const log = x\n" },
      says: 'scripts/lib/log.ts: пакет @example/deep не объявлен',
    },
    {
      rule: 'каждый импортируемый пакет объявлен',
      changes: edit('app/pages/index.vue', "from 'vue'", "from 'vue-demi'"),
      says: 'app/pages/index.vue: пакет vue-demi не объявлен',
    },
  ],
  deployWorkflows: [
    {
      rule: 'правка того, что едет в прод, запускает выкатку',
      changes: {
        ...edit('nuxt.config.ts', '    search: false,', "    search: false,\n    voice: { news: './news' },"),
        ...edit(DEPLOY, "      - 'docs/**'", "      - 'docs/**'\n      - 'news/**'"),
      },
      says: 'deploy.yml: news/x.md не проходит фильтр путей',
    },
    {
      rule: 'шаблон закреплён одним полным SHA',
      changes: edit(DEPLOY, `@${TEMPLATE_SHA}`, '@main'),
      says: 'deploy.yml: шаблон @main — нужен полный SHA',
    },
    {
      rule: 'шаблон закреплён одним полным SHA',
      changes: edit(DEPLOY, `@${TEMPLATE_SHA}`, `@${'f'.repeat(40)}`),
      says: 'шаблон закреплён на разных коммитах',
    },
    {
      rule: 'упавшая выкатка красная и откатывается',
      changes: edit(DEPLOY, '      helm_atomic: true\n', ''),
      says: 'deploy.yml: helm_atomic: true',
    },
    {
      rule: 'катит пуш в main, повторить можно руками',
      changes: edit(DEPLOY, '  workflow_dispatch:\n', ''),
      says: 'deploy.yml: нет workflow_dispatch',
    },
    {
      rule: 'катит пуш в main, повторить можно руками',
      changes: edit(DEPLOY, 'branches: [main]', 'branches: [main, next]'),
      says: 'deploy.yml: on.push.branches: [main]',
    },
    {
      rule: 'катит пуш в main, повторить можно руками',
      changes: edit(DEPLOY, '    paths-ignore:', "    paths: ['**']\n    paths-ignore:"),
      says: 'deploy.yml: paths и paths-ignore вместе GitHub не принимает',
    },
    {
      rule: 'катит пуш в main, повторить можно руками',
      changes: {},
      options: { deployWorkflows: { manual: 'катит владелец' } },
      says: 'deploy.yml: on.push, а deployWorkflows.manual обещает выкатку только руками',
    },
    {
      rule: 'ожидание helm вмещает старт подов и укладывается в срок доступа к кластеру',
      changes: edit(DEPLOY, 'helm_timeout: 12m', 'helm_timeout: 5m'),
      says: 'helm_timeout 300 с, а подам нужно до 600 с',
    },
    {
      rule: 'ожидание helm вмещает старт подов и укладывается в срок доступа к кластеру',
      changes: edit(DEPLOY, 'helm_timeout: 12m', 'helm_timeout: 30m'),
      says: 'доступ к кластеру живёт 3600 с',
    },
    {
      rule: 'ожидание helm вмещает старт подов и укладывается в срок доступа к кластеру',
      changes: edit(VALUES, 'Seconds: 60\n', 'Seconds: 200\n  kind: StatefulSet\n  replicas: 3\n'),
      says: 'helm_timeout 720 с, а подам нужно до 780 с',
    },
    {
      rule: 'версия чарта знает все ключи values',
      changes: edit(DEPLOY, "'^1.13.0'", "'^1.9.2'"),
      says: "chart_version '^1.9.2' — values с app.priorityClassName требуют не ниже ^1.13.0",
    },
    {
      rule: 'версия чарта знает все ключи values',
      changes: edit(DEPLOY, "      chart_version: '^1.13.0'\n", ''),
      says: "chart_version '' — values с app.migrations",
    },
    {
      rule: 'версия чарта знает все ключи values',
      changes: edit(VALUES, 'env:\n  NUXT_JOBS', 'httpRoute:\n  passAcceptEncoding: true\nenv:\n  NUXT_JOBS'),
      says: "chart_version '^1.13.0' — values с httpRoute.passAcceptEncoding требуют не ниже ^1.14.0",
    },
    {
      rule: 'чанки публикуются в бакет прода',
      changes: edit(DEPLOY, 'publish_assets_bucket: my-app-files', 'publish_assets_bucket: other'),
      says: 'publish_assets_bucket other, а бакет прода — my-app-files',
    },
    {
      rule: 'чанки публикуются в бакет прода',
      changes: edit(DEPLOY, 'build_mode: host', 'build_mode: docker'),
      says: 'publish_assets_cdn работает только с build_mode: host',
    },
    {
      rule: 'правка того, что едет в прод, запускает выкатку',
      changes: edit(DEPLOY, "- 'docs/**'", "- 'docs/**'\n      - 'scripts/lib/**'"),
      says: 'scripts/lib/log.ts не проходит фильтр путей',
    },
    {
      rule: 'правка того, что едет в прод, запускает выкатку',
      changes: edit(DEPLOY, "- 'docs/**'", "- 'docs/**'\n      - 'drizzle/**'"),
      says: 'deploy.yml: drizzle/x не проходит фильтр путей',
    },
    {
      rule: 'правка того, что едет в прод, запускает выкатку',
      changes: edit('.github/workflows/deploy-imgproxy.yml', "'deploy/values-imgproxy.yaml', ", ''),
      says: 'deploy-imgproxy.yml: deploy/values-imgproxy.yaml не проходит фильтр путей',
    },
    {
      rule: 'правка того, что едет в прод, запускает выкатку',
      changes: edit('.github/workflows/deploy-imgproxy.yml', "'.github/workflows/deploy-imgproxy.yml', ", ''),
      says: 'deploy-imgproxy.yml: .github/workflows/deploy-imgproxy.yml не проходит фильтр путей',
    },
    {
      rule: 'правка того, чего в проде нет, выкатку не запускает',
      changes: edit(DEPLOY, "      - 'deploy/values-*.yaml'\n", ''),
      says: 'deploy.yml: deploy/values-imgproxy.yaml проходит фильтр путей — исключите его',
    },
  ],
  dockerfiles: [
    {
      rule: 'оба файла собирают от одного образа',
      changes: edit('Dockerfile', 'oven/bun:1.5.0', 'oven/bun:1.4.9'),
      says: 'а Dockerfile: oven/bun:1.4.9-alpine',
    },
    {
      rule: 'системные пакеты одинаковы',
      changes: edit('Dockerfile.host', 'RUN apk add --no-cache ffmpeg\n', ''),
      says: 'Dockerfile.host: нет пакета ffmpeg, который ставит Dockerfile',
    },
    {
      rule: 'директивы рантайма одинаковы',
      changes: edit('Dockerfile', 'EXPOSE 3000/tcp\n', 'EXPOSE 3000/tcp\nENV MALLOC_ARENA_MAX=2\n'),
      says: 'Dockerfile.host: нет «ENV MALLOC_ARENA_MAX=2» из Dockerfile',
    },
    {
      rule: 'процесс не под root, в production, с пробой',
      changes: edit('Dockerfile.host', 'USER bun\n', ''),
      says: 'Dockerfile.host: в образе нет «USER bun»',
    },
    {
      rule: 'CMD — сам сервер, без оболочки и миграций',
      changes: edit('Dockerfile.host', 'CMD ["bun", "--bun", "run", "server/index.mjs"]', 'CMD bun server/index.mjs'),
      says: 'Dockerfile.host: CMD должен быть',
    },
    {
      rule: 'CMD — сам сервер, без оболочки и миграций',
      changes: edit('Dockerfile', '["bun", "--bun", "run",', '["bun", "run", "migrate.mjs", "&&", "bun",'),
      says: 'Dockerfile: CMD должен быть',
    },
    {
      rule: 'владельца файлов задаёт COPY',
      changes: edit('Dockerfile', 'USER bun\n', 'RUN chown -R bun:bun /app\nUSER bun\n'),
      says: 'Dockerfile: «RUN chown -R bun:bun /app»',
    },
    {
      rule: '.output доезжает целиком, когда разложен на слои',
      changes: edit('Dockerfile.host', '/bins 2', '/bins 3'),
      says: 'Dockerfile.host: слой /bins/b2 не скопирован',
    },
    {
      rule: 'в контекст сборки попадает ровно то, что копируется',
      changes: edit('Dockerfile.host.dockerignore', '!drizzle\n', ''),
      says: 'Dockerfile.host.dockerignore: нет !drizzle — COPY не найдёт файл',
    },
    {
      rule: 'в контекст сборки попадает ровно то, что копируется',
      changes: edit('Dockerfile.host.dockerignore', '\n*\n', '\n'),
      says: 'первым правилом нужна *',
    },
  ],
  drizzleFilters: [
    ...(
      [
        ['OR: []', 'пустой массив в OR/AND'],
        ['OR: filters', 'массив в OR/AND не литералом'],
        ['AND: [...filters]', 'массив в OR/AND не литералом'],
        ['items: {}', 'пустой {} пропускается'],
        ['RAW: (table) => table.id', 'RAW не видит алиасов'],
        ['createdAt: new Date()', 'дата значением колонки молча выпадает'],
        ['status: status as never', 'приведение типа гасит проверку'],
      ] as const
    ).map(([filter, says]) => ({
      rule: 'в where нет форм, которые теряют условие или падают',
      changes: edit(ORDERS, WHERE, `{ ${filter} }`),
      says: `${ORDERS}:12: ${says}`,
    })),
    {
      rule: 'в where нет форм, которые теряют условие или падают',
      changes: edit(ORDERS, "orderBy: { id: 'asc' }", 'orderBy: (table) => table.id'),
      says: `${ORDERS}:14: orderBy колбэком`,
    },
    {
      rule: 'значение в where не бывает undefined или голой датой',
      changes: edit(ORDERS, 'status ?? EmptyFilter', 'status'),
      says: `${ORDERS}:12: TS2322: Type '{ status: string | undefined;`,
    },
    {
      rule: 'значение в where не бывает undefined или голой датой',
      changes: edit(ORDERS, '{ gte: since }', 'since'),
      says: `${ORDERS}:12: TS2322`,
    },
    {
      rule: 'значение в where не бывает undefined или голой датой',
      changes: edit(ORDERS, `where: ${WHERE}`, 'where: status ? { status } : undefined'),
      says: `${ORDERS}:11: TS2379`,
    },
  ],
  drizzleJson: [
    {
      rule: 'параметр не приводится к json напрямую',
      changes: edit(ORDERS, '}::text::jsonb', '}::jsonb'),
      says: `${ORDERS}:20: пишите \${JSON.stringify(x)}::text::jsonb`,
    },
    {
      rule: 'исключения ещё нужны',
      changes: {},
      options: { drizzleJson: { except: { [ORDERS]: 'уже исправлено' } } },
      says: `${ORDERS}: исключение больше не нужно`,
    },
  ],
  devSignIn: [
    {
      rule: 'dev-вход отказывает всем, кроме dev и тестов',
      changes: edit(DEV_LOGIN, '  assertDevOnly()\n', ''),
      says: 'server/api/dev-login.get.ts: вход без письма открыт всем',
    },
    {
      /* A commented-out check is not a check. */
      rule: 'dev-вход отказывает всем, кроме dev и тестов',
      changes: edit('server/utils/dev-only.ts', 'if (!isDev && !getRuntimeConfig().testMode) {', 'if (false) {'),
      says: 'server/api/dev-login.get.ts: вход без письма открыт всем',
    },
    {
      rule: 'dev-вход отказывает всем, кроме dev и тестов',
      changes: { 'server/api/dev/login.get.ts': "export default () => 'вошли'\n" },
      says: 'server/api/dev/login.get.ts: вход без письма открыт всем',
    },
    {
      /* Negating a list that holds more than just dev and tests lets requests through in production too. */
      rule: 'dev-вход отказывает всем, кроме dev и тестов',
      changes: edit(
        'server/utils/dev-only.ts',
        '!isDev && !getRuntimeConfig().testMode',
        '!(import.meta.dev || isAdmin)',
      ),
      says: 'server/api/dev-login.get.ts: вход без письма открыт всем',
    },
    {
      rule: 'прод не включает тестовый режим',
      changes: edit(VALUES, 'env:\n', "env:\n  NUXT_TEST_MODE: '1'\n"),
      says: 'deploy/values.yaml: NUXT_TEST_MODE открывает dev-вход в проде',
    },
    {
      rule: 'прод не включает тестовый режим',
      changes: edit('Dockerfile.host', 'ENV NODE_ENV=production\n', 'ENV NODE_ENV=production\nENV NUXT_TEST_MODE=1\n'),
      says: 'Dockerfile.host: NUXT_TEST_MODE открывает dev-вход в проде',
    },
  ],
  emailCase: [
    {
      rule: 'у таблицы входа почта уникальна без учёта регистра',
      changes: edit(USERS, "uniqueIndex('users_email_lower_key').on(sql`lower(${t.email})`)", ''),
      says: `${USERS}:4: таблица «users»`,
    },
    {
      /* A case check without a unique index does not prevent two identical addresses. */
      rule: 'у таблицы входа почта уникальна без учёта регистра',
      changes: edit(USERS, "  uniqueIndex('admins_email_key').on(t.email),\n", ''),
      says: `${USERS}:8: таблица «admins»`,
    },
    {
      rule: 'у таблицы входа почта уникальна без учёта регистра',
      changes: edit(USERS, "  check('admins_email_lowercase', sql`${t.email} = lower(${t.email})`),\n", ''),
      says: 'таблица «admins»',
    },
    {
      /* A partial index enforces only its own subset of rows. */
      rule: 'у таблицы входа почта уникальна без учёта регистра',
      changes: edit(USERS, '.on(sql`lower(${t.email})`)', '.on(sql`lower(${t.email})`).where(sql`true`)'),
      says: 'таблица «users»',
    },
    {
      /* A composite one enforces only the pair. */
      rule: 'у таблицы входа почта уникальна без учёта регистра',
      changes: edit(USERS, '.on(sql`lower(${t.email})`)', '.on(t.id, sql`lower(${t.email})`)'),
      says: 'таблица «users»',
    },
  ],
  editorSingletons: [
    {
      rule: 'в bun.lock одна версия Tiptap и каждого пакета ядра ProseMirror',
      changes: edit('bun.lock', '@tiptap/vue-3@3.1.0', '@tiptap/vue-3@3.2.0'),
      says: 'bun.lock: @tiptap/* сразу в версиях 3.1.0, 3.2.0',
    },
    {
      rule: 'в bun.lock одна версия Tiptap и каждого пакета ядра ProseMirror',
      changes: edit(
        'bun.lock',
        '    "prosemirror-model"',
        '    "@tiptap/core/prosemirror-model": ["prosemirror-model@1.24.0"],\n    "prosemirror-model"',
      ),
      says: 'bun.lock: prosemirror-model сразу в версиях 1.24.0, 1.25.0',
    },
  ],
  envNumbers: [
    {
      rule: 'доходят до пода тем же текстом',
      changes: edit(VALUES, "'67108864'", '67108864'),
      says: "deploy/values.yaml: env.NUXT_UPLOAD_LIMIT: '67108864' — в кавычках",
    },
    {
      rule: 'доходят до пода тем же текстом',
      changes: edit(VALUES, 'NUXT_PAGE_SIZE: 500', 'NUXT_SAMPLE_RATE: 0.00001'),
      says: 'deploy/values.yaml: env.NUXT_SAMPLE_RATE',
    },
  ],
  errorPage: [
    ...(
      [
        ['<UError :error="error" />', ''],
        ['<UError :error="{ statusMessage: text }" />', "error.statusCode === 404 ? 'Нет страницы' : error.message"],
        ['<h1 class="text-neutral-500">{{ error.statusMessage }}</h1>', ''],
      ] as const
    ).map(([markup, text]) => ({
      rule: 'слова на ней свои',
      changes: {
        'app/error.vue': `<script setup>\nconst text = ${text || 'null'}\n</script>\n\n<template>${markup}</template>\n`,
      },
      says: 'app/error.vue: показан текст самой ошибки',
    })),
    {
      rule: 'слова на ней свои',
      changes: removed('app/error.vue'),
      says: 'app/error.vue: файла нет — человек увидит английскую страницу Nuxt',
    },
  ],
  formatConfig: [
    {
      rule: 'формат — общий',
      changes: edit('.oxfmtrc.json', '"semi": false', '"semi": true'),
      says: '.oxfmtrc.json: semi: false',
    },
    {
      rule: 'формат — общий',
      changes: edit('.oxfmtrc.json', '    "dist",\n', ''),
      says: '.oxfmtrc.json: ignorePatterns без «dist»',
    },
    {
      rule: 'формат — общий',
      changes: edit('.oxfmtrc.json', '"printWidth": 80', '"printWidth": 100'),
      says: '.oxfmtrc.json: overrides без {"files":["*.json","*.jsonc"]',
    },
  ],
  formWords: [
    ...['<UInput type="email" />', '<UInput required />', '<UInputNumber required />', '<SearchField />'].map(
      (field) => ({
        rule: 'отказывает схема, а не браузер',
        changes: screen(`<UForm :schema="schema"><UFormField label="Почта">${field}</UFormField></UForm>`),
        says: `${SCREEN}:2: <UForm> без novalidate`,
      }),
    ),
    unused('formWords'),
  ],
  iconNames: [
    {
      rule: 'имя есть в установленном наборе',
      changes: edit(MENU, "'i-lucide-rocket'", "'i-lucide-rockett'"),
      says: `${MENU}: i-lucide-rockett — в наборе lucide такой иконки нет`,
    },
    {
      rule: 'имя есть в установленном наборе',
      changes: edit('app/pages/index.vue', 'i-lucide-close', 'i-lucide-shut'),
      says: 'app/pages/index.vue: i-lucide-shut — в наборе lucide такой иконки нет',
    },
    {
      rule: 'имя есть в установленном наборе',
      changes: { 'server/utils/icons.ts': "export const icon = 'lucide:nope'\n" },
      says: 'server/utils/icons.ts: lucide:nope',
    },
    {
      rule: 'иконка из app/ и shared/ едет со сборкой',
      changes: edit(
        'nuxt.config.ts',
        '  stack: {',
        "  icon: { clientBundle: { scan: { globInclude: ['app/**/*.vue'] } } },\n  stack: {",
      ),
      says: `${MENU}: i-lucide-rocket не видит скан`,
    },
    {
      /* Without the package module there is no scan at all: the stock guard only sees it along with the module. */
      rule: 'иконка из app/ и shared/ едет со сборкой',
      changes: edit('nuxt.config.ts', ", '@mttzzz/nuxt-stack'", ''),
      says: `${MENU}: i-lucide-rocket не видит скан`,
    },
    {
      rule: 'иконка из app/ и shared/ едет со сборкой',
      changes: edit(
        'nuxt.config.ts',
        '  stack: {',
        "  icon: { clientBundle: { scan: false, icons: ['lucide:close'] } },\n  stack: {",
      ),
      says: `${MENU}: i-lucide-rocket не видит скан`,
    },
  ],
  floatingExpects: [
    {
      rule: 'expect(…).rejects и .resolves дождались',
      changes: edit(
        'test/unit/server/modules/orders/orders-list.test.ts',
        "  expect('expect(x).rejects').toBeString()",
        '  expect(findOrders)\n    .not.resolves.toBeNull()',
      ),
      says: 'orders-list.test.ts:8: await expect(…)',
    },
  ],
  handlerWrappers: [
    {
      rule: 'глобальный middleware не подменяет запрос',
      changes: edit(
        'server/middleware/headers.ts',
        "import { defineHandler } from 'nitro'",
        "import { defineHandler } from 'nuxt/server'",
      ),
      says: 'server/middleware/headers.ts: обёртка nuxt/server подменит event.req',
    },
    {
      rule: 'глобальный middleware не подменяет запрос',
      changes: { 'server/middleware/headers.ts': 'export default defineProtectedEventHandler(() => undefined)\n' },
      says: 'server/middleware/headers.ts',
    },
    {
      rule: 'глобальный middleware не подменяет запрос',
      changes: edit('server/middleware/headers.ts', "import { defineHandler } from 'nitro'\n", ''),
      says: 'server/middleware/headers.ts: обёртка nuxt/server подменит event.req',
    },
    {
      rule: 'ручка, которая сама принимает файл или зовёт waitUntil, — без копилки тела',
      changes: edit('server/modules/files/upload.ts', "from 'nitro'", "from 'nuxt/server'"),
      says: 'server/modules/files/upload.ts: обработчик на обёртке nuxt/server',
    },
    {
      rule: 'ручка, которая сама принимает файл или зовёт waitUntil, — без копилки тела',
      changes: edit(
        'server/modules/files/upload.ts',
        "from '@mttzzz/nuxt-stack/access/server'",
        "from '../../utils/protected'",
      ),
      says: 'server/modules/files/upload.ts: обработчик на обёртке nuxt/server',
    },
    {
      rule: 'ручка, которая сама принимает файл или зовёт waitUntil, — без копилки тела',
      changes: edit('server/modules/orders/orders-feed.ts', '() => $fetch(', '(event) => readStream(event, '),
      options: { handlerWrappers: { bodyReaders: ['readStream'] } },
      says: 'server/modules/orders/orders-feed.ts: обработчик на обёртке nuxt/server',
    },
  ],
  idleRoutes: [
    {
      rule: 'every route has a caller',
      changes: { 'server/api/reports/export.get.ts': EMPTY_ROUTE },
      says: 'server/api/reports/export.get.ts:1: GET /api/reports/export — nobody here calls it',
    },
    {
      /* The page reads the record through a factory of queries; nobody changes it. */
      rule: 'every route has a caller',
      changes: {
        'server/api/reports/[id]/index.patch.ts': EMPTY_ROUTE,
        'server/api/reports/[id]/index.get.ts': EMPTY_ROUTE,
        'app/composables/useReport.ts':
          "export const useReport = (id: string) =>\n  useQuery(detailQueryOptions<Report<string>>('Report', (key) => `/api/reports/${key}`, () => id))\n",
      },
      says: 'PATCH /api/reports/[id]',
    },
    {
      /* A record is read; nobody deletes it. */
      rule: 'every route has a caller',
      changes: {
        'server/api/reports/[id]/index.delete.ts': EMPTY_ROUTE,
        'server/api/reports/[id]/index.get.ts': EMPTY_ROUTE,
        'app/queries/reports.ts': 'export const report = (id: string) => $fetch(`/api/reports/${id}`)\n',
      },
      says: 'DELETE /api/reports/[id]',
    },
    {
      /* The page is gone, only its test and a remark remember the address. */
      rule: 'every route has a caller',
      changes: {
        'server/api/orders/[id]/people/free.get.ts': EMPTY_ROUTE,
        'test/integration/free.test.ts': "await fetch('/api/orders/1/people/free')\n",
        'app/queries/free.ts': "/* It was '/api/orders/1/people/free'. */\nexport const base = '/api/orders'\n",
      },
      says: 'GET /api/orders/[id]/people/free',
    },
    {
      /* The address above it is alive, and nobody ever adds this word to it. */
      rule: 'every route has a caller',
      changes: {
        'server/api/reports/index.get.ts': EMPTY_ROUTE,
        'server/api/reports/years.get.ts': EMPTY_ROUTE,
        'app/composables/useReports.ts': "const { rows } = useRows({ url: '/api/reports' })\n",
      },
      says: 'GET /api/reports/years',
    },
    unused('idleRoutes'),
  ],
  imgproxy: [
    {
      rule: 'образ закреплён тегом и digest, у дорожки тот же',
      changes: { 'services/imgproxy/Dockerfile': 'FROM ghcr.io/imgproxy/imgproxy:v4\n' },
      says: 'services/imgproxy/Dockerfile: FROM ghcr.io/imgproxy/imgproxy:v4 — нужен вид',
    },
    {
      rule: 'образ закреплён тегом и digest, у дорожки тот же',
      changes: edit('lanes/imgproxy.yaml', IMGPROXY, IMGPROXY.replace('v4.0.28', 'v4.0.27')),
      says: 'lanes/imgproxy.yaml: ghcr.io/imgproxy/imgproxy:v4.0.27',
    },
    {
      rule: 'настройки дорожки те же, что в проде',
      changes: edit(IMGPROXY_VALUES, 'env:\n', 'env:\n  IMGPROXY_QUALITY: 92\n'),
      says: 'lanes/imgproxy.yaml: IMGPROXY_QUALITY = не задан, а в проде 92',
    },
    {
      rule: 'фото поворачивается по EXIF и теряет метаданные',
      changes: edit(IMGPROXY_VALUES, "  IMGPROXY_AUTO_ROTATE: 'true'\n", ''),
      says: "deploy/values-imgproxy.yaml: IMGPROXY_AUTO_ROTATE: 'true'",
    },
    {
      rule: 'потолки пропускают всё, что принимает приложение',
      changes: edit(IMGPROXY_VALUES, "'67108864'", "'5000000'"),
      says: 'IMGPROXY_MAX_SRC_FILE_SIZE 5000000, а приложение принимает файлы до 10000000',
    },
    {
      rule: 'потолки пропускают всё, что принимает приложение',
      changes: edit(IMGPROXY_VALUES, "RESOLUTION: '64'", "RESOLUTION: '40'"),
      says: 'снимок iPhone в 48 Мп не пройдёт',
    },
    {
      rule: 'потолки пропускают всё, что принимает приложение',
      changes: edit(IMGPROXY_VALUES, "DOWNLOAD_TIMEOUT: '20'", "DOWNLOAD_TIMEOUT: '5'"),
      says: 'файл предельного размера не скачается',
    },
    {
      rule: 'потолки пропускают всё, что принимает приложение',
      changes: edit(IMGPROXY_VALUES, "  IMGPROXY_MAX_SRC_RESOLUTION: '64'\n", ''),
      says: 'нет IMGPROXY_MAX_SRC_RESOLUTION',
    },
    ...(
      [
        ["_DOWNLOAD_TIMEOUT: '20'", "_DOWNLOAD_TIMEOUT: '30'", 'скачивание 30 с не меньше всей обработки 30 с'],
        ["IMGPROXY_TIMEOUT: '30'", "IMGPROXY_TIMEOUT: '45'", 'клиент ждёт 40 с, а обработка идёт до 45 с'],
        ['GracePeriodSeconds: 65', 'GracePeriodSeconds: 40', 'грейс пода 40 с не вмещает запрос клиента 40 с'],
        ["STOP_TIMEOUT: '60'", "STOP_TIMEOUT: '50'", 'IMGPROXY_GRACEFUL_STOP_TIMEOUT 50 с меньше двух обработок'],
        ["STOP_TIMEOUT: '60'", "STOP_TIMEOUT: '70'", 'грейс пода 65 с меньше IMGPROXY_GRACEFUL_STOP_TIMEOUT 70 с'],
      ] as const
    ).map(([from, to, says]) => ({
      rule: 'сроки вложены: скачивание < обработка < клиент < грейс пода',
      changes: edit(IMGPROXY_VALUES, from, to),
      says,
    })),
    {
      rule: 'прод читает только свой бакет, дорожка — не его',
      changes: edit(
        IMGPROXY_VALUES,
        'https://my-app-files.example.com/',
        'https://my-app-files.example.com/,https://x/',
      ),
      says: 'IMGPROXY_ALLOWED_SOURCES: https://my-app-files.example.com/',
    },
    {
      rule: 'прод читает только свой бакет, дорожка — не его',
      changes: edit(IMGPROXY_VALUES, "ADDRESSES: 'true'", "ADDRESSES: 'false'"),
      says: 'изнутри кластера адрес бакета частный',
    },
    {
      rule: 'прод читает только свой бакет, дорожка — не его',
      changes: edit(IMGPROXY_VALUES, "REDIRECTS: '0'", "REDIRECTS: '3'"),
      says: "IMGPROXY_MAX_REDIRECTS: '0' — иначе редирект",
    },
    {
      rule: 'прод читает только свой бакет, дорожка — не его',
      changes: edit('lanes/imgproxy.yaml', 'https://my-app-files-dev.', 'https://my-app-files.'),
      says: 'только бакеты дорожки, без https://my-app-files.example.com/',
    },
    {
      rule: 'прод читает только свой бакет, дорожка — не его',
      changes: edit('lanes/imgproxy.yaml', 'https://my-app-files-dev.example.com/', 'https://'),
      says: 'только бакеты дорожки, без https://my-app-files.example.com/',
    },
    {
      rule: 'ключи подписи: у дорожки из .env.test, у прода только в секрете',
      changes: edit('.env.test', 'NUXT_IMGPROXY_KEY=aa11', 'NUXT_IMGPROXY_KEY=секрет'),
      says: '.env.test: NUXT_IMGPROXY_KEY — нужна строка hex',
    },
    {
      rule: 'ключи подписи: у дорожки из .env.test, у прода только в секрете',
      changes: edit('.env.test', 'NUXT_IMGPROXY_SALT=bb22', 'NUXT_IMGPROXY_SALT=cc33'),
      says: 'lanes/imgproxy.yaml: IMGPROXY_SALT не равен',
    },
    {
      rule: 'ключи подписи: у дорожки из .env.test, у прода только в секрете',
      changes: edit(IMGPROXY_VALUES, 'env:\n', "env:\n  IMGPROXY_KEY: 'dd44'\n"),
      says: 'deploy/values-imgproxy.yaml: IMGPROXY_KEY — место ключа прода в секрете пода',
    },
    {
      rule: 'адрес в .env.test — сервис дорожки',
      changes: edit('.env.test', 'http://imgproxy:8080', 'http://127.0.0.1:8080'),
      says: '.env.test: NUXT_IMGPROXY_URL=http://imgproxy:8080',
    },
  ],
  keyboardClicks: [
    ...[
      '<UBadge @click.stop="toggle" />',
      '<UIcon name="i-lucide-x" @click="remove" />',
      '<div @click="open"><p /></div>',
    ].map((markup) => ({
      rule: 'нажать можно и с клавиатуры',
      changes: screen(markup),
      says: `${SCREEN}:2: @click на <`,
    })),
    ...['popover', ':popover="true"'].map((prop) => ({
      rule: 'нажать можно и с клавиатуры',
      changes: screen(`<UNavigationMenu ${prop} />`),
      says: `${SCREEN}:2: a collapsed <UNavigationMenu popover> opens on hover only`,
    })),
    unused('keyboardClicks'),
  ],
  laneBuckets: [
    {
      rule: 'выкатка не знает бакета дорожек',
      changes: edit(DEPLOY, 'publish_assets_bucket: my-app-files', 'publish_assets_bucket: my-app-files-dev'),
      says: 'deploy.yml: назван бакет дорожек my-app-files-dev',
    },
    {
      rule: 'дорожка не знает бакета прода',
      changes: edit('lanes/lane.toml', '[env]', '[env]\nNUXT_DO_SPACES_BUCKET = "my-app-files"'),
      says: 'lanes/lane.toml: назван бакет прода my-app-files',
    },
    {
      rule: 'дорожка не знает бакета прода',
      changes: edit('lanes/lane.toml', '[env]', '[env]\nNUXT_APP_CDN_URL = "https://cdn.example.com"'),
      says: 'lanes/lane.toml: назван бакет прода',
    },
    {
      rule: 'dev-сервер стартует через сторожа бакета',
      changes: edit('lanes/lane.toml', 'bun scripts/assert-dev-bucket.ts NUXT_DO_SPACES_BUCKET && ', ''),
      says: 'lanes/lane.toml: [dev] cmd должен начинаться сторожем',
    },
    {
      rule: 'dev-сервер стартует через сторожа бакета',
      changes: removed('scripts/assert-dev-bucket.ts'),
      says: 'scripts/assert-dev-bucket.ts: сторожа, которого зовёт lanes/lane.toml, нет',
    },
    {
      rule: 'бакет дорожек пускает браузер дорожки и чистит себя сам',
      changes: edit('lanes/spaces/dev-bucket-cors.xml', '<AllowedHeader>x-amz-acl</AllowedHeader>', ''),
      says: 'dev-bucket-cors.xml: нет <AllowedHeader>x-amz-acl</AllowedHeader>',
    },
    {
      rule: 'бакет дорожек пускает браузер дорожки и чистит себя сам',
      changes: edit('lanes/spaces/dev-bucket-cors.xml', 'https://*.lanes', 'https://main.lanes'),
      says: 'dev-bucket-cors.xml: нет <AllowedOrigin>https://*.',
    },
    {
      rule: 'бакет дорожек пускает браузер дорожки и чистит себя сам',
      changes: edit('lanes/spaces/dev-bucket-lifecycle.xml', '<Expiration><Days>7</Days></Expiration>', ''),
      says: 'dev-bucket-lifecycle.xml: нет срока жизни файлов',
    },
  ],
  laneContract: [
    {
      rule: 'поды на своём образе, зависимости ставит Bun',
      changes: edit('lanes/lane.toml', 'build:lanes/runner.Dockerfile', 'lanes/runner:1'),
      says: 'lanes/lane.toml: [image] ref = "build:lanes/runner.Dockerfile"',
    },
    {
      rule: 'поды на своём образе, зависимости ставит Bun',
      changes: edit('lanes/lane.toml', '"bun install"', '"npm ci"'),
      says: 'lanes/lane.toml: [install] cmd = "bun install", marker = "node_modules"',
    },
    {
      rule: 'в раннере нет Node, а пакеты для тестов есть',
      changes: edit('lanes/runner.Dockerfile', '    ffmpeg \\\n', ''),
      says: 'lanes/runner.Dockerfile: не ставит ffmpeg',
    },
    {
      rule: 'в раннере нет Node, а пакеты для тестов есть',
      changes: edit('lanes/runner.Dockerfile', ' && rm -f /usr/local/bin/node /usr/bin/node', ''),
      says: 'lanes/runner.Dockerfile: нет rm -f /usr/local/bin/node',
    },
    {
      rule: 'dev-сервер идёт под Bun и отдаёт настоящую готовность',
      changes: edit('lanes/lane.toml', 'bun --bun node_modules/.bin/nuxt', 'nuxt'),
      says: 'lanes/lane.toml: [dev] cmd должен запускать bun --bun',
    },
    {
      rule: 'dev-сервер идёт под Bun и отдаёт настоящую готовность',
      changes: edit('lanes/lane.toml', '/api/health/ready', '/api/health'),
      says: 'lanes/lane.toml: [dev] health = "/api/health/ready"',
    },
    {
      rule: 'режим задач не задан всей дорожке',
      changes: edit('lanes/lane.toml', '[env]', '[env]\nNUXT_WORKERS = "1"'),
      says: 'lanes/lane.toml: NUXT_WORKERS в [env] включит задачи и в тестах',
    },
    {
      rule: 'дорожка не пишет в Telegram',
      changes: edit('lanes/lane.toml', 'NUXT_TELEGRAM_TOKEN = ""', ''),
      says: 'lanes/lane.toml: NUXT_TELEGRAM_TOKEN = ""',
    },
    {
      rule: 'дорожка не пишет в Telegram',
      changes: {},
      options: { laneContract: { telegram: { NUXT_TELEGRAM_TOKEN: 'адресата подменяет транспорт' } } },
      says: 'NUXT_TELEGRAM_TOKEN: исключение больше не нужно',
    },
    {
      /* It is not in `.env.test`, and the lane gets it from the secrets anyway. */
      rule: 'дорожка не пишет в Telegram',
      changes: edit(
        'nuxt.config.ts',
        '  nitro: { imports: { autoImport: false } },\n',
        "  nitro: { imports: { autoImport: false } },\n  runtimeConfig: { telegramBot: { token: '' } },\n",
      ),
      says: 'lanes/lane.toml: NUXT_TELEGRAM_BOT_TOKEN = ""',
    },
    {
      rule: 'дорожка не пишет в Telegram',
      changes: { 'server/utils/notify.ts': "export const token = process.env['NUXT_TELEGRAM_ALERT_TOKEN']\n" },
      says: 'lanes/lane.toml: NUXT_TELEGRAM_ALERT_TOKEN = ""',
    },
    {
      rule: 'скрипты зовут nuxt, drizzle-kit и playwright через bun --bun',
      changes: edit('package.json', 'bun --bun drizzle-kit', 'drizzle-kit'),
      says: 'package.json: db:generate зовёт drizzle-kit без bun --bun',
    },
  ],
  laneReset: [
    {
      rule: 'сброс гасит задачи и расписания pg-boss',
      changes: removed(RESET),
      says: 'lanes/db-reset.sql: нет — копия прода несёт живые задачи',
    },
    {
      /* A filter by queue would leave the `.lost` jobs alive. */
      rule: 'сброс гасит задачи и расписания pg-boss',
      changes: edit(RESET, "'active');", "'active') and name not like '%.lost';"),
      says: 'нет эталонного блока про pgboss.job',
    },
    {
      rule: 'сброс гасит задачи и расписания pg-boss',
      changes: edit(RESET, 'drop schema pgboss cascade;', 'null;'),
      says: 'нет эталонного блока про pgboss.version',
    },
    {
      rule: 'сброс гасит задачи и расписания pg-boss',
      changes: edit(RESET, '    delete from pgboss.schedule;', '    -- delete from pgboss.schedule;'),
      says: 'нет эталонного блока про pgboss.job',
    },
  ],
  lintConfig: [
    {
      rule: 'основа — общий конфиг пакета',
      changes: edit('.oxlintrc.json', PRESET, './lint-base.json'),
      says: `.oxlintrc.json: extends: ["${PRESET}"]`,
    },
    {
      rule: 'исключено только чужое и сгенерированное',
      changes: edit('.oxlintrc.json', '"drizzle/**/*.ts"', '"test/**"'),
      says: '.oxlintrc.json: ignorePatterns: «test/**» — уберите или назовите причину',
    },
    {
      rule: 'исключено только чужое и сгенерированное',
      changes: {},
      options: { lintConfig: { ignored: { 'vendor/**': 'копия чужого кода' } } },
      says: 'vendor/**: исключение больше не нужно',
    },
    {
      rule: 'общие правила не ослаблены',
      changes: edit('.oxlintrc.json', '"rules": {', '"rules": { "typescript/no-unsafe-type-assertion": "off",'),
      says: '.oxlintrc.json: typescript/no-unsafe-type-assertion снято',
    },
    {
      rule: 'общие правила не ослаблены',
      changes: edit(
        '.oxlintrc.json',
        '"env"',
        '"overrides": [{ "files": ["app/**"], "rules": { "import/no-cycle": ["warn", {}] } }], "env"',
      ),
      says: '.oxlintrc.json: import/no-cycle снято',
    },
    {
      rule: 'общие правила не ослаблены',
      changes: {
        '.oxlintrc.json': `{ "extends": ["${PRESET}", "./lint-program.json"] }\n`,
        'lint-program.json': '{ "rules": { "no-console": "off" } }\n',
      },
      says: '.oxlintrc.json: no-console снято',
    },
    {
      rule: 'общие правила не ослаблены',
      changes: {},
      options: { lintConfig: { weakened: { 'no-console': 'печатает ответ' } } },
      says: 'no-console: исключение больше не нужно',
    },
    {
      rule: 'категории и строгость — общие',
      changes: edit('.oxlintrc.json', '"env"', '"categories": { "style": "warn" }, "env"'),
      says: '.oxlintrc.json: categories.style: "off"',
    },
    {
      /* This key does not come through `extends`, even if the base has it. */
      rule: 'категории и строгость — общие',
      changes: {
        '.oxlintrc.json': `{ "extends": ["${PRESET}", "./lint-base.json"] }\n`,
        'lint-base.json': '{ "options": { "reportUnusedDisableDirectives": "error" } }\n',
      },
      says: '.oxlintrc.json: options.reportUnusedDisableDirectives: "error"',
    },
    {
      rule: 'категории и строгость — общие',
      changes: {
        '.oxlintrc.json': `{ "extends": ["${PRESET}"], "categories": { "style": "warn" },
          "options": { "reportUnusedDisableDirectives": "error" } }\n`,
      },
      says: '.oxlintrc.json: categories.style: "off"',
    },
    {
      rule: 'то, чего extends не приносит, — в самом конфиге',
      changes: { '.oxlintrc.json': `{ "extends": ["${PRESET}"], "env": { "browser": true, "node": true } }\n` },
      says: '.oxlintrc.json: env.es2025: true — через extends не приезжает',
    },
    {
      rule: 'то, чего extends не приносит, — в самом конфиге',
      changes: { '.oxlintrc.json': `{ "extends": ["${PRESET}"], "ignorePatterns": ["node_modules"] }\n` },
      says: '.oxlintrc.json: ignorePatterns без «.output»',
    },
    {
      rule: 'правил из выключенных категорий нет',
      changes: edit(
        '.oxlintrc.json',
        '"rules": { "no-underscore-dangle": ["error", { "allow": ["_count"] }] }',
        '"overrides": [{ "files": ["app/**"], "rules": { "typescript/no-explicit-any": "error" } }]',
      ),
      says: '.oxlintrc.json: typescript/no-explicit-any — его категория выключена целиком',
    },
  ],
  /* All the ways to write it: as an arrow, a reference, a function of one's own, one's own arrow called from
     the handler, an object property and an object method. */
  lockedCommits: [
    {
      rule: 'every dependency is locked as package.json asks for it',
      changes: edit('package.json', 'nuxt-stack#v1.0.0', 'nuxt-stack#v1.0.1'),
      says: 'package.json: @mttzzz/nuxt-stack is github:mttzzz/nuxt-stack#v1.0.1, bun.lock holds github:mttzzz/nuxt-stack#v1.0.0',
    },
    {
      rule: 'every dependency is locked as package.json asks for it',
      changes: edit('package.json', '"ofetch"', '"ofetched"'),
      says: 'package.json: ofetched is ^1.5.1, bun.lock holds nothing',
    },
    {
      rule: 'the archive is of the commit the entry names',
      changes: edit('bun.lock', 'example/kit#1f2e3d4', 'example/kit#5a6b7c8'),
      says: 'bun.lock: @example/kit is 5a6b7c8, but the archive is example-kit-1f2e3d4',
    },
  ],
  liveQueries: [
    ...[
      ['queryKey: [1], queryFn: () => 1', "meta: { live: ['orders'] }"],
      ['queryKey: [1],\n  async queryFn() {\n    return { meta: { live: 1 } }\n  },\n', "meta: { live: ['orders'] }"],
      ["queryFn, meta: { ownFailure: true, note: 'live' }", "meta: { live: ['orders'] }"],
      ["queryFn: () => 1, meta: { live: '' }", 'live is empty'],
      ["queryFn: () => 1, meta: { live: ['orders', 'admins'] }", 'admins tells nobody of its changes'],
      ["queryFn: () => 1, meta: { live: [['order', id]] }", 'order tells nobody of its changes'],
      ["queryFn: () => 1, meta: { live: ['orders', { table: 'admins', of: circle }] }", 'admins tells nobody'],
      ["queryFn: () => 1, meta: { live: [{ table: 'orders' }] }", "{ table: 'orders' } is no table, no row"],
      ["queryFn: () => 1, meta: { live: [{ orders: 'group/new' }] }", "{ orders: 'group/new' } is no table, no row"],
      ["queryFn: () => 1, meta: { live: [{ table: 'orders', days }] }", 'orders says of no change which day it is of'],
      ["queryFn: () => 1, meta: { live: [{ table: 'notice', days }] }", 'notice says of no change which day it is of'],
      ["queryFn: () => 1, refetchInterval: 5000, meta: { live: ['orders'] }", 'refetchInterval beside live'],
    ].map(([read = '', says = '']) => ({
      rule: 'every read names its tables, or a sentence says why not',
      changes: live(`export const orders = (id: string) => queryOptions({ ${read} })\n`),
      says,
    })),
    ...[
      [
        'useQuery({ ...counts(), enabled, meta: { ownFailure: true } })',
        'app/queries/orders.ts:1: this meta takes away the one of ...counts(), with its live: meta: { ...counts().meta, ownFailure: true }',
      ],
      [
        'useInfiniteQuery<Page>(() => ({ ...counts, meta: { ownFailure: true } }))',
        '{ ...counts.meta, ownFailure: true }',
      ],
      ['useQuery(computed(() => { return { ...counts, meta: {} } }))', 'meta: { ...counts.meta }'],
      ['queryClient.prefetchQuery({ ...counts, meta: { every: 5 } })', 'meta: { ...counts.meta, every: 5 }'],
      [
        'useQueries({ queries: computed(() => ids.value.map((id) => ({ ...one(id), meta: { every: 5 } }))) })',
        'meta: { ...one(id).meta, every: 5 }',
      ],
    ].map(([read = '', says = '']) => ({
      rule: 'every read names its tables, or a sentence says why not',
      changes: live(`${read}\n`),
      says,
    })),
    ...[
      [
        "useList<{ done: () => void; more: () => void }>({ url: '/api/orders' })",
        "orders.ts:2: live: ['orders'] — the tables",
      ],
      ['useInfiniteRows({ url, query: () => ({ live: 1 }) })', "live: ['orders'] — the tables"],
      ['rowsOf({ url })', "live: ['orders'] — the tables"],
      ["useList({ url, live: '' })", 'live is empty'],
      ["useList({ url, live: ['orders', 'admins'] })", 'admins tells nobody of its changes'],
      ["useList({ url, live: () => [{ table: 'orders', days: days.value }] })", 'orders says of no change which day'],
    ].map(([call = '', says = '']) => ({
      rule: 'every read names its tables, or a sentence says why not',
      changes: live(`${LIST_IMPORT}export const list = () => ${call}\n`),
      says,
    })),
    {
      rule: 'every read names its tables, or a sentence says why not',
      changes: {
        ...live("queryOptions({ queryFn: () => 1, meta: { live: [{ table: 'items', days }] } })"),
        ...edit(LIVE_TABLES, ITEMS, ofOrders("{ days: 'createdAt' }")),
      },
      says: 'items says of no change which day it is of',
    },
  ],
  liveReads: [
    {
      rule: 'where readers share a run, their sessions are read together',
      changes: {
        'server/api/live.get.ts': 'export default defineLiveRead({ db, access, read })\n',
        'server/plugins/auth.ts': 'export default defineSessionPlugin({ read: (headers) => one(headers) })\n',
      },
      says: 'server/plugins/auth.ts:1: defineLiveRead without readMany',
    },
    ...[
      ["['order']", 'order'],
      ["['orders', 'admins']", 'admins'],
    ].map(([tables = '', name = '']) => ({
      rule: 'what is pushed is made of tables that tell of their changes',
      changes: {
        ...live(''),
        'server/api/live.get.ts': `export default defineLiveRead({\n  db,\n  pushedOn: ${tables},\n  read,\n})\n`,
      },
      says: `server/api/live.get.ts:3: pushedOn: ${name} tells nobody of its changes`,
    })),
  ],
  liveTables: [
    {
      rule: 'every table is watched, or a sentence says why not',
      changes: edit(LIVE_TABLES, "  admins: 'changed by a command, with a new rollout',\n", ''),
      says: 'server/db/users.ts:8: admins is not in defineTables: watch(admins, …), or a sentence why nobody hears of it',
    },
    {
      rule: 'every table is watched, or a sentence says why not',
      changes: {
        ...removed(LIVE_TABLES),
        ...edit('nuxt.config.ts', '  stack: {\n', '  stack: {\n    realtime: true,\n'),
      },
      says: 'nuxt.config.ts: stack.realtime is on, but server/ has no defineTables({ … })',
    },
    {
      rule: 'the list names the tables as the schema does',
      changes: edit(LIVE_TABLES, 'contacts:', 'contact:'),
      says: 'server/realtime-tables.ts:12: contact: the schema has no such table',
    },
    {
      rule: 'the list names the tables as the schema does',
      changes: edit(LIVE_TABLES, 'watch(items,', 'watch(orders,'),
      says: 'server/realtime-tables.ts:9: items watches orders: one word for both',
    },
    {
      rule: 'a stamp of a program is noise, or a page shows it',
      changes: edit(SCHEMA, 'orderId: integer()', 'syncedAt: timestamp(), orderId: integer()'),
      says: "server/realtime-tables.ts:9: items.syncedAt reads like a stamp of a program, and every new one is told as a change: watch(…, { noise: ['syncedAt'] })",
    },
    {
      rule: 'a stamp of a program is noise, or a page shows it',
      changes: edit(SCHEMA, 'orderId: integer()', "seen: timestamp('last_seen_at'), orderId: integer()"),
      says: 'items.seen reads like a stamp of a program',
    },
    {
      rule: 'a stamp of a program is noise, or a page shows it',
      changes: {},
      options: { liveTables: { shown: { 'items.syncedAt': 'the list says how old it is' } } },
      says: 'items.syncedAt',
    },
    {
      rule: 'a stamp of a program is noise, or a page shows it',
      changes: {
        ...edit(SCHEMA, 'orderId: integer()', 'syncedAt: timestamp(), orderId: integer()'),
        /* What is noise in the owner is none in the child. */
        ...edit(LIVE_TABLES, ITEMS, ofOrders("{ noise: ['syncedAt'] }")),
      },
      says: 'items.syncedAt reads like a stamp of a program',
    },
    {
      rule: 'a stamp of a program is noise, or a page shows it',
      changes: {
        ...edit(SCHEMA, 'orderId: integer()', 'syncedAt: timestamp(), orderId: integer()'),
        [LIVE_TABLES]: GREEN[LIVE_TABLES]!.replace(ITEMS, 'items: item,').replace(
          'export const tables',
          "const item = watch(items, ['orderId'], () => ['all'])\nexport const tables",
        ),
      },
      says: 'server/realtime-tables.ts:10: items.syncedAt reads like a stamp of a program',
    },
    {
      rule: 'the list names the tables as the schema does',
      changes: edit(LIVE_TABLES, ITEMS, ofOrders().replace('watchOf(items', 'watchOf(orders')),
      says: 'server/realtime-tables.ts:9: items watches orders: one word for both',
    },
    {
      rule: 'a watched table is not emptied to be filled again',
      changes: { ...edit(LIVE_TABLES, ITEMS, ofOrders()), 'server/utils/sync.ts': REWRITTEN },
      says: 'server/utils/sync.ts:4: items is deleted and inserted again',
    },
    {
      rule: 'a watched table is not emptied to be filled again',
      changes: { 'server/utils/sync.ts': REWRITTEN },
      says: 'server/utils/sync.ts:4: items is deleted and inserted again, which tells of every row though none has changed',
    },
    ...[
      [EMPTY, 'if (rows.length > 0) await tx.insert(items).values(rows.map(toItem))'],
      ['if (isWhole(order, { deep: true })) {', EMPTY, 'await tx.insert(items).values(rows)', '}'],
      ['for (const order of orders) {', EMPTY, 'await tx.insert(items).values(rows)', '}'],
      [EMPTY, 'for (const row of rows) await tx.insert(items).values(row)'],
      ['switch (kind) {', "case 'all':", EMPTY, 'await tx.insert(items).values(rows)', '}'],
      ['try {', EMPTY, 'await Promise.all([tx.insert(items).values(rows)])', '} finally { done() }'],
      /* An order that does not bound what is deleted, or stands in the statement for something else. */
      [
        'await tx.delete(items).where(or(lt(items.id, 9), eq(items.orderId, order)))',
        'await tx.insert(items).values(rows)',
      ],
      [
        'await tx.delete(items).where(and(eq(items.orderId, order), not(lt(items.id, 9))))',
        'await tx.insert(items).values(rows)',
      ],
      [
        'await tx.delete(items).where(inOrder(order)).returning({ isOld: lt(items.id, 9) })',
        'await tx.insert(items).values(rows)',
      ],
    ].map((lines) => ({
      rule: 'a watched table is not emptied to be filled again',
      changes: syncing(...lines),
      says: `server/utils/sync.ts:${String(lines.findIndex((line) => line.includes('insert')) + 2)}: items is deleted and inserted again`,
    })),
  ],
  manifestReload: [
    "nuxtApp.hook('app:manifest:update', () => reloadNuxtApp())\n",
    "nuxtApp.hooks.hook('app:manifest:update', reloadNuxtApp)\n",
    "function refresh() {\n  reloadNuxtApp({ ttl: 0 })\n}\nnuxtApp.hook('app:manifest:update', refresh)\n",
    "const refresh = () => reloadNuxtApp()\nnuxtApp.hook('app:manifest:update', () => refresh())\n",
    "defineNuxtPlugin({ hooks: { 'app:manifest:update': () => reloadNuxtApp() } })\n",
    "defineNuxtPlugin({ hooks: {\n  'app:manifest:update'() {\n    reloadNuxtApp()\n  },\n} })\n",
    "nuxtApp.hook('app:manifest:update', () => window.location.reload())\n",
  ].map((text) => ({
    rule: 'обработчик app:manifest:update не перезагружает сам',
    changes: reload(text),
    says: `${PLUGIN}:`,
  })),
  mutationFrames: [
    {
      rule: 'каждая мутация шлёт кадр',
      changes: edit(CREATE, "  emitChanged('Order')\n", "  // emitChanged('Order')\n"),
      says: 'server/api/orders/index.post.ts: нет emit*',
    },
    {
      rule: 'каждая мутация шлёт кадр',
      changes: { 'server/plugins/sync.ts': 'export default () => undefined\n' },
      says: 'server/plugins/sync.ts: нет emit*',
    },
    {
      rule: 'кадр — после коммита',
      changes: edit(CREATE, 'transaction(async () => undefined)', "transaction(async () => emitChanged('Order'))"),
      says: `${CREATE}:7: кадр внутри транзакции`,
    },
    {
      rule: 'исключения ещё нужны',
      changes: { 'server/plugins/auth.ts': "emitChanged('User')\n" },
      says: 'server/plugins/auth.ts: исключение больше не нужно',
    },
  ],
  migrations: [
    {
      rule: 'для каждой правки схемы есть миграция',
      changes: { 'drizzle.config.ts': DRIZZLE_CONFIG },
      says: 'drizzle/0000_init: нет snapshot.json, сверить схему не с чем',
    },
    {
      rule: 'для каждой правки схемы есть миграция',
      changes: { 'drizzle.config.ts': DRIZZLE_CONFIG, 'drizzle/0000_init/snapshot.json': '{ "version": "7" }' },
      says: 'drizzle.config.ts: {"code":',
    },
  ],
  migrationJob: [
    {
      rule: 'бандл собирают после Nuxt, во всех режимах',
      changes: edit(
        'package.json',
        'bun --bun nuxt build && bun build scripts/migrate.ts --target=bun --outfile=.output/migrate.mjs',
        'bun build scripts/migrate.ts --target=bun --outfile=.output/migrate.mjs && bun --bun nuxt build',
      ),
      says: 'package.json: build:host после nuxt build должен собирать --outfile=.output/migrate.mjs',
    },
    {
      rule: 'бандл собирают после Nuxt, во всех режимах',
      changes: edit('Dockerfile', '.output/migrate.mjs', '.output/migrator.mjs'),
      says: 'Dockerfile: после сборки Nuxt нужен RUN с --outfile=.output/migrate.mjs',
    },
    {
      rule: 'образ проверяет, что бандл приехал, и несёт миграции',
      changes: edit('Dockerfile.host', ' && test -f ./migrate.mjs', ''),
      says: 'Dockerfile.host: нет проверки RUN test -f ./migrate.mjs',
    },
    {
      rule: 'образ проверяет, что бандл приехал, и несёт миграции',
      changes: edit('Dockerfile', 'COPY --from=build --chown=bun:bun /app/drizzle ./drizzle\n', ''),
      says: 'Dockerfile: каталог drizzle должен лечь в ./drizzle',
    },
    {
      rule: 'берёт секрет, в котором лежит адрес базы',
      changes: edit(VALUES, 'name: my-app-env-secret', 'name: old-app-env-secret'),
      says: 'deploy/values.yaml: в app.migrations.envFrom нет secretRef my-app-env-secret',
    },
    {
      rule: 'берёт секрет, в котором лежит адрес базы',
      changes: {},
      options: { migrationJob: { secret: 'my-app-migrator-env-secret' } },
      says: 'deploy/values.yaml: в app.migrations.envFrom нет secretRef my-app-migrator-env-secret',
    },
    {
      rule: 'падает по своему сроку раньше, чем helm перестанет ждать',
      changes: edit(VALUES, 'activeDeadlineSeconds: 600', 'activeDeadlineSeconds: 700'),
      says: 'activeDeadlineSeconds 700 и старт пода не помещаются в ожидание helm 720 с',
    },
    {
      rule: 'расписания pg-boss ведёт один релиз',
      changes: { 'deploy/release.worker.yaml': GREEN[VALUES] },
      says: 'нужен ровно в одном релизе приложения, сейчас — в 2',
    },
    {
      rule: 'под готов только после проверки базы и шины',
      changes: edit(VALUES, 'readinessProbePath: /api/health/ready', 'readinessProbePath: /api/health'),
      says: 'deploy/values.yaml: readinessProbePath: /api/health/ready',
    },
  ],
  nitroEntry: [
    {
      rule: 'установлен Nitro, с входом которого сверен nuxt-stack',
      changes: { 'node_modules/nitro/dist/presets/bun/runtime/bun.mjs': 'serve()\n' },
      says: 'nitro 3.0.0: вход пресета bun изменился',
    },
  ],
  oldChunks: [
    {
      rule: 'the build is published by the package',
      changes: { 'scripts/publish-assets.ts': "import { createStorage } from '@mttzzz/nuxt-stack/storage'\n" },
      says: 'scripts/publish-assets.ts: publish the build with `publishAssets`',
    },
    {
      rule: 'the build is published by the package',
      changes: removed('scripts/publish-assets.ts'),
      says: 'scripts/publish-assets.ts: publish the build with `publishAssets`',
    },
    {
      rule: 'вкладка, открытая до выкатки, найдёт свои чанки',
      changes: edit('nuxt.config.ts', OLD_CHUNKS, ''),
      says: 'nuxt.config.ts: ни CDN, ни stack.deployGuard.oldChunksFrom — вкладка, открытая до выкатки, не найдёт',
    },
    {
      rule: 'вкладка, открытая до выкатки, найдёт свои чанки',
      changes: edit(DEPLOY, 'publish_assets_cdn: true', 'publish_assets_cdn: false'),
      says: 'deploy.yml: publish_assets_cdn: true — иначе в бакете oldChunksFrom нет ни одного чанка',
    },
    {
      rule: 'вкладка, открытая до выкатки, найдёт свои чанки',
      changes: edit(DEPLOY, 'publish_assets_bucket: my-app-files', 'publish_assets_bucket: my-app'),
      says: 'deploy.yml: publish_assets_bucket «my-app», а сервер ищет чанки в https://my-app-files.example.com',
    },
    {
      rule: 'вкладка, открытая до выкатки, найдёт свои чанки',
      changes: edit(DEPLOY, '      publish_assets_bucket: my-app-files\n', ''),
      says: 'deploy.yml: publish_assets_bucket «», а сервер ищет чанки',
    },
    {
      rule: 'вкладка, открытая до выкатки, найдёт свои чанки',
      changes: edit(VALUES, 'env:\n', 'env:\n  NUXT_APP_CDN_URL: https://cdn.example.com\n'),
      says: 'oldChunksFrom лишний: чанки прошлых сборок есть на CDN https://cdn.example.com',
    },
    {
      rule: 'своя сетевая политика пускает под к бакету',
      changes: { ...SPACES, ...egress(INTERNET) },
      says: `${VALUES}: networkPolicy.egress не пускает на порт 443 частных адресов`,
    },
    {
      rule: 'своя сетевая политика пускает под к бакету',
      changes: { ...SPACES, ...egress(VPC_SPACES.replace('443', '5432')) },
      says: `${VALUES}: networkPolicy.egress не пускает на порт 443 частных адресов`,
    },
  ],
  pageWeight: [
    ...(
      [
        ['<OrderChart />', 'Unovis — <LazyOrderChart>'],
        ['<UModal title="Срок"><template #body><UCalendar /></template></UModal>', 'UCalendar — <LazyUCalendar>'],
        [
          '<UPopover><UButton label="Срок" /><template #content><OrderDate /></template></UPopover>',
          'UCalendar — <LazyOrderDate>',
        ],
      ] as const
    ).map(([markup, says]) => ({
      rule: 'страница не ждёт графиков и содержимого закрытых окон',
      changes: {
        ...screen(markup),
        'app/components/order-date.vue': '<template>\n  <UCalendar />\n</template>\n',
        ...edit(
          '.nuxt/components.d.ts',
          'export const AppLogo',
          'export const OrderDate: typeof import("../app/components/order-date.vue").default\nexport const AppLogo',
        ),
      },
      says: `${SCREEN}:2: ${says}`,
    })),
    {
      /* The fix goes into the date field itself, not into every window that contains it. */
      rule: 'страница не ждёт графиков и содержимого закрытых окон',
      changes: {
        ...screen('<UModal title="Срок"><template #body><OrderTitle /></template></UModal>'),
        'app/components/order-title.vue':
          '<template>\n  <UPopover>Срок<template #content><UCalendar /></template></UPopover>\n</template>\n',
      },
      says: 'app/components/order-title.vue:2: UCalendar — <LazyUCalendar>',
    },
    {
      rule: 'страница не ждёт графиков и содержимого закрытых окон',
      changes: { [SCREEN]: "<script setup>\nimport { VisDonut } from '@unovis/vue/components/donut'\n</script>\n" },
      says: `${SCREEN}:1: Unovis — вынесите в компонент`,
    },
    unused('pageWeight'),
  ],
  pgBossOnly: [
    {
      rule: 'Bull не установлен',
      changes: edit('package.json', '"nuxt": ', '"bullmq": "^5.0.0",\n    "nuxt": '),
      says: 'package.json: bullmq — задачи ставит pg-boss',
    },
    {
      rule: 'cron и задачи Nitro выключены',
      changes: edit('nuxt.config.ts', '  stack: {', '  $production: { nitro: { scheduledTasks: {} } },\n  stack: {'),
      says: 'nuxt.config.ts: $production.nitro.scheduledTasks',
    },
    {
      rule: 'cron и задачи Nitro выключены',
      changes: edit('nuxt.config.ts', 'autoImport: false } }', 'autoImport: false }, experimental: { tasks: true } }'),
      says: 'nuxt.config.ts: nitro.experimental.tasks',
    },
    {
      rule: 'cron и задачи Nitro выключены',
      changes: { 'server/tasks/cleanup.ts': 'export default {}\n' },
      says: 'server/tasks: задачи Nitro',
    },
  ],
  pgBossPin: [
    {
      rule: 'версия точная и установлена именно она',
      changes: edit('package.json', '"pg-boss": "12.43.0"', '"pg-boss": "^12.43.0"'),
      says: 'package.json: pg-boss ^12.43.0 — нужна точная версия',
    },
    {
      rule: 'версия точная и установлена именно она',
      changes: { 'node_modules/pg-boss/package.json': '{ "version": "12.40.0" }' },
      says: 'node_modules: pg-boss 12.40.0, а в package.json 12.43.0',
    },
  ],
  playwright: [
    {
      rule: 'Playwright ровно той версии, что у nuxt-stack',
      changes: edit('package.json', '"@playwright/test": "', '"@playwright/test": "^'),
      says: 'package.json: @playwright/test ^',
    },
    {
      rule: 'Playwright ровно той версии, что у nuxt-stack',
      changes: { 'services/crawler/package.json': '{ "dependencies": { "playwright-core": "1.50.0" } }' },
      says: 'services/crawler/package.json: playwright-core 1.50.0 — нужна ',
    },
    {
      rule: 'исключения ещё нужны',
      changes: {},
      options: { playwright: { except: { 'services/crawler/package.json': 'ходит в чужой браузер' } } },
      says: 'services/crawler/package.json: исключение больше не нужно',
    },
  ],
  pinnedVersions: [
    {
      rule: 'каждый пин на месте, и все его строки сходятся',
      changes: edit('lanes/imgproxy.yaml', IMGPROXY, IMGPROXY.replace('v4.0.28', 'v4.0.27')),
      says: 'пин «imgproxy» разошёлся: services/imgproxy/Dockerfile:1 = 4.0.28, lanes/imgproxy.yaml:9 = 4.0.27',
    },
    {
      rule: 'каждый пин на месте, и все его строки сходятся',
      changes: {
        'scripts/deps-pins.ts': `export default [{
  id: 'tool', title: 'tool', latest: async () => '1.0.0',
  sites: [{ files: 'Dockerfile', pattern: /^ARG TOOL_VERSION=(?<v>.+)$/u }],
}]\n`,
      },
      says: 'Dockerfile: нет строки /^ARG TOOL_VERSION=(?<v>.+)$/u — пин «tool» переехал',
    },
    ...(
      [
        ['services/tool/Dockerfile', 'FROM redis:8\n', 'services/tool/Dockerfile:1: redis — заведите пин'],
        ['services/tool/Dockerfile', 'FROM scratch\nARG TOOL_VERSION=1.2.3\n', 'Dockerfile:2: ARG TOOL_VERSION'],
        ['services/tool/Dockerfile', 'FROM oven/bun:1.5\n', 'services/tool/Dockerfile:1: oven/bun'],
        [
          'lanes/db.yaml',
          'spec:\n  image: example.com:5000/postgres:18\n',
          'lanes/db.yaml:2: example.com:5000/postgres',
        ],
        [
          '.github/workflows/lint.yml',
          `jobs:\n  lint:\n    steps:\n      - uses: actions/cache@${TEMPLATE_SHA} # v4\n`,
          '.github/workflows/lint.yml:4: actions/cache',
        ],
      ] as const
    ).map(([file, text, says]) => ({
      rule: 'каждая внешняя версия под присмотром пина',
      changes: { [file]: text },
      says,
    })),
    {
      rule: 'исключения ещё нужны',
      changes: {},
      options: { pinnedVersions: { except: { redis: 'обновляется вместе с кластером' } } },
      says: 'redis: исключение больше не нужно',
    },
  ],
  prePush: [
    {
      rule: 'пути команд существуют',
      changes: edit('package.json', './test/unit/reload.test.ts', './test/unit/renamed.test.ts'),
      says: 'test/unit/renamed.test.ts — такого пути нет',
    },
    {
      rule: 'тесты, которых не видит --changed, идут отдельной командой',
      changes: edit('package.json', ' ./test/unit/reload.test.ts', ''),
      says: 'test/unit/reload.test.ts: читает файлы проекта',
    },
    {
      rule: 'тесты, которых не видит --changed, идут отдельной командой',
      changes: edit('lefthook.yml', '    - name: project', '    - name: project\n      skip: true'),
      says: 'test/unit/infra/guards.test.ts: читает файлы проекта',
    },
    /* The set that `nuxt-stack check` sees is the same commands: the rules about them apply here too. */
    {
      rule: 'пути команд существуют',
      changes: oneStep('bun run check', { 'test:component': 'bun test ./test/component' }),
      says: 'test/component — такого пути нет',
    },
    {
      rule: 'тесты, которых не видит --changed, идут отдельной командой',
      changes: oneStep('bun run check', { 'test:unit': 'bun test ./test/unit --changed=main' }, []),
      says: 'test/unit/infra/guards.test.ts: читает файлы проекта',
    },
    {
      rule: 'команда без --changed не ждёт правок в отдельных каталогах',
      changes: edit('package.json', "-- . ':(exclude)docs'", '-- deploy lanes'),
      says: 'package.json: bun test идёт только на правку «deploy lanes»',
    },
  ],
  publicPages: [
    {
      rule: 'открытая без входа страница названа с причиной',
      changes: publicPage("access: 'public'"),
      says: 'app/pages/join.vue: открыта без входа',
    },
    {
      rule: 'в списке только открытые страницы',
      changes: {},
      options: { publicPages: { 'app/pages/index.vue': 'главная' } },
      says: 'app/pages/index.vue: исключение больше не нужно',
    },
    {
      rule: 'открытая страница не требует права',
      changes: publicPage("access: 'public', ability: 'viewUsers'"),
      says: "и access: 'public', и ability",
    },
  ],
  authLog: [
    {
      rule: 'у betterAuth не задан logger.level',
      changes: {
        'server/utils/sign-in.ts':
          "export const auth = betterAuth({\n  logger: { log: (level: string) => print({ level }), level: 'warn' },\n})\n",
      },
      says: 'server/utils/sign-in.ts:1: logger.level у betterAuth',
    },
  ],
  messages: [
    {
      rule: 'every language has the same keys',
      changes: languages({ [MESSAGES]: '{ "orders": { "title": "Pedidos" } }' }),
      says: 'es: no «orders.count», another language has it',
    },
    ...["$t('orders.gone')", '$t("orders.gone", { n: 1 })'].map((call) => ({
      rule: 'a key in the code exists',
      changes: languages(screen(`<p>{{ ${call} }}</p>`)),
      says: `${SCREEN}: «orders.gone» is in no message file`,
    })),
    {
      rule: 'a word of the package said another way is one it has',
      changes: languages({
        [MESSAGES]: '{ "orders": { "title": "P", "count": "C" }, "stack": { "signin": { "codeHint": "Spam" } } }',
      }),
      says: 'es: the package has no word «stack.signin.codeHint»',
    },
    ...[
      "$t(isNew ? 'orders.title' : 'orders.gone')",
      "$t(isNew ? 'orders.gone' : 'orders.title')",
      "i18n?.t('orders.gone')",
    ].map((call) => ({
      rule: 'a key in the code exists',
      changes: languages(screen(`<p>{{ ${call} }}</p>`)),
      says: `${SCREEN}: «orders.gone» is in no message file`,
    })),
    {
      rule: 'a key in the code exists',
      changes: languages(screen('<i18n-t keypath="orders.gone" />')),
      says: `${SCREEN}: «orders.gone» is in no message file`,
    },
  ],
  readNotice: [
    {
      rule: 'в каркасе есть полоска «Не удалось загрузить»',
      changes: QUERY_CLIENT,
      says: 'app/: нет ни <UDashboardNavbar>, ни полоски из @mttzzz/nuxt-stack/query/notice',
    },
  ],
  rejectedFiles: [
    ...[
      '<UFileUpload accept="image/*" />',
      '<UFileUpload accept=".pdf"><template #leading><UIcon /></template></UFileUpload>',
    ].map((markup) => ({
      rule: 'об отвергнутом файле сказано',
      changes: screen(markup),
      says: `${SCREEN}:2: <UFileUpload accept> без @reject`,
    })),
    unused('rejectedFiles'),
  ],
  fetchDeadline: [
    ...(
      [
        ["fetch('https://example.com/rates')", 'запрос без срока'],
        ['fetch(url)', 'запрос без срока'],
        ["$fetch<string>(url, { method: 'POST', body: { days: 1 } })", 'запрос без срока'],
        ["$fetch('rates', { baseURL: url })", 'запрос без срока'],
        ['$fetch(url, { headers: { ...auth }, body: { signal: 5 } })', 'запрос без срока'],
        ['$fetch<string>(url, { retry: 1, timeout: 5_000 })', 'timeout кончается на заголовках'],
        ['$fetch(url, { signal, timeout })', 'timeout кончается на заголовках'],
        ['ofetch(url, { ...options, timeout: 5_000 })', 'timeout кончается на заголовках'],
        ['$fetch.create({ baseURL: url, timeout: 5_000 })', 'timeout кончается на заголовках'],
      ] as const
    ).map(([code, says]) => ({
      rule: 'у каждого есть срок',
      changes: {
        'server/utils/rates.ts': `import { $fetch } from 'ofetch'\n\nexport const rates = (url: string) => ${code}\n`,
      },
      says: `server/utils/rates.ts:3: ${says}`,
    })),
    {
      rule: 'у каждого есть срок',
      changes: {
        [SCREEN]: "<script setup>\nconst load = () => $fetch('/api/orders', { timeout: 5_000 })\n</script>\n",
      },
      says: `${SCREEN}:2: timeout кончается на заголовках`,
    },
    unused('fetchDeadline'),
  ],
  routerParams: [
    {
      rule: 'сегмент читается с { decode: true }',
      changes: edit(ORDERS, "getRouterParam(event, 'id', { decode: true })", "getRouterParam(event, 'id')"),
      says: `${ORDERS}:19: getRouterParam(…, { decode: true })`,
    },
    {
      rule: 'сегмент читается с { decode: true }',
      changes: edit(
        ORDERS,
        "getRouterParam(event, 'id', { decode: true })",
        'getValidatedRouterParams(event, schema.parse)',
      ),
      says: `${ORDERS}:19: getValidatedRouterParams(…, { decode: true })`,
    },
  ],
  routeShape: [
    {
      rule: 'каждый маршрут — реэкспорт из модуля',
      changes: edit(
        'server/routes/feed.get.ts',
        "'~~/server/modules/orders'",
        "'~~/server/modules/orders/orders-feed'",
      ),
      says: 'server/routes/feed.get.ts: export { <ручка> as default }',
    },
    {
      rule: 'списки glue и pending не устарели',
      changes: { 'server/api/legacy.get.ts': GREEN['server/routes/feed.get.ts'] },
      says: 'server/api/legacy.get.ts: уже реэкспорт — уберите из списка',
    },
    {
      rule: 'списки glue и pending не устарели',
      changes: removed('server/api/health/ready.get.ts'),
      says: 'server/api/health/ready.get.ts: такого файла нет',
    },
  ],
  search: [
    {
      rule: 'проект сказал, виден ли он в поиске',
      changes: edit('nuxt.config.ts', '    search: false,\n', ''),
      says: 'nuxt.config.ts: нет stack.search',
    },
  ],
  selfHostedFonts: [
    {
      rule: 'сборка и страница не ходят за шрифтами в сеть',
      changes: edit('nuxt.config.ts', "href: '/icon.svg'", "href: 'https://fonts.googleapis.com/css2?family=Example'"),
      says: 'nuxt.config.ts: app.head ссылается на Google Fonts',
    },
    {
      rule: 'сборка и страница не ходят за шрифтами в сеть',
      changes: edit('nuxt.config.ts', '    npm: { remote: false },\n', ''),
      says: "nuxt.config.ts: fonts: { provider: 'npm', npm: { remote: false } }",
    },
    {
      rule: 'файлы семейств установлены',
      changes: edit('package.json', '"@example/font": "5.2.8"', '"@example/font": "^5.2.8"'),
      says: 'package.json: @example/font ^5.2.8 — нужна точная версия',
    },
    {
      rule: 'файлы семейств установлены',
      changes: removed('node_modules/@example/font/files/example-cyrillic-wght-normal.woff2'),
      says: 'нет файла для набора cyrillic',
    },
    {
      rule: 'файлы семейств установлены',
      changes: edit('nuxt.config.ts', "weights: ['200 800']", 'weights: [400]'),
      says: 'nuxt.config.ts: шрифт Example: weights «400»',
    },
  ],
  sentryIgnore: [
    {
      rule: 'настоящие ошибки доходят',
      changes: edit('nuxt.config.ts', '/^Widget is not ready$/u', "'no response'"),
      says: 'глушит «FetchError: [GET] "/api/items": <no response> signal timed out»',
    },
    {
      rule: 'сетевые сбои глушит ignoreNetworkErrors, а не свои шаблоны',
      changes: edit('nuxt.config.ts', '/^Widget is not ready$/u', '/^TypeError: Failed to fetch$/u'),
      says: 'замените на stack.sentry.ignoreNetworkErrors: true',
    },
    {
      rule: 'сетевые сбои глушит ignoreNetworkErrors, а не свои шаблоны',
      changes: edit('nuxt.config.ts', '/^Widget is not ready$/u', '/<no response> Load failed$/u'),
      says: 'замените на stack.sentry.ignoreNetworkErrors: true',
    },
  ],
  serverImports: [
    {
      rule: 'автоимпорт Nitro выключен',
      changes: edit('nuxt.config.ts', 'autoImport: false', 'autoImport: true'),
      says: 'nuxt.config.ts: nitro.imports.autoImport должен быть false',
    },
    {
      /* Without the package module nothing turns auto-import off. */
      rule: 'автоимпорт Nitro выключен',
      changes: {
        'nuxt.config.ts': GREEN['nuxt.config.ts']
          ?.replace('  nitro: { imports: { autoImport: false } },\n', '')
          .replace(", '@mttzzz/nuxt-stack'", ''),
      },
      says: 'nuxt.config.ts: nitro.imports.autoImport должен быть false',
    },
    {
      rule: 'h3, nitropack и #imports сервер не импортирует',
      changes: edit('server/middleware/headers.ts', "from 'nitro'", "from 'h3'"),
      says: 'server/middleware/headers.ts: вместо h3, nitropack и #imports',
    },
    {
      rule: 'h3, nitropack и #imports сервер не импортирует',
      changes: edit('server/middleware/headers.ts', "from 'nitro'", "from 'nitro/h3'"),
      says: 'server/middleware/headers.ts: nitro/h3 — только там',
    },
    {
      rule: 'h3, nitropack и #imports сервер не импортирует',
      changes: { 'server/plugins/auth.ts': 'export {}\n' },
      says: 'server/plugins/auth.ts: исключение больше не нужно',
    },
    {
      rule: 'настройки читают через обёртку',
      changes: edit('server/modules/orders/orders-feed.ts', '() => $fetch', '() => useRuntimeConfig() && $fetch'),
      says: 'server/modules/orders/orders-feed.ts: useRuntimeConfig — только в server/runtime-config.ts',
    },
    {
      rule: '$fetch приходит из ofetch',
      changes: edit('server/modules/orders/orders-feed.ts', "import { $fetch } from 'ofetch'\n", ''),
      says: "server/modules/orders/orders-feed.ts: import { $fetch } from 'ofetch'",
    },
  ],
  serverModules: [
    {
      rule: 'каталоги — ровно модули матрицы',
      changes: { 'server/modules/billing/index.ts': "export { pay } from './pay'\n" },
      says: 'server/modules/billing: такого модуля нет в матрице allowed',
    },
    {
      rule: 'каталоги — ровно модули матрицы',
      changes: {},
      options: { serverModules: { ...MODULES, allowed: { ...MODULES.allowed, billing: [] } } },
      says: 'allowed: модуля billing нет в server/modules',
    },
    {
      rule: 'матрица без циклов',
      changes: {},
      options: { serverModules: { allowed: { files: ['identity'], identity: ['orders'], orders: ['files'] } } },
      says: 'files → identity → orders → files',
    },
    {
      rule: 'модуль берёт только модули из матрицы',
      changes: edit(ORDERS, "import { db } from '../../db/client'", "import { currentUser as db } from '../identity'"),
      says: `${ORDERS}: «../identity» — orders → identity: такой стрелки в матрице нет`,
    },
    {
      rule: 'модуль берёт только модули из матрицы',
      changes: edit(ORDERS, "import type { StoredFile } from '~~", "import { readUpload as StoredFile } from '~~"),
      says: `${ORDERS}: «~~/server/modules/files» — orders → files: только import type`,
    },
    {
      rule: 'чужой модуль импортируют только через вход',
      changes: {
        'test/integration/orders.test.ts': "export type { StoredFile } from '~~/server/modules/files/upload'\n",
      },
      says: 'test/integration/orders.test.ts: «~~/server/modules/files/upload» — внутренности модуля files',
    },
    {
      rule: 'вход только называет, что модуль отдаёт',
      changes: { 'server/modules/orders/index.ts': "export * from './orders-list'\n" },
      says: "server/modules/orders/index.ts: кроме export { … } from './…' в нём есть «export * from",
    },
    {
      rule: 'вход только называет, что модуль отдаёт',
      changes: { [REGISTRY]: "import { addAdmin } from './admins'\n\nexport const addOwner = addAdmin\n" },
      says: `${REGISTRY}: кроме export { … } from './…' в нём есть «import { addAdmin }`,
    },
    {
      rule: 'дополнительный вход не тянет за собой сервер',
      changes: edit(REGISTRY, "'./admins'", "'./current-user'"),
      says: `${REGISTRY}: тянет server/db/client.ts`,
    },
    /* Two files away from the entry point. */
    ...[
      '#imports',
      '#my-module/config',
      '@better-auth/utils/hash',
      '@nuxt/kit',
      'better-auth/crypto',
      'h3',
      'nitro',
      'nitropack/runtime',
      'nuxt/server',
    ].map((specifier) => ({
      rule: 'дополнительный вход не тянет за собой сервер',
      changes: edit('server/modules/identity/hash.ts', 'node:crypto', specifier),
      says: `${REGISTRY}: тянет ${specifier} (через server/modules/identity/hash.ts)`,
    })),
    ...(
      [
        ['server/utils/report.ts', "export { ordersList } from '~~/server/modules/orders'", '~~/server/modules/orders'],
        ['server/db/stored.ts', "export type { StoredFile } from '../modules/files'", '../modules/files'],
        ['server/utils/socket.ts', "export const load = () => import('../routes/feed.get')", '../routes/feed.get'],
        /* A way around: the module uses the session, the session uses sign-in, and sign-in uses the module again. */
        ['server/utils/session.ts', "export { auth } from './auth'", './auth'],
        ['shared/types/session.d.ts', "export type { auth } from '~~/server/utils/auth'", '~~/server/utils/auth'],
      ] as const
    ).map(([file, text, specifier]) => ({
      rule: 'платформа не импортирует модули и то, что над ними',
      changes: { [file]: `${text}\n` },
      says: `${file}: «${specifier}» — `,
    })),
    ...(
      [
        ['../../middleware/headers', {}],
        ['../../plugins/auth', {}],
        ['../../tasks/cleanup', {}],
        ['~~/server/utils/auth', {}],
        ['~~/server/oauth', { 'server/oauth/index.ts': 'ручки входа' }],
        ['~~/shared/types/auth', { 'shared/types/auth.d.ts': 'тип сессии' }],
      ] as const
    ).map(([specifier, above]) => ({
      rule: 'модуль не импортирует то, что над ним',
      changes: { [FEED]: `export type { Thing } from '${specifier}'\n` },
      options: { serverModules: { ...MODULES, above: { ...MODULES.above, ...above } } },
      says: `${FEED}: «${specifier}» — `,
    })),
    {
      rule: 'исключения ещё нужны',
      changes: { 'server/utils/auth.ts': 'export const auth = {}\n' },
      says: 'server/utils/auth.ts: исключение больше не нужно',
    },
    {
      /* The plugin is above the modules even without the list. */
      rule: 'исключения ещё нужны',
      changes: {},
      options: { serverModules: { ...MODULES, above: { ...MODULES.above, 'server/plugins/auth.ts': 'плагин' } } },
      says: 'server/plugins/auth.ts: исключение больше не нужно',
    },
    {
      rule: 'исключения ещё нужны',
      changes: { 'server/utils/live.ts': 'export const deliver = () => undefined\n' },
      says: 'server/utils/live.ts: исключение больше не нужно',
    },
  ],
  serviceAccountToken: [
    {
      rule: 'не монтируется ни в один релиз',
      changes: edit(IMGPROXY_VALUES, '  automountServiceAccountToken: false\n', ''),
      says: 'deploy/values-imgproxy.yaml: app.automountServiceAccountToken: false',
    },
  ],
  sharpMusl: [
    {
      rule: 'musl-сборки объявлены прямыми зависимостями нужных версий',
      changes: edit('package.json', '"@img/sharp-linuxmusl-x64": "0.35.6"', '"@img/sharp-linuxmusl-x64": "0.35.5"'),
      says: 'package.json: dependencies["@img/sharp-linuxmusl-x64"] = 0.35.5, а sharp ждёт 0.35.6',
    },
  ],
  shutdownBudget: [
    {
      rule: 'terminationGracePeriodSeconds вмещает паузу, дренаж и запас',
      changes: edit(VALUES, 'GracePeriodSeconds: 60', 'GracePeriodSeconds: 59'),
      says: 'deploy/values.yaml: terminationGracePeriodSeconds 59, а нужно не меньше 60',
    },
    {
      rule: 'под уходит из балансировки раньше, чем получает SIGTERM',
      changes: edit(VALUES, '  preStopSleepSeconds: 5\n', ''),
      says: 'deploy/values.yaml: нет app.preStopSleepSeconds',
    },
  ],
  vueSingletons: [
    {
      rule: 'в bun.lock одна версия каждой',
      changes: edit('bun.lock', '    "@ai-sdk/vue"', '    "@nuxt/ui/vue": ["vue@3.5.40"],\n    "@ai-sdk/vue"'),
      says: 'bun.lock: @nuxt/ui/vue 3.5.40, а vue 3.5.48',
    },
    {
      rule: 'в bun.lock одна версия каждой',
      changes: edit('bun.lock', '    "@ai-sdk/vue"', '    "radix-vue/vue": ["vue@3.5.40"],\n    "@ai-sdk/vue"'),
      says: 'bun.lock: radix-vue/vue 3.5.40, а vue 3.5.48',
    },
    {
      rule: 'исключения ещё нужны',
      changes: edit('bun.lock', '@floating-ui/vue@1.1.11', '@floating-ui/vue@2.0.1'),
      says: 'radix-vue/@floating-ui/vue: исключение больше не нужно',
    },
  ],
}

describe('гарды по местам: известное число', () => {
  const RULE = 'нажать можно и с клавиатуры'
  const two = screen('<UBadge @click="a" />\n  <UBadge @click="b" />')
  const check = async (changes: Changes, options: object): Promise<string[]> => [
    ...((await rulesOf('keyboardClicks', broken.change(changes), { keyboardClicks: options })[RULE]?.()) ?? []),
  ]

  it('мест столько же — не нарушение', async () => {
    expect(await check(two, { known: 2 })).toEqual([])
  })

  it('стало больше — красный, и названы все: новое среди них', async () => {
    expect(await check(two, { known: 1 })).toEqual([
      'мест 2, а известных 1 — новое среди этих:',
      expect.stringContaining(`${SCREEN}:2: `),
      expect.stringContaining(`${SCREEN}:3: `),
    ])
  })

  it('стало меньше — просит снизить число', async () => {
    expect(await check(two, { known: 5 })).toEqual(['мест осталось 2 — снизьте known: 5 до 2'])
  })

  it('исправили всё — тоже', async () => {
    expect(await check({}, { known: 1 })).toEqual(['мест осталось 0 — снизьте known: 1 до 0'])
  })

  it('файл с причиной в счёт не идёт', async () => {
    expect(await check(two, { except: { [SCREEN]: 'так задумано' } })).toEqual([])
  })
})

describe('oldChunks: чанкам есть откуда взяться', () => {
  const config = GREEN['nuxt.config.ts']?.replace(OLD_CHUNKS, '')

  it.each<[string, Changes]>([
    [
      'с CDN, чей адрес получает под',
      {
        'nuxt.config.ts': config,
        ...edit(VALUES, 'env:\n', 'env:\n  NUXT_APP_CDN_URL: https://cdn.example.com\n'),
      },
    ],
    [
      'с CDN из nuxt.config',
      { 'nuxt.config.ts': config?.replace('app: {', "app: { cdnURL: 'https://cdn.example.com',") },
    ],
    [
      'из бакета, чьё имя стоит в пути адреса',
      edit('nuxt.config.ts', 'https://my-app-files.example.com', 'https://s3.example.com/my-app-files'),
    ],
  ])('%s', async (_, changes) => {
    const [check] = Object.values(rulesOf('oldChunks', broken.change(changes)))
    expect(await check?.()).toEqual([])
  })
})

it.each<[string, Changes]>([
  ['правило для адреса внутри сети есть', { ...SPACES, ...egress(INTERNET, VPC_SPACES) }],
  ['наружу открыто всё', { ...SPACES, ...egress('{ to: [{ ipBlock: { cidr: 0.0.0.0/0 } }] }') }],
  ['открыта вся частная сеть', { ...SPACES, ...egress(INTERNET, '{ to: [{ ipBlock: { cidr: 10.0.0.0/8 } }] }') }],
  ['порт открыт без адресата', { ...SPACES, ...egress('{ ports: [{ protocol: TCP, port: 443 }] }') }],
  ['бакет не на DigitalOcean', egress(INTERNET)],
])('oldChunks: сетевая политика не мешает — %s', async (_name, changes) => {
  const rules = rulesOf('oldChunks', broken.change(changes))
  expect(await rules['своя сетевая политика пускает под к бакету']?.()).toEqual([])
})

/* Shapes the guard must not get wrong: there is no violation in them. */
it.each<[string, Name, string, Changes]>([
  [
    'сервер без своего nitro.imports под модулем пакета',
    'serverImports',
    'автоимпорт Nitro выключен',
    edit('nuxt.config.ts', '  nitro: { imports: { autoImport: false } },\n', ''),
  ],
  [
    'фабрика ручки из модуля с проверкой внутри',
    'devSignIn',
    'dev-вход отказывает всем, кроме dev и тестов',
    {
      'server/api/dev-login.get.ts':
        "import { createDevLogin } from '~~/server/modules/identity'\n\nexport default createDevLogin({})\n",
      'server/modules/identity/index.ts': "export { createDevLogin } from './dev-login'\n",
      [DEV_LOGIN]:
        "export function createDevLogin(auth: object) {\n  return () => {\n    if (!import.meta.dev) throw new Error('404')\n    return auth\n  }\n}\n",
    },
  ],
  [
    'формат закреплён за машиной ключом --on',
    'checkScripts',
    'формат проверяется там, где лежат все файлы',
    edit(
      'lefthook.yml',
      'LANE_PLACE=home sh scripts/hook-run.sh bun run fmt:check',
      'sh scripts/hook-run.sh --on home bun run fmt:check',
    ),
  ],
  [
    'формат закреплён за машиной в env',
    'checkScripts',
    'формат проверяется там, где лежат все файлы',
    edit(
      'lefthook.yml',
      'run: LANE_PLACE=home sh scripts/hook-run.sh bun run fmt:check',
      'run: sh scripts/hook-run.sh bun run fmt:check\n      env: { LANE_PLACE: home }',
    ),
  ],
  [
    '`level` чужого журнала и внутри обработчика',
    'authLog',
    'у betterAuth не задан logger.level',
    {
      'server/utils/sign-in.ts':
        "export const log = createLog({ level: 'warn' })\nexport const auth = betterAuth({\n  logger: { log: (level: string) => print({ level: level }) },\n})\n",
    },
  ],
  [
    'жёсткий пол по NODE_ENV',
    'devSignIn',
    'dev-вход отказывает всем, кроме dev и тестов',
    edit(
      'server/utils/dev-only.ts',
      '!isDev && !getRuntimeConfig().testMode',
      "process.env['NODE_ENV'] === 'production'",
    ),
  ],
  [
    'отрицание dev или тестов одним выражением',
    'devSignIn',
    'dev-вход отказывает всем, кроме dev и тестов',
    edit(
      'server/utils/dev-only.ts',
      '!isDev && !getRuntimeConfig().testMode',
      '!(import.meta.dev || useRuntimeConfig().testMode)',
    ),
  ],
  [
    'lower своим помощником, как в руководстве drizzle',
    'emailCase',
    'у таблицы входа почта уникальна без учёта регистра',
    edit(USERS, '.on(sql`lower(${t.email})`)', '.on(lower(t.email))'),
  ],
  [
    'свой элемент overrides поверх общего',
    'formatConfig',
    'формат — общий',
    edit(
      '.oxfmtrc.json',
      '"overrides": [\n',
      '"overrides": [\n    { "files": ["*.md"], "options": { "proseWrap": "always" } },\n',
    ),
  ],
  [
    'кадр шлёт фабрика-обёртка',
    'mutationFrames',
    'каждая мутация шлёт кадр',
    { 'server/api/reorder.patch.ts': 'export default createReorderEndpoint({ model: "Order" })\n' },
  ],
  [
    'проект без пакетов иконок',
    'iconNames',
    'имя есть в установленном наборе',
    {
      ...edit('package.json', '"@iconify-json/lucide": "^1.2.0"', '"vitest": "^4.0.0"'),
      [MENU]: "export const menu = 'i-lucide-rockett'\n",
    },
  ],
  [
    'extends приносит категории и строгость',
    'lintConfig',
    'категории и строгость — общие',
    {
      '.oxlintrc.json': `{ "extends": ["${PRESET}"], "options": { "reportUnusedDisableDirectives": "error" },
        "env": { "browser": true, "node": true, "es2025": true }, "ignorePatterns": ["node_modules", ".nuxt", ".output", "dist"] }\n`,
    },
  ],
  [
    'перезагрузка по кнопке уведомления',
    'manifestReload',
    'обработчик app:manifest:update не перезагружает сам',
    reload(
      "nuxtApp.hook('app:manifest:update', () => {\n  toast.add({ actions: [{ onClick: () => reloadNuxtApp({ force: true }) }, { onClick() { reloadNuxtApp() } }] })\n})\n",
    ),
  ],
  [
    'переменная из обработчика, после которой в файле есть перезагрузка по кнопке',
    'manifestReload',
    'обработчик app:manifest:update не перезагружает сам',
    reload(
      "function setup() {\n  let isWaiting = false\n  nuxtApp.hook('app:manifest:update', () => {\n    isWaiting = true\n    toast.add({ actions: [{ onClick: () => reloadNuxtApp() }] })\n  })\n}\n",
    ),
  ],
  [
    'имя токена только в комментарии',
    'laneContract',
    'дорожка не пишет в Telegram',
    { 'server/utils/notes.ts': '/* NUXT_TELEGRAM_OLD_TOKEN больше не читается. */\nexport const notes = 1\n' },
  ],
  [
    'свои слова и у 500',
    'errorPage',
    'слова на ней свои',
    {
      'app/error.vue': `<script setup>\nconst TEXTS = { 404: 'Такой страницы нет', 500: 'Страница не открылась' }\n</script>\n
<template><h1>{{ TEXTS[error.statusCode] ?? error.message }}</h1></template>\n`,
    },
  ],
  ...(
    [
      ['checkScripts', 'перед пушем идут все три'],
      ['checkScripts', 'формат проверяется там, где лежат все файлы'],
      ['prePush', 'пути команд существуют'],
      ['prePush', 'тесты, которых не видит --changed, идут отдельной командой'],
    ] as const
  ).flatMap(([name, rule]) =>
    ['bun run check', 'bun nuxt-stack check', 'LANE_PLACE=home sh scripts/hook-run.sh bun run check --full'].map(
      (run): [string, Name, string, Changes] => [`один шаг «${run}»: ${rule}`, name, rule, oneStep(run)],
    ),
  ),
  ...(
    [
      ['checkScripts', 'перед пушем идут все три'],
      ['checkScripts', 'формат проверяется там, где лежат все файлы'],
    ] as const
  ).map(([name, rule]): [string, Name, string, Changes] => [
    `the format apart, the rest in the lane: ${rule}`,
    name,
    rule,
    twoSteps(
      'LANE_PLACE=home sh scripts/hook-run.sh bun run fmt:check',
      'sh scripts/hook-run.sh bun run check --but fmt:check',
    ),
  ]),
  [
    'один шаг, а гарды, которых не видит --changed, идут в нём своей проверкой',
    'prePush',
    'тесты, которых не видит --changed, идут отдельной командой',
    oneStep('bun run check', { 'test:unit': 'bun test ./test/unit --changed=main' }),
  ],
  [
    'a lazy model of anything but a list search, and a native field that keeps what is typed',
    'listSearch',
    'typed text is not erased',
    {
      [SCREEN]: `<script setup lang="ts">
const form = reactive({ search: '' })
const search = ref('')
const { search: query } = useList()
</script>

<template>
  <UInput v-model.lazy="form.search" />
  <UInput v-model.lazy="search" />
  <UInput v-model.lazy="list.searchTerm.value" />
  <UInput v-model="list.search.value" />
  <input v-model.lazy="list.search.value" />
  <UInput :model-value="list.search.value" :model-modifiers="modifiers" />
</template>
`,
    },
  ],
  [
    "the package's search field, which keeps what is typed to itself",
    'listSearch',
    'typed text is not erased',
    {
      [SCREEN]: `<script setup lang="ts">
import SearchField from '@mttzzz/nuxt-stack/search-field'
</script>

<template>
  <SearchField v-model.lazy="list.search.value" />
</template>
`,
    },
  ],
  ['проект без дорожки', 'laneReset', 'сброс гасит задачи и расписания pg-boss', removed('lanes/lane.toml')],
  ['проект без таблиц входа', 'emailCase', 'у таблицы входа почта уникальна без учёта регистра', removed(USERS)],
  ['проект без формата', 'formatConfig', 'формат — общий', removed('.oxfmtrc.json')],
])('%s — не нарушение', async (_, name, rule, changes) => {
  const check = rulesOf(name, broken.change(changes))[rule]
  if (check === undefined) throw new Error(`у гарда нет правила «${rule}»`)
  expect(await check()).toEqual([])
})

it('migrations: миграция есть — зелёный, в схему дописали колонку — красный', async () => {
  /* A project of its own: `change` does not know about the files that drizzle-kit will create. */
  const project = createProject()
  const cwd = project.change({ 'drizzle.config.ts': DRIZZLE_CONFIG, 'drizzle/0000_init/migration.sql': undefined })
  const generate = ['node_modules/drizzle-kit/bin.js', 'generate', '--name', 'init']
  const env = { ...process.env, POSTGRES_URL: 'postgres://localhost/none' }
  const { exitCode, stderr } = Bun.spawnSync([process.execPath, ...generate], { cwd, env })
  expect(stderr.toString() + exitCode).toBe('0')
  const check = async (): Promise<string> =>
    ((await rulesOf('migrations', cwd)['для каждой правки схемы есть миграция']?.()) ?? ['правила нет']).join('\n')
  expect(await check()).toBe('')

  const schema = join(cwd, 'server/db/schema.ts')
  writeFileSync(schema, readFileSync(schema, 'utf8').replace('meta: jsonb(),', 'meta: jsonb(),\n  note: text(),'))
  expect(await check()).toBe('drizzle.config.ts: схема ушла от миграций — bun run db:generate')
  project.remove()
})

it.each([
  [
    'tables, rows and topics',
    "queryOptions({ queryFn: () => 1, meta: { live: ['orders', ['orders', id], 'notice'] } })",
  ],
  [
    'a table through a circle',
    "queryOptions({ queryFn: () => 1, meta: { live: [{ table: 'orders', of: `group/${id}` }, { table, of }, { ...own }] } })",
  ],
  [
    'a meta over shared options that keeps the former one, or names its own tables',
    "useQuery({ ...counts(), meta: { ...counts().meta, ownFailure: true } })\nuseQuery({ ...counts(), meta: { live: 'once a day' } })",
  ],
  [
    'a meta that shared options stand over, and one of something else',
    'useQuery({ meta: { every: 5 }, ...counts() })\nconst row = { ...order, meta: { a: 1 } }\nsave({ ...order, meta: { a: 1 } })',
  ],
  [
    'what a read gives back',
    'useQuery({ ...counts(), select: (row) => ({ ...row, meta: { a: 1 } }), async placeholderData() { return { ...row, meta: { a: 1 } } } })',
  ],
  [
    'an answer that changes by the clock',
    "queryOptions({ queryFn: () => 1, meta: { live: ['orders'], until: ({ endsAt }: Day) => endsAt } })",
  ],
  [
    'a sentence',
    "queryOptions({ queryFn: () => 1, refetchInterval: 5000, meta: { live: 'the stock exchange asks us to poll' } })",
  ],
  [
    'made elsewhere',
    "queryOptions({ queryFn: () => 1, meta: { live } })\nqueryOptions({ queryFn: () => 1, meta: liveOf('orders') })",
  ],
  [
    'a list that names its tables, says why not, or takes it from its caller',
    `${LIST_IMPORT}useList<Row>({ url, live: ['orders', ['orders', id]] })
useList({ url, live: () => [{ table: 'orders', of: circle.value }] })
useInfiniteRows({ url, live: 'the archive never changes' })
const useAppList = ({ live, ...rest }: Options) => useList({ url, live, page: rest.page })
const useOwnList = (options: Options) => useList({ route, ...options })
const useSame = (options: Options) => useList(options)
const { live } = list.useList({ url })
// useList({ url })
`,
  ],
  [
    'a composable of the project with the same name',
    'const useList = (options: object) => options\nuseList({ url })\n',
  ],
  [
    'a type and a word',
    "interface Options {\n  queryFn: () => 1\n}\n// { queryFn: 1 }\nconst text = '{ queryFn: 1 }'\nquery.queryFn()",
  ],
])('liveQueries is silent: %s', async (_, reads) => {
  for (const check of Object.values(rulesOf('liveQueries', broken.change(live(reads)))))
    expect(await check()).toEqual([])
})

it.each([
  ['named', "{ days: 'createdAt' }"],
  ['made elsewhere', 'options'],
])('liveQueries is silent: days of a table whose watch has them %s', async (_, options) => {
  const read = "queryOptions({ queryFn: () => 1, meta: { live: [{ table: 'orders', days: [first, last] }] } })"
  const watched = edit(LIVE_TABLES, '`group/${row.status}`]),', `\`group/\${row.status}\`], ${options}),`)
  for (const check of Object.values(rulesOf('liveQueries', broken.change({ ...live(read), ...watched }))))
    expect(await check()).toEqual([])
})

it('liveQueries asks for nothing where there are no live messages', async () => {
  const project = broken.change({ 'app/queries/orders.ts': 'queryOptions({ queryFn: () => 1 })\n' })
  for (const check of Object.values(rulesOf('liveQueries', project))) expect(await check()).toEqual([])
})

it('mutationFrames без настроек не проверяет ничего', () => {
  expect(rulesOf('mutationFrames', green.root, { mutationFrames: undefined })).toEqual({})
})

it('lintConfig: чужая копия, исключённая с причиной, — не нарушение', async () => {
  const changes = edit('.oxlintrc.json', '"drizzle/**/*.ts"', '"vendor/**"')
  const rules = rulesOf('lintConfig', broken.change(changes), {
    lintConfig: { ignored: { 'vendor/**': 'копия чужого кода, правят её там' } },
  })
  expect(await rules['исключено только чужое и сгенерированное']?.()).toEqual([])
})

it('lintConfig: правило, снятое с причиной, — не нарушение', async () => {
  const changes = edit(
    '.oxlintrc.json',
    '"env"',
    '"overrides": [{ "files": ["services/**"], "rules": { "no-console": "off" } }], "env"',
  )
  const rules = rulesOf('lintConfig', broken.change(changes), {
    lintConfig: { weakened: { 'no-console': 'службы печатают ответ' } },
  })
  expect(await rules['общие правила не ослаблены']?.()).toEqual([])
})

it('imgproxy: у `s3://` адреса частной сети запрещены, а источник без хоста — ошибка', async () => {
  const check = async (prodSource: string, changes: Changes): Promise<readonly string[]> => {
    const options = { imgproxy: { clientTimeoutMs: 40_000, maxFileBytes: 10_000_000, prodSource } }
    return (
      (await rulesOf('imgproxy', broken.change(changes), options)[
        'прод читает только свой бакет, дорожка — не его'
      ]?.()) ?? []
    )
  }
  const s3 = edit(IMGPROXY_VALUES, 'https://my-app-files.example.com/', 's3://my-app/')
  expect(await check('s3://my-app/', s3)).toEqual([
    expect.stringContaining("ADDRESSES: 'false' — иначе через imgproxy"),
  ])
  const loose = edit(IMGPROXY_VALUES, 'https://my-app-files.example.com/', 'https://my-app-files.example.com')
  expect(await check('https://my-app-files.example.com', loose)).toEqual([expect.stringContaining('косая после него')])
})

it('laneContract: токен бота, оставленный дорожке с причиной, — не нарушение', async () => {
  const rules = rulesOf('laneContract', broken.change(edit('lanes/lane.toml', 'NUXT_TELEGRAM_TOKEN = ""', '')), {
    laneContract: { telegram: { NUXT_TELEGRAM_TOKEN: 'адресата подменяет транспорт' } },
  })
  expect(await rules['дорожка не пишет в Telegram']?.()).toEqual([])
})

describe('проект без Dockerfile.host: образ собирает Docker, выкатка только руками', () => {
  const deploy = GREEN[DEPLOY] ?? ''
  const inDocker: Changes = {
    'Dockerfile.host': undefined,
    'Dockerfile.host.dockerignore': undefined,
    '.dockerignore': '*\n!app\n!drizzle\n!package.json\n!scripts\n!server\n',
    [DEPLOY]: deploy
      .replace(/ {2}push:\n[\s\S]*?(?= {2}workflow_dispatch:)/u, '')
      .replace('build_mode: host', 'build_mode: docker')
      .replace(/ {6}publish_assets_\w+: \S+\n/gu, ''),
    Dockerfile: (GREEN.Dockerfile ?? '')
      .replace('AS base\n', 'AS base\nRUN test "$(bun --version)" = "1.5.0"\n')
      .replace(
        'COPY . .\nRUN bun --bun run build\n',
        'COPY package.json ./\nCOPY app server scripts drizzle ./\nRUN bun run build:image\n',
      )
      .replace(/RUN bun build scripts\/migrate[\s\S]*?migrate\.mjs\n/u, '')
      .replace('EXPOSE', 'RUN test -f ./migrate.mjs\nEXPOSE'),
    ...edit('package.json', '"build:host": ', '"build:image": '),
  }
  const options = { deployWorkflows: { manual: 'катит владелец, когда свободна линия' } }
  const violations = async (changes: Changes): Promise<string[]> => {
    const root = broken.change({ ...inDocker, ...changes })
    const names = ['bunVersion', 'deployWorkflows', 'dockerfiles', 'migrationJob'] as const
    const checks = names.flatMap((name) => Object.values(rulesOf(name, root, options)))
    return (await Promise.all(checks.map(async (check) => check()))).flat()
  }
  const inFile = (file: string, from: string, to: string): Changes => {
    const text = inDocker[file]
    if (!text?.includes(from)) throw new Error(`${file}: нет «${from}»`)
    return { [file]: text.replace(from, to) }
  }

  it('исправный — ни одного нарушения', async () => {
    expect(await violations({})).toEqual([])
  })

  it.each([
    [
      'версия Bun не сверяется',
      inFile('Dockerfile', 'RUN test "$(bun --version)" = "1.5.0"\n', ''),
      'Dockerfile: нет строки RUN test "$(bun --version)"',
    ],
    ['процесс под root', inFile('Dockerfile', 'USER bun\n', ''), 'Dockerfile: в образе нет «USER bun»'],
    [
      'пакет пропал',
      inFile('Dockerfile', 'RUN apk add --no-cache ffmpeg\n', ''),
      'Dockerfile: нет пакета ffmpeg, а проекту он нужен в проде',
    ],
    ['контекст не закрыт', { '.dockerignore': 'node_modules\n' }, '.dockerignore: первым правилом нужна *'],
    ['.dockerignore нет', { '.dockerignore': undefined }, 'Dockerfile.dockerignore: файла нет'],
    [
      'лишнее в контексте',
      inFile('.dockerignore', '!app\n', '!app\n!docs\n'),
      '.dockerignore: !docs больше никто не копирует',
    ],
    [
      'бандл не проверен',
      inFile('Dockerfile', 'RUN test -f ./migrate.mjs\n', ''),
      'Dockerfile: нет проверки RUN test -f ./migrate.mjs',
    ],
    [
      'бандл раньше Nuxt',
      inFile('Dockerfile', 'RUN bun run build:image\n', 'RUN bun run build:image\nRUN bun --bun nuxt build\n'),
      'Dockerfile: после сборки Nuxt нужен RUN с --outfile=.output/migrate.mjs',
    ],
    [
      'пуш вернулся',
      inFile(DEPLOY, '  workflow_dispatch:', '  push: { branches: [main] }\n  workflow_dispatch:'),
      'deploy.yml: on.push, а deployWorkflows.manual',
    ],
  ])('ловит: %s', async (_, changes, says) => {
    expect((await violations(changes)).join('\n')).toContain(says)
  })
})

it.each([
  ['шапка Nuxt UI', '<template><UDashboardNavbar title="Заказы" /></template>\n'],
  [
    'своя полоска',
    `<script setup lang="ts">\nimport ReadNotice from '@mttzzz/nuxt-stack/query/notice'\n</script>\n\n<template><ReadNotice /></template>\n`,
  ],
])('readNotice молчит: %s', async (_, page) => {
  const project = broken.change({ ...QUERY_CLIENT, 'app/layouts/default.vue': page })
  for (const check of Object.values(rulesOf('readNotice', project))) expect(await check()).toEqual([])
})

it.each<[string, Changes]>([
  ['in a file of code', { 'nuxt.config.ts': languages()['nuxt.config.ts']!.replace("'es.json'", "'es.ts'") }],
  [
    'in the settings of vue-i18n',
    { 'i18n/i18n.config.ts': 'export default { messages: { en: { orders: { gone: "" } } } }' },
  ],
  [
    'in the script of the component',
    screen(
      '<p>{{ t("orders.gone") }}</p>\n</template>\n<script setup>const { t } = useI18n({ useScope: "local", messages: { en: {} } })</script>\n<template>',
    ),
  ],
  [
    'in the component',
    screen('<p>{{ $t("orders.gone") }}</p>\n  <i18n>{ "en": { "orders": { "gone": "Gone" } } }</i18n>'),
  ],
])('messages does not judge messages it cannot read: %s', async (_, changes) => {
  const unread = screen('<p>{{ $t("orders.gone") }}</p>')
  const project = broken.change({ ...languages(unread), ...changes })
  for (const check of Object.values(rulesOf('messages', project))) expect(await check()).toEqual([])
})

it('messages is silent about keys that are there, put together at run time or in a comment, and about our words in one language', async () => {
  const project = broken.change(languages())
  for (const check of Object.values(rulesOf('messages', project))) expect(await check()).toEqual([])
})

it.each<[string, Changes, Record<string, string>?]>([
  [
    'the address is a constant, the code adds the id',
    {
      'server/api/reports/[id].get.ts': EMPTY_ROUTE,
      'app/queries/reports.ts':
        "const BASE = '/api/reports'\nexport const report = (id: string) => $fetch(BASE + '/' + id)\n",
    },
  ],
  [
    'the address is a constant of another file, the code adds several parts',
    {
      'server/api/reports/[year]/files/[id]/download.get.ts': EMPTY_ROUTE,
      'shared/utils/reports.ts': "export const REPORTS = '/api/reports'\n",
      'server/utils/report-link.ts':
        'export const link = (year: number, id: string) => `${REPORTS}/${year}/files/${id}/download`\n',
    },
  ],
  [
    'two files give one name to different addresses',
    {
      'server/api/acts/[id]/file.get.ts': EMPTY_ROUTE,
      'server/api/bills/[id]/file.get.ts': EMPTY_ROUTE,
      'server/utils/acts.ts': "const FILES = '/api/acts'\nexport const act = (id: string) => `${FILES}/${id}/file`\n",
      'server/utils/bills.ts':
        "const FILES = '/api/bills'\nexport const bill = (id: string) => `${FILES}/${id}/file`\n",
    },
  ],
  [
    'one of two addresses is chosen first',
    {
      'server/api/acts/years.get.ts': EMPTY_ROUTE,
      'server/api/bills/years.get.ts': EMPTY_ROUTE,
      'app/composables/useYears.ts':
        "const base = computed(() =>\n  isAct.value ? '/api/acts' : '/api/bills',\n)\nexport const years = () => $fetch(`${base.value}/years`)\n",
    },
  ],
  [
    'the address comes as an argument, the code adds a word',
    {
      'server/api/acts/index.get.ts': EMPTY_ROUTE,
      'server/api/acts/models.get.ts': EMPTY_ROUTE,
      'app/utils/filter.ts': 'export const filter = (endpoint: string) => ({ endpoint: `${endpoint}/models` })\n',
      'app/composables/useActs.ts': "export const acts = () => [filter('/api/acts'), $fetch('/api/acts')]\n",
    },
  ],
  [
    'another service calls it',
    {
      'server/api/internal/sync.post.ts': EMPTY_ROUTE,
      'services/worker/index.ts': "await fetch(`${process.env.WEB_URL}/api/internal/sync`, { method: 'POST' })\n",
    },
  ],
  [
    'an endpoint for tests is called by a test',
    {
      'server/api/test/reset.post.ts': EMPTY_ROUTE,
      'test/helpers/db.ts': "export const reset = () => fetch(`${host}/api/test/reset`, { method: 'POST' })\n",
    },
  ],
  [
    'a whole directory is called from outside',
    { 'server/api/hooks/bank.post.ts': EMPTY_ROUTE, 'server/api/hooks/mail.post.ts': EMPTY_ROUTE },
    { 'server/api/hooks/': 'the bank and the mail service' },
  ],
])('idleRoutes is silent: %s', async (_, changes, except = {}) => {
  const rules = rulesOf('idleRoutes', broken.change(changes), { idleRoutes: { except } })
  for (const check of Object.values(rules)) expect(await check()).toEqual([])
})

it.each<[string, Changes]>([
  [
    'the picture of each theme, and reading it',
    screen(
      '<div><UColorModeImage light="/a.svg" dark="/b.svg" /><p v-if="$colorMode.value === \'dark\'">{{ colorMode.preference }}</p></div>',
    ),
  ],
  [
    'comparing the preference, a comment and a string',
    {
      'app/composables/theme.ts':
        "// colorMode.preference = 'dark'\nexport const isDark = () => useColorMode().preference === 'dark' || 'colorMode.preference = 1'\n",
    },
  ],
  ['a search palette without the theme', screen('<UDashboardSearch :color-mode="false" />')],
  [
    "another object's preference",
    {
      [SCREEN]:
        '<script setup lang="ts">\nconst form = reactive({ preference: \'\' })\nform.preference = \'mail\'\n</script>\n\n<template><USelect v-model="form.preference" /></template>\n',
    },
  ],
  [
    'a project without Nuxt UI',
    { ...screen('<UColorModeButton />'), ...edit('package.json', '"@nuxt/ui": "^4.0.0",', '') },
  ],
])('themeSwitch is silent: %s', async (_, changes) => {
  for (const check of Object.values(rulesOf('themeSwitch', broken.change(changes)))) expect(await check()).toEqual([])
})

it('themeSwitch: a place with a reason is left alone', async () => {
  const root = broken.change(screen('<UColorModeButton />'))
  const rules = rulesOf('themeSwitch', root, {
    themeSwitch: { except: { [SCREEN]: 'the theme comes from the host app' } },
  })
  for (const check of Object.values(rules)) expect(await check()).toEqual([])
})

it.each<[string, Changes, object?]>([
  [
    'a stamp named as noise',
    {
      ...edit(SCHEMA, 'orderId: integer()', "syncedAt: timestamp('synced_at'), orderId: integer()"),
      ...edit(LIVE_TABLES, 'row.orderId}`]),', "row.orderId}`], { noise: ['syncedAt'] }),"),
    },
  ],
  [
    'a stamp of a child named as noise',
    {
      ...edit(SCHEMA, 'orderId: integer()', "syncedAt: timestamp('synced_at'), orderId: integer()"),
      ...edit(LIVE_TABLES, ITEMS, ofOrders('{}', "{ noise: ['syncedAt'] }")),
    },
  ],
  [
    'a table whose watch stands above the list',
    {
      ...edit(SCHEMA, 'orderId: integer()', "syncedAt: timestamp('synced_at'), orderId: integer()"),
      [LIVE_TABLES]: GREEN[LIVE_TABLES]!.replace(ITEMS, 'items: item,').replace(
        'export const tables',
        "const item = watch(items, ['orderId'], () => ['all'], { noise: ['syncedAt'] })\nexport const tables",
      ),
    },
  ],
  [
    'a stamp a page shows',
    edit(SCHEMA, 'orderId: integer()', 'syncedAt: timestamp(), orderId: integer()'),
    { shown: { 'items.syncedAt': 'the list says how old it is' } },
  ],
  [
    'a stamp of a table nobody watches',
    edit('server/db/users.ts', "pgTable('contacts', {", "pgTable('contacts', { syncedAt: text(),"),
  ],
  [
    'deleted in one function and inserted in another, or only deleted',
    {
      'server/utils/sync.ts': `export const drop = async () => {
  await db.delete(items)
}
export async function add(rows: Item[]): Promise<void> {
  await db.insert(items).values(rows)
}
`,
    },
  ],
  ...[
    [
      'the gone by a list, the new after them',
      'await tx.delete(items).where(and(eq(items.orderId, order), inArray(items.id, gone)))',
      'await tx.insert(items).values(added)',
    ],
    ['the same in SQL', 'await tx.delete(items).where(sql`id = any(${gone})`)', 'await tx.insert(items).values(added)'],
    [
      'the gone one by one',
      'for (const id of gone) await tx.delete(items).where(eq(items.id, id))',
      'await Promise.all(gone.map((id) => tx.delete(items).where(eq(items.id, id))))',
      'await tx.insert(items).values(added)',
    ],
    [
      'each under its own `if`',
      `if (gone.length > 0) ${EMPTY}`,
      'if (added.length > 0) await tx.insert(items).values(added)',
    ],
    ['one of them under an `if`', EMPTY, 'if (isOn(order)) {', 'await tx.insert(items).values(added)', '}'],
    ['two branches', 'if (isOff) {', EMPTY, '} else {', 'await tx.insert(items).values(added)', '}'],
    [
      'two branches without brackets',
      'if (isOn)',
      'await tx.insert(items).values(added)',
      `else ${EMPTY}`,
      'await tx.insert(items).values(added)',
    ],
    ['two expressions', `gone.length > 0 && (${EMPTY})`, 'await (isOn ? tx.insert(items).values(added) : undefined)'],
    [
      'two cases',
      'switch (kind) {',
      "case 'off':",
      EMPTY,
      'break',
      "case 'on':",
      'await tx.insert(items).values(added)',
      '}',
    ],
  ].map(([name = '', ...lines]): [string, Changes] => [`a difference, ${name}`, syncing(...lines)]),
  ...[
    'lt(items.createdAt, longAgo)',
    'gte(items.id, 9)',
    'between(items.createdAt, first, last)',
    'and(\n    eq(items.orderId, order),\n    lte(items.createdAt, longAgo),\n  )',
    'and(eq(items.orderId, order), and(isNotNull(items.createdAt), gt(items.id, 9)))',
  ].map((condition): [string, Changes] => [
    `erased by age, ${condition}`,
    syncing(`await tx.delete(items).where(${condition})`, 'await tx.insert(items).values(row)'),
  ]),
  [
    'a stamp among the noise of a row with several owners',
    {
      ...edit(SCHEMA, 'orderId: integer()', 'syncedAt: timestamp(), orderId: integer()'),
      ...edit(
        LIVE_TABLES,
        ITEMS,
        "items: watchOf(items, { orderId: order, draftId: draft }, { noise: ['syncedAt'] }),",
      ),
    },
  ],
  ['a table nobody watches is written anew', { 'server/utils/sync.ts': REWRITTEN.replaceAll('(items)', '(contacts)') }],
  ['a table written anew on purpose', { 'server/utils/sync.ts': REWRITTEN }, { rewritten: { items: 'once a year' } }],
])('liveTables is silent: %s', async (_, changes, liveTables) => {
  const rules = rulesOf('liveTables', broken.change(changes), { liveTables })
  for (const check of Object.values(rules)) expect(await check()).toEqual([])
})

const isName = (name: string): name is Name => name in STANDARD_GUARDS

describe.each(Object.keys(STANDARD_GUARDS).filter(isName))('%s', (name) => {
  const rules = rulesOf(name, green.root)

  it.each(Object.keys(rules))('в исправном проекте молчит: %s', async (rule) => {
    expect(await rules[rule]?.()).toEqual([])
  })

  it.each(RED[name].map((red): [string, Red] => [red.says, red]))('ловит: %s', async (_, { rule, ...red }) => {
    const check = rulesOf(name, broken.change(red.changes), red.options)[rule]
    if (check === undefined) throw new Error(`у гарда нет правила «${rule}»`)
    let found: string
    try {
      found = (await check()).join('\n')
    } catch (error) {
      found = String(error)
    }
    expect(found).toContain(red.says)
  })

  it('у каждого правила есть поломка, которую оно ловит', () => {
    const covered = new Set(RED[name].map(({ rule }) => rule))
    expect(Object.keys(rules).filter((rule) => !covered.has(rule))).toEqual([])
  })
})
