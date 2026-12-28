import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import packageJson from '../../package.json' with { type: 'json' }
import type { StackGuardsOptions } from '../../src/test/guards/index.ts'

/* What package.json asks for and bun.lock repeats. */
const DEPENDENCIES = {
  dependencies: {
    '@example/font': '5.2.8',
    '@img/sharp-libvips-linuxmusl-x64': '1.2.4',
    '@img/sharp-linuxmusl-x64': '0.35.6',
    '@mttzzz/nuxt-stack': 'github:mttzzz/nuxt-stack#v1.0.0',
    '@nuxt/ui': '^4.0.0',
    '@unovis/vue': '^1.6.0',
    'drizzle-orm': '1.0.0-rc.6',
    nitro: '^3.0.0',
    nuxt: '^4.7.1',
    ofetch: '^1.5.1',
    'pg-boss': '12.43.0',
    postgres: '^4.3.0',
    sharp: '^0.35.6',
    vue: '^3.5.48',
  },
  devDependencies: {
    '@example/tool': '^1.0.0',
    '@iconify-json/lucide': '^1.2.0',
    '@mttzzz/vue-typecheck': 'github:mttzzz/vue-typecheck#v0.3.1',
    '@playwright/test': packageJson.devDependencies['@playwright/test'],
  },
}

/* A small project in which every rule is satisfied. Next to the correct code are forms that a guard could easily get wrong: a word from
   a rule in a comment and in a string, a nested package with a scope, a legitimate exception. */

const PACKAGE_MODULES = join(import.meta.dirname, '../../node_modules')
const NITRO_ENTRY = 'nitro/dist/presets/bun/runtime/bun.mjs'

const BUN = `oven/bun:1.5.0-alpine@sha256:${'a'.repeat(64)}`
const RUNNER_BUN = `oven/bun:1.5.0-debian@sha256:${'b'.repeat(64)}`
export const IMGPROXY = `ghcr.io/imgproxy/imgproxy:v4.0.28@sha256:${'c'.repeat(64)}`
export const TEMPLATE_SHA = '0123456789abcdef0123456789abcdef01234567'
const TEMPLATE = `mttzzz/github-deploy-template-workflow/.github/workflows/app.yml@${TEMPLATE_SHA}`
const SPLIT_OUTPUT = 'node_modules/@mttzzz/nuxt-stack/src/cli/split-output.ts'
export const PRESET = './node_modules/@mttzzz/nuxt-stack/oxlint.json'
const REFERENCE = join(import.meta.dirname, '../../src/test/guards')
const HEALTHCHECK = 'HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://localhost:3000/api/health || exit 1'
const FORMAT: object = JSON.parse(readFileSync(join(REFERENCE, 'oxfmtrc.json'), 'utf8'))

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`

const fontFace = (subset: string): string => `@font-face {
  font-family: 'Example Variable';
  font-style: normal;
  font-weight: 200 800;
  src: url(./files/example-${subset}-wght-normal.woff2) format('woff2-variations');
}
`

export const GREEN: Readonly<Record<string, string>> = {
  'package.json': json({
    name: 'my-app',
    scripts: {
      build: 'bun --bun nuxt build',
      check: 'nuxt-stack check',
      fmt: 'bun fmt --no-script',
      'fmt:check': 'bun fmt --no-script --check',
      lint: 'bun lint --no-script --type-aware -f unix',
      'lint:fix': 'bun lint --no-script --fix --type-aware --type-check -f unix',
      'lint:vue': 'vue-typecheck lint -p .nuxt/tsconfig.app.json',
      typecheck: 'nuxt-stack prepare && bun run typecheck:ts && bun run typecheck:vue',
      /* The project's own packages go at the end of the shared command. */
      'typecheck:ts':
        'bun check --no-script -p .nuxt/tsconfig.server.json && bun check --no-script -p .nuxt/tsconfig.shared.json && bun check --no-script -p .nuxt/tsconfig.node.json && bun run typecheck:packages',
      'typecheck:vue': 'vue-typecheck -p .nuxt/tsconfig.app.json --checker bun',
      'build:host':
        'bun --bun nuxt prepare && bun --bun nuxt build && bun build scripts/migrate.ts --target=bun --outfile=.output/migrate.mjs',
      'db:generate': 'bun --bun drizzle-kit generate',
      'test:changed': 'bun test ./test/unit --changed=$(git merge-base origin/main HEAD)',
      'test:project':
        "git diff --quiet $(git merge-base origin/main HEAD) -- . ':(exclude)docs' || bun test ./test/unit/infra ./test/unit/reload.test.ts",
    },
    ...DEPENDENCIES,
  }),
  'node_modules/@iconify-json/lucide/icons.json': json({
    prefix: 'lucide',
    icons: { rocket: {}, x: {} },
    aliases: { close: { parent: 'x' } },
  }),
  'node_modules/@mttzzz/nuxt-stack/oxlint.json': readFileSync(join(import.meta.dirname, '../../oxlint.json'), 'utf8'),
  'bun.lock': `{
  "lockfileVersion": 1,
  "workspaces": ${JSON.stringify({ '': DEPENDENCIES })},
  "packages": {
    "vue": ["vue@3.5.48", "", {}, "sha512-a"],
    "@example/kit": ["@example/kit@github:example/kit#1f2e3d4", { "dependencies": { "vue": "^3.5.0" } }, "example-kit-1f2e3d4", "sha512-i"],
    "@ai-sdk/vue": ["@ai-sdk/vue@4.0.0", "", {}, "sha512-b"],
    "@floating-ui/vue": ["@floating-ui/vue@2.0.1", "", {}, "sha512-c"],
    "radix-vue/@floating-ui/vue": ["@floating-ui/vue@1.1.11", "", {}, "sha512-d"],
    "@tiptap/core": ["@tiptap/core@3.1.0", "", {}, "sha512-e"],
    "@tiptap/vue-3": ["@tiptap/vue-3@3.1.0", "", {}, "sha512-f"],
    "@tiptap/y-tiptap": ["@tiptap/y-tiptap@2.0.0", "", {}, "sha512-g"],
    "prosemirror-model": ["prosemirror-model@1.25.0", "", {}, "sha512-h"],
  },
}
`,
  'node_modules/sharp/package.json': json({
    optionalDependencies: {
      '@img/sharp-libvips-linuxmusl-x64': '1.2.4',
      '@img/sharp-linux-x64': '0.35.6',
      '@img/sharp-linuxmusl-x64': '0.35.6',
    },
  }),
  'node_modules/pg-boss/package.json': json({ version: '12.43.0' }),
  'node_modules/nitro/package.json': json({ version: '3.0.0' }),
  [`node_modules/${NITRO_ENTRY}`]: readFileSync(join(PACKAGE_MODULES, NITRO_ENTRY), 'utf8'),
  'node_modules/@example/font/index.css': `${fontFace('cyrillic')}${fontFace('latin')}`,
  'node_modules/@example/font/files/example-cyrillic-wght-normal.woff2': '',
  'node_modules/@example/font/files/example-latin-wght-normal.woff2': '',

  'nuxt.config.ts': `/* scheduledTasks и https://fonts.googleapis.com здесь только упомянуты. */
export default defineNuxtConfig({
  modules: ['@nuxt/ui', '@mttzzz/nuxt-stack'],
  app: { head: { link: [{ rel: 'icon', href: '/icon.svg' }] } },
  fonts: {
    provider: 'npm',
    npm: { remote: false },
    families: [
      { name: 'Example', providerOptions: { npm: { package: '@example/font' } }, weights: ['200 800'], styles: ['normal'] },
    ],
  },
  nitro: { imports: { autoImport: false } },
  stack: {
    sentry: {
      dsn: '',
      org: 'my-org',
      project: 'my-app',
      ignoreNetworkErrors: true,
      additionalIgnorePatterns: [/^Widget is not ready$/u],
    },
    deployGuard: { oldChunksFrom: 'https://my-app-files.example.com' },
    search: false,
  },
})
`,

  Dockerfile: `FROM ${BUN} AS base
RUN apk add --no-cache ffmpeg

FROM base AS build
WORKDIR /app
COPY . .
RUN bun --bun run build
RUN bun build scripts/migrate.ts \\
  --target=bun \\
  --outfile=.output/migrate.mjs

FROM base AS production
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build --chown=bun:bun /app/.output ./
COPY --from=build --chown=bun:bun /app/drizzle ./drizzle
EXPOSE 3000/tcp
USER bun
${HEALTHCHECK}
CMD ["bun", "--bun", "run", "server/index.mjs"]
`,
  'Dockerfile.host': `FROM ${BUN} AS output-split
WORKDIR /src
COPY .output ./.output
COPY ${SPLIT_OUTPUT} ./
RUN bun split-output.ts .output /bins 2

FROM ${BUN}
# Тег назвал бы версию и сам, но digest важнее тега.
RUN test "$(bun --version)" = "1.5.0"
RUN apk add --no-cache ffmpeg
WORKDIR /app
ENV NODE_ENV=production
COPY --from=output-split --chown=bun:bun /bins/b0/ ./
COPY --from=output-split --chown=bun:bun /bins/b1/ ./
RUN test -f ./server/index.mjs && test -f ./migrate.mjs
COPY --chown=bun:bun drizzle ./drizzle
EXPOSE 3000/tcp
USER bun
${HEALTHCHECK}
CMD ["bun", "--bun", "run", "server/index.mjs"]
`,
  'Dockerfile.host.dockerignore': `# В контекст — только то, что копируется.
*
!.output
!drizzle
!${SPLIT_OUTPUT}
`,
  'services/imgproxy/Dockerfile': `FROM ${IMGPROXY}\n`,

  '.github/workflows/deploy.yml': `name: Deploy
on:
  push:
    branches: [main]
    paths-ignore:
      - '*.md'
      - '.env.test'
      - '.github/**'
      - '.oxfmtrc.json'
      - '.oxlintrc.json'
      - 'deploy/values-*.yaml'
      - 'docs/**'
      - 'lanes/**'
      - 'lefthook.yml'
      - 'playwright.config.ts'
      - 'services/**'
      - 'test/**'
  workflow_dispatch:
jobs:
  app:
    uses: ${TEMPLATE}
    with:
      app_name: my-app
      build_mode: host
      bun_version: '1.5.0'
      chart_version: '^1.13.0'
      helm_atomic: true
      helm_timeout: 12m
      publish_assets_cdn: true
      publish_assets_bucket: my-app-files
`,
  '.github/workflows/deploy-imgproxy.yml': `name: Deploy imgproxy
on:
  push:
    branches: [main]
    paths: ['.github/workflows/deploy-imgproxy.yml', 'deploy/values-imgproxy.yaml', 'services/imgproxy/**']
  workflow_dispatch:
jobs:
  imgproxy:
    uses: ${TEMPLATE}
    with:
      app_name: imgproxy
      image_suffix: -imgproxy
      docker_context: services/imgproxy
      dockerfile: services/imgproxy/Dockerfile
      helm_atomic: true
      helm_timeout: 12m
`,
  '.github/workflows/pins.yml': `name: Pins
on: { schedule: [{ cron: '0 6 * * *' }] }
jobs:
  pins:
    steps:
      - uses: actions/checkout@v7
      - uses: oven-sh/setup-bun@v2
        with:
          bun-version: '1.5.0'
`,
  'deploy/values.yaml': `app:
  name: my-app
  port: 3000
  priorityClassName: primary
  automountServiceAccountToken: false
  probePath: /api/health
  readinessProbePath: /api/health/ready
  preStopSleepSeconds: 5
  terminationGracePeriodSeconds: 60
  migrations:
    enabled: true
    command: [bun, migrate.mjs]
    activeDeadlineSeconds: 600
    envFrom:
      - secretRef: { name: my-app-env-secret }
env:
  NUXT_JOBS_SCHEDULE: '1'
  NUXT_PAGE_SIZE: 500
  NUXT_UPLOAD_LIMIT: '67108864'
`,
  'deploy/values-imgproxy.yaml': `app:
  name: imgproxy
  automountServiceAccountToken: false
  terminationGracePeriodSeconds: 65
  useSecret: true
env:
  IMGPROXY_ALLOWED_SOURCES: https://my-app-files.example.com/
  IMGPROXY_ALLOW_PRIVATE_SOURCE_ADDRESSES: 'true'
  IMGPROXY_MAX_REDIRECTS: '0'
  IMGPROXY_WORKERS: '2'
  IMGPROXY_MAX_SRC_RESOLUTION: '64'
  IMGPROXY_MAX_SRC_FILE_SIZE: '67108864'
  IMGPROXY_TIMEOUT: '30'
  IMGPROXY_DOWNLOAD_TIMEOUT: '20'
  IMGPROXY_GRACEFUL_STOP_TIMEOUT: '60'
  IMGPROXY_ENABLE_DEBUG_HEADERS: 'true'
  IMGPROXY_AUTO_ROTATE: 'true'
  IMGPROXY_STRIP_METADATA: 'true'
`,

  'lanes/lane.toml': `[image]
ref = "build:lanes/runner.Dockerfile"
[install]
cmd = "bun install"
marker = "node_modules"
[dev]
cmd = ["sh", "-c", "bun scripts/assert-dev-bucket.ts NUXT_DO_SPACES_BUCKET && NUXT_WORKERS=1 exec bun --bun node_modules/.bin/nuxt dev --host"]
health = "/api/health/ready"
[env]
NUXT_TELEGRAM_TOKEN = ""
`,
  'lanes/runner.Dockerfile': `FROM ${RUNNER_BUN}
RUN test "$(bun --version)" = "1.5.0"
RUN apt-get update && apt-get install -y \\
    chromium \\
    ffmpeg \\
    git \\
    postgresql-client \\
 && rm -f /usr/local/bin/node /usr/bin/node
`,
  'lanes/imgproxy.yaml': `apiVersion: apps/v1
kind: Deployment
metadata: { name: imgproxy }
spec:
  template:
    spec:
      containers:
        - name: imgproxy
          image: ${IMGPROXY}
          env:
            - { name: IMGPROXY_KEY, value: 'aa11' }
            - { name: IMGPROXY_SALT, value: 'bb22' }
            - { name: IMGPROXY_ALLOWED_SOURCES, value: 'http://rustfs:9000/\${BUCKET}/,https://my-app-files-dev.example.com/' }
            - { name: IMGPROXY_ALLOW_PRIVATE_SOURCE_ADDRESSES, value: 'true' }
            - { name: IMGPROXY_MAX_REDIRECTS, value: '0' }
            - { name: IMGPROXY_WORKERS, value: '1' }
            - { name: IMGPROXY_MAX_SRC_RESOLUTION, value: '64' }
            - { name: IMGPROXY_MAX_SRC_FILE_SIZE, value: '67108864' }
            - { name: IMGPROXY_TIMEOUT, value: '30' }
            - { name: IMGPROXY_DOWNLOAD_TIMEOUT, value: '20' }
            - { name: IMGPROXY_GRACEFUL_STOP_TIMEOUT, value: '60' }
            - { name: IMGPROXY_ENABLE_DEBUG_HEADERS, value: 'true' }
            - { name: IMGPROXY_AUTO_ROTATE, value: 'true' }
            - { name: IMGPROXY_STRIP_METADATA, value: 'true' }
---
apiVersion: v1
kind: Service
metadata: { name: imgproxy }
spec:
  ports: [{ port: 8080 }]
`,
  'lanes/spaces/dev-bucket-cors.xml': `<!-- бакет прода my-app-files сюда не относится -->
<CORSConfiguration>
  <CORSRule>
    <AllowedOrigin>http://*.lanes.example.com</AllowedOrigin>
    <AllowedOrigin>https://*.lanes.example.com</AllowedOrigin>
    <AllowedMethod>PUT</AllowedMethod>
    <AllowedMethod>GET</AllowedMethod>
    <AllowedMethod>HEAD</AllowedMethod>
    <AllowedHeader>content-type</AllowedHeader>
    <AllowedHeader>x-amz-acl</AllowedHeader>
  </CORSRule>
</CORSConfiguration>
`,
  'lanes/spaces/dev-bucket-lifecycle.xml': `<LifecycleConfiguration>
  <Rule>
    <Expiration><Days>7</Days></Expiration>
    <AbortIncompleteMultipartUpload><DaysAfterInitiation>1</DaysAfterInitiation></AbortIncompleteMultipartUpload>
  </Rule>
</LifecycleConfiguration>
`,
  '.env.test': `NUXT_TELEGRAM_TOKEN=dummy
NUXT_IMGPROXY_URL=http://imgproxy:8080
NUXT_IMGPROXY_KEY=aa11
NUXT_IMGPROXY_SALT=bb22
`,
  '.oxlintrc.json': `{
  // Категории и правила — из пакета.
  "extends": ["${PRESET}"],
  "env": { "browser": true, "node": true, "es2025": true },
  "options": { "reportUnusedDisableDirectives": "error" },
  "rules": { "no-underscore-dangle": ["error", { "allow": ["_count"] }] },
  "ignorePatterns": ["node_modules", ".nuxt", ".output", "dist", ".tmp", "drizzle/**/*.ts", "**/*.md"],
}
`,
  '.oxfmtrc.json': json({
    ...FORMAT,
    sortTailwindcss: {},
    ignorePatterns: ['node_modules', '.nuxt', '.output', 'dist', 'docs'],
  }),
  /* The project's own block next to the reference ones, keywords in capitals: people write it that way too. */
  'lanes/db-reset.sql': `-- Гигиена копии прода.
DO $$
BEGIN
  IF to_regclass('public.inbound_events') IS NOT NULL THEN
    UPDATE inbound_events SET status = 'failed';
  END IF;
END
$$;

${readFileSync(join(REFERENCE, 'lane-reset.sql'), 'utf8')
  /* The project has its own comments: the comparison does not see them. */
  .replaceAll(/^ *--.*\n/gmu, '')
  .replace('do $$', () => 'DO $$')
  .replace('begin\n', 'begin\n  -- гасим очередь копии\n  /* и расписания */\n')}`,
  'app/utils/menu.ts': `/* i-lucide-nope здесь только в комментарии. */
export const menu = (name: string): string[] => ['i-lucide-rocket', \`i-lucide-\${name}\`, \`i-lucide-rocket-\${name}\`]
`,
  'app/plugins/reload.client.ts': `export default defineNuxtPlugin((nuxtApp) => {
  /* reloadNuxtApp здесь нельзя: перезагрузкой владеет пакет. */
  nuxtApp.hook('app:manifest:update', (meta) => console.info('новая сборка', meta, 'reloadNuxtApp'))
  nuxtApp.hook('app:error', () => reloadNuxtApp())
})
`,
  'server/db/users.ts': `import { sql } from 'drizzle-orm'
import { boolean, check, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core'

export const users = pgTable('users', { email: text().notNull(), emailVerified: boolean().notNull() }, (t) => [
  uniqueIndex('users_email_lower_key').on(sql\`lower(\${t.email})\`),
])

export const admins = pgTable('admins', { email: text().notNull(), emailVerified: boolean().notNull() }, (t) => [
  uniqueIndex('admins_email_key').on(t.email),
  check('admins_email_lowercase', sql\`\${t.email} = lower(\${t.email})\`),
])

/* Зеркало чужой базы: почта без проверки — не таблица входа. */
export const contacts = pgTable('contacts', { email: text().notNull() })
`,
  'server/utils/frames.ts': `export function emitChanged(model: string): string {
  return model
}
`,
  'server/utils/dev-only.ts': `import { getRuntimeConfig } from '../runtime-config'

export function assertDevOnly(isDev: boolean = import.meta.dev): void {
  if (!isDev && !getRuntimeConfig().testMode) {
    throw new Error('404')
  }
}
`,
  'server/modules/identity/dev-login.ts': `import { defineHandler } from 'nitro'

import { assertDevOnly } from '../../utils/dev-only'

export const devLogin = defineHandler(() => {
  assertDevOnly()
  return 'вошли'
})
`,
  'server/api/dev-login.get.ts': `export { devLogin as default } from '~~/server/modules/identity'\n`,
  'server/modules/orders/orders-create.ts': `import { defineHandler } from 'nitro'

import { db } from '../../db/client'
import { emitChanged } from '../../utils/frames'

export const ordersCreate = defineHandler(async () => {
  await db.transaction(async () => undefined)
  emitChanged('Order')
})
`,
  'server/api/orders/index.post.ts': `export { ordersCreate as default } from '~~/server/modules/orders'\n`,
  'lefthook.yml': `pre-push:
  jobs:
    - name: format
      run: LANE_PLACE=home sh scripts/hook-run.sh bun run fmt:check
    - name: lint
      run: sh scripts/hook-run.sh bun run lint
    - name: typecheck
      run: bun run typecheck
    - name: lint in .vue
      run: bun run lint:vue
    - name: changed
      run: bun run test:changed
    - name: project
      run: bun run test:project
`,

  'drizzle/0000_init/migration.sql': 'select 1;\n',
  'public/icon.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>\n',
  'scripts/migrate.ts': `import { log } from './lib/log.ts'\n\nlog('миграции')\n`,
  'scripts/lib/log.ts': `import { name } from '../../package.json' with { type: 'json' }

export const log = (line: string): void => console.log(\`[\${name}] \${line}\`)
`,
  'scripts/publish-assets.ts': `import { publishAssets } from '@mttzzz/nuxt-stack/cli/publish-assets'\n\nawait publishAssets()\n`,
  'scripts/assert-dev-bucket.ts': `#!/usr/bin/env bun\nprocess.exit(0)\n`,

  'app/pages/index.vue': `<script setup lang="ts">
/* useFetch( здесь только в комментарии */
import { computed } from 'vue'

const title = computed(() => 'useAsyncData(…) — строка, а не вызов')
</script>

<template>
  <p>Don't useFetch('/api/orders') here: {{ title }}</p>
  <!-- i-lucide-nope -->
  <UIcon name="i-lucide-close" />
</template>
`,
  'app/pages/share.vue': `<script setup lang="ts">
const { data } = await useFetch('/api/orders')
</script>
`,
  'app/error.vue': `<script setup lang="ts">
const { error } = defineProps<{ error: { statusCode: number } }>()

/* Не error.message: он английский. */
const text = error.statusCode === 404 ? 'Такой страницы нет' : failureText(error, { fallback: 'Страница не открылась' })
</script>

<template>
  <UError :error="{ statusCode: error.statusCode, statusMessage: text }" />
</template>
`,
  /* Each one has a name, but each in its own way. */
  'app/pages/names.vue': `<script setup lang="ts">
/* <UButton icon="i-lucide-x" /> здесь — только слова. */
import FindField from '../components/search-field.vue'
</script>

<template>
  <AppLogo aria-label="На главную" />
  <UButton icon="i-lucide-x" aria-label="Закрыть" />
  <UButton icon="i-lucide-x" :ariaLabel="title" />
  <UButton icon="i-lucide-x" label="Удалить" :ui="{ label: 'max-sm:sr-only' }" />
  <UButton icon="i-lucide-x" v-bind="action" />
  <u-button icon="i-lucide-x">{{ title }}</u-button>
  <UButton><OrderTitle /></UButton>
  <UButton><OrderTree /></UButton>
  <UButton><UUser :name="name" /></UButton>
  <a href="/orders"><img src="/icon.svg" alt="Заказы" /></a>
  <UFormField label="Почта"><FindField /></UFormField>
  <UFormField><template #label>Город</template><USelect /></UFormField>
  <label>Количество <UInputNumber /></label>
  <OrderFields><template #price><UInputNumber /></template></OrderFields>
  <USwitch aria-label="Включён" />
  <URadioGroup legend="Срок" />
  <UCheckbox><template #label>Согласен</template></UCheckbox>
  <label for="city">Город</label><UInput id="city" />
  <UInput placeholder="Поиск" />
  <UModal title="Заказ" />
  <iframe src="https://example.com" title="Карта" />
  <OrderTitle title="Заказ" />
  <USlideover><template #title>Заказ</template></USlideover>
</template>
`,
  'app/components/app-logo.vue': '<template>\n  <NuxtLink to="/"><svg><path /></svg></NuxtLink>\n</template>\n',
  'app/components/order-title.vue': '<template>\n  <span>Заказ</span>\n</template>\n',
  /* Nested in itself. */
  'app/components/order-tree.vue': '<template>\n  <ul><OrderTitle /><OrderTree /></ul>\n</template>\n',
  'app/components/order-link.vue': '<template>\n  <NuxtLink to="/orders"><slot /></NuxtLink>\n</template>\n',
  'app/components/order-fields.vue': '<template>\n  <form><slot name="price" /></form>\n</template>\n',
  'app/components/search-field.vue': '<template>\n  <UInput type="email" />\n</template>\n',
  'app/components/order-chart.vue': `<script setup lang="ts">
import { VisXYContainer } from '@unovis/vue/containers/xy-container'
</script>

<template>
  <VisXYContainer />
</template>
`,
  'app/pages/actions.vue': `<template>
  <div @click.self="close"><p>Щелчок мимо</p></div>
  <div @click="focus"><UInput aria-label="Поиск" /></div>
  <UPageCard to="/orders"><UBadge @click="open" /></UPageCard>
  <UBadge as="button" @click="toggle" />
  <component :is="tag" @click="toggle" />
  <li role="option" @click="choose"><p /></li>
  <div @click.stop><p /></div>
  <UForm :schema="schema" novalidate><SearchField /></UForm>
  <UForm :schema="schema"><OrderTree /></UForm>
  <UForm :schema="schema"><UInput type="email" aria-label="Почта" disabled /></UForm>
  <UForm :state="state"><UInput type="email" aria-label="Почта" /></UForm>
  <UFileUpload accept="image/*" @reject="explain" />
  <UFileUpload v-slot="{ open }" accept="image/*"><UButton label="Выбрать" @click="open()" /></UFileUpload>
  <UFileUpload accept="image/*"><UButton label="Выбрать" /></UFileUpload>
  <UFileUpload accept="image/*" :dropzone="false" />
  <UFileUpload accept="image/*" v-bind="upload" />
  <UFileUpload accept="*" />
</template>
`,
  'app/pages/weight.vue': `<template>
  <LazyOrderChart />
  <OrderTree />
  <UCalendar />
  <UModal title="Срок"><template #body><UCalendar /></template></UModal>
  <UModal title="Строки"><UButton label="Открыть" /><template #body><LazyUTable /></template></UModal>
</template>
`,
  'app/queries/orders.ts': `/* $fetch('/api/nope') здесь — только слова. */
export const orders = () => $fetch<string[]>('/api/orders')
export const legacy = () => $fetch<string>('/api/legacy')
export const add = (body: object) => $fetch('/api/orders', { method: 'POST', body })
export const pay = () => $fetch('/api/orders', { body: { method: 'card' }, method: 'POST' })
export const send = (options: object) => $fetch('/api/orders', options)
export const order = (id: number, query: string) => $fetch(\`/api/orders/\${id}\${query}\`)
export const file = (key: string) => '/api/files/' + key
export const page = (kind: string) => (kind === 'files' ? '/api/files' : '/api/orders')
export const isOwn = (url: string) => url.startsWith('/api/')
export const load = (url: string) => $fetch(url)
/* Слово timeout здесь — не срок запроса. */
export const late = (timeout: boolean) => $fetch('/api/orders', { query: { timeout }, retry: timeout ? 1 : 0 })
/* Начало адреса, а не адрес. */
const HEALTH = '/api/health'
export const ready = () => $fetch(\`\${HEALTH}/ready\`)
`,
  'app/pages/files.vue': `<template>
  <img src="/api/files/a/b.png" alt="Схема" />
  <img :src="\`/api/files/\${key}?w=100\`" alt="Фото" />
</template>
`,

  'server/runtime-config.ts': `import { useRuntimeConfig } from 'nuxt/server'\n\nexport const getRuntimeConfig = (): unknown => useRuntimeConfig()\n`,
  'server/middleware/headers.ts': `import { defineHandler } from 'nitro'

/* defineEventHandler из nuxt/server подменил бы запрос. */
export default defineHandler((event) => {
  event.res.headers.set('x-app', 'my-app')
})
`,
  'server/plugins/auth.ts': `import type { H3Event } from 'nitro/h3'\n\nimport { auth } from '../utils/auth'\n\nexport type Event = H3Event\nexport { auth }\n`,
  'server/utils/auth.ts': `import { currentUser } from '~~/server/modules/identity'

import { sendCode } from './mail'

/* Собирает модуль с почтой, поэтому стоит над модулями. */
export const auth = { currentUser, sendCode }
`,
  'server/utils/mail.ts': `import type { Address } from '~~/shared/utils/address'

/* Письма ставят модули: import { ordersFeed } from '~~/server/modules/orders' — но не отсюда. */
export const sendCode = (to: Address): string => to.email
`,
  'server/utils/live.ts': `/* Запасной путь: ручка нужна, только когда шина молчит. */
export const deliver = async (): Promise<unknown> => import('../api/legacy.get')
`,
  /* An api directory that has nothing to do with routes. */
  'shared/api/types.ts': `export interface Account {\n  email: string\n}\n`,
  'shared/utils/address.ts': `import type { Account } from '../api/types'\n\nexport type Address = Account\nexport const normalize = (email: string): string => email.trim().toLowerCase()\n`,
  'server/db/client.ts': `import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'

import { relations } from './schema'

export const db = drizzle({ client: postgres('postgres://localhost/my_app'), relations })
`,
  'server/db/schema.ts': `import { defineRelations } from 'drizzle-orm'
import { integer, jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core'

export const orders = pgTable('orders', {
  id: integer().primaryKey(),
  status: text().notNull(),
  createdAt: timestamp({ mode: 'date' }).notNull(),
  meta: jsonb(),
})
export const items = pgTable('items', { id: integer().primaryKey(), orderId: integer().notNull() })
export const relations = defineRelations({ orders, items }, (r) => ({
  orders: { items: r.many.items() },
  items: { order: r.one.orders({ from: r.items.orderId, to: r.orders.id }) },
}))
`,
  'server/realtime-tables.ts': `import { defineTables, watch } from '@mttzzz/nuxt-stack/realtime/changes'

import { items, orders } from './db/schema'
import { users } from './db/users'

export const tables = defineTables({
  /* Orders are on every page: { all of them }. */
  orders: watch(orders, ['id', 'status'], (row) => [\`item/orders/\${row.id}\`, \`group/\${row.status}\`]),
  items: watch(items, ['orderId'], (row) => [\`item/orders/\${row.orderId}\`]),
  'users': watch(users, ['email'], () => ['all']),
  admins: 'changed by a command, with a new rollout',
  contacts: 'nobody looks at it live: { not a brace }',
})
`,
  'server/api/health/ready.get.ts': `import { defineHandler } from 'nitro'\n\nexport default defineHandler(() => ({ status: 'ready' }))\n`,
  'server/api/orders/index.get.ts': `/* Список заказов. */\nexport { ordersList as default } from '~~/server/modules/orders'\n`,
  'server/api/orders/[id]/index.get.ts': `export { ordersList as default } from '~~/server/modules/orders'\n`,
  'server/api/files/[...key].get.ts': `export { readUpload as default } from '~~/server/modules/files'\n`,
  'server/api/legacy.get.ts': `import { defineHandler } from 'nitro'\n\nexport default defineHandler(() => 'ещё не в модуле')\n`,
  'server/routes/feed.get.ts': `export { ordersFeed as default } from '~~/server/modules/orders'\n`,
  'server/modules/files/index.ts': `export { readUpload } from './upload'\nexport type { StoredFile } from './upload'\n`,
  'server/modules/files/upload.ts': `import { defineAbility } from '@mttzzz/nuxt-stack/access'
import { defineProtectedEventHandler } from '@mttzzz/nuxt-stack/access/server'
import { defineHandler } from 'nitro'

export interface StoredFile {
  key: string
}

/* Тело читает сам, поэтому обёртка — из nitro. */
export const readUpload = defineHandler(async (event) => {
  const form = await event.req.formData()
  return form.get('file')
})

export const readAvatar = defineProtectedEventHandler(
  defineAbility(() => true),
  async (event) => (await event.req.formData()).get('avatar'),
)
`,
  'server/modules/identity/index.ts': `export { currentUser } from './current-user'\nexport { devLogin } from './dev-login'\n`,
  'server/modules/identity/current-user.ts': `import { db } from '../../db/client'\n\nexport const currentUser = (): unknown => db\n`,
  'server/modules/identity/registry.ts': `/* Для консольных команд. */\nexport { addAdmin, type Admin } from './admins'\n`,
  'server/modules/identity/admins.ts': `import type { db } from '~~/server/db/client'

import { hash } from './hash'

export type Admin = readonly [client: typeof db, id: string]
export const addAdmin = (client: typeof db, email: string): Admin => [client, hash(email)]
`,
  'server/modules/identity/hash.ts': `import { createHash } from 'node:crypto'

import { normalize } from '#shared/utils/address'

export const hash = (text: string): string => createHash('sha256').update(normalize(text)).digest('hex')
`,
  'server/modules/orders/index.ts': `export { ordersList } from './orders-list'\nexport { ordersFeed } from './orders-feed'\nexport { ordersCreate } from './orders-create'\n`,
  'server/modules/orders/orders-list.ts': `import { EmptyFilter, sql } from 'drizzle-orm'
import { defineEventHandler, getRouterParam } from 'nuxt/server'

import type { StoredFile } from '~~/server/modules/files'

import { db } from '../../db/client'

export const file: StoredFile = { key: '' }

export function findOrders(status: string | undefined, since: Date): unknown {
  return db.query.orders.findMany({
    where: { status: status ?? EmptyFilter, createdAt: { gte: since }, items: true },
    with: { items: { where: { id: { gt: 0 } } } },
    orderBy: { id: 'asc' },
  })
}

export const ordersList = defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id', { decode: true })
  await db.execute(sql\`update orders set meta = \${JSON.stringify({ id })}::text::jsonb where meta = '{}'::jsonb\`)
  return findOrders(id, new Date())
})
`,
  'server/modules/orders/orders-feed.ts': `import { defineEventHandler } from 'nuxt/server'
import { $fetch } from 'ofetch'

export { sendCode } from '~~/server/utils/mail'

export const ordersFeed = defineEventHandler(() => $fetch('https://example.com/feed', { signal: AbortSignal.timeout(10_000) }))
`,
  /* Each one that makes outbound calls itself has a deadline. */
  'server/utils/requests.ts': `import { $fetch } from 'ofetch'

export const local = () => $fetch('/api/orders')
export const read = (url: string, signal: AbortSignal) => fetch(url, { signal })
export const pass = (url: string, init: RequestInit) => fetch(url, init)
export const post = (url: string, init: RequestInit) => fetch(url, { ...init, method: 'POST' })
export const inner = (service: { fetch: typeof fetch }, url: string) => service.fetch(url)
export const bank = $fetch.create({ baseURL: 'https://example.com' })
/* У самого fetch в Bun timeout — предел тишины, рядом со сроком он на месте. */
export const stream = (url: string, signal: AbortSignal) => fetch(url, { signal, timeout: false })
export const list = {
  async fetch(page: number): Promise<number> {
    return page
  },
}
`,

  'test/unit/infra/guards.test.ts': `import { stackGuards } from '@mttzzz/nuxt-stack/test/guards'\n\nstackGuards({})\n`,
  'test/unit/reload.test.ts':
    'const load = (n: number): unknown => import(`~~/server/db/schema?${n}`)\nexport { load }\n',
  'test/unit/server/modules/orders/orders-list.test.ts': `import { expect, it } from 'bun:test'

import { findOrders } from '~~/server/modules/orders/orders-list'

it('ждёт проверки промисов', async () => {
  await expect(Promise.resolve(findOrders)).resolves.toBeDefined()
  await Promise.all([expect(Promise.reject(new Error('нет'))).rejects.toThrow('нет')])
  expect('expect(x).rejects').toBeString()
})
`,
  'test/integration/orders.test.ts': `import { ordersList } from '~~/server/modules/orders'\n\nexport { ordersList }\n`,

  '.nuxt/components.d.ts': [
    ...['app-logo', 'order-title', 'order-tree', 'order-link', 'order-fields', 'search-field', 'order-chart'].map(
      (name) => {
        const component = name.replaceAll(/(?:^|-)(?<letter>\w)/gu, (_, letter: string) => letter.toUpperCase())
        return `export const ${component}: typeof import("../app/components/${name}.vue").default`
      },
    ),
    'export const UModal: typeof import("../node_modules/@nuxt/ui/dist/runtime/components/Modal.vue").default',
    '',
  ].join('\n'),
  '.nuxt/tsconfig.server.json': json({
    compilerOptions: {
      lib: ['ESNext'],
      module: 'preserve',
      moduleResolution: 'bundler',
      noEmit: true,
      paths: { '#shared/*': ['../shared/*'], '~~/*': ['../*'] },
      skipLibCheck: true,
      strict: true,
      target: 'ESNext',
      types: [],
    },
    include: ['../server/**/*'],
  }),
}

export const MODULES = {
  above: { 'server/utils/auth.ts': 'вход собирают из модуля и почты' },
  allowed: { files: [], identity: [], orders: [] },
  entries: { identity: { 'registry.ts': 'консольные команды' } },
  except: { 'server/utils/live.ts': 'запасная доставка, когда шина молчит' },
  typesOnly: { orders: ['files'] },
}

export const OPTIONS: StackGuardsOptions = {
  clientData: { except: { 'app/pages/share.vue': 'страница без скриптов приложения' } },
  deployWorkflows: { prodBucket: 'my-app-files' },
  dockerfiles: { packages: ['ffmpeg'] },
  mutationFrames: {
    call: ['emit*'],
    except: { 'server/plugins/auth.ts': 'только собирает вход, строк не пишет' },
    wrappers: ['createReorderEndpoint'],
  },
  imgproxy: {
    clientTimeoutMs: 40_000,
    laneSource: 'https://my-app-files-dev.example.com/',
    maxFileBytes: 10_000_000,
    prodSource: 'https://my-app-files.example.com/',
  },
  laneBuckets: { cdn: 'cdn.example.com', dev: 'my-app-files-dev', prod: 'my-app-files' },
  laneContract: { packages: ['ffmpeg'] },
  routeShape: {
    glue: { 'server/api/health/ready.get.ts': 'проба собирает все модули' },
    pending: ['server/api/legacy.get.ts'],
  },
  serverImports: { h3: { 'server/plugins/auth.ts': 'класс события' } },
  serverModules: MODULES,
  shutdownBudget: { budgetMs: 40_000 },
  vueSingletons: { except: { 'radix-vue/@floating-ui/vue': 'своя копия внутри пакета' } },
}

/* Real packages are needed only by the type check and the migration comparison. */
const LINKED = ['drizzle-kit', 'drizzle-orm', 'postgres']

/** New contents of files: `undefined` deletes the file. */
export type Changes = Readonly<Record<string, string | undefined>>

function apply(root: string, changes: Changes): void {
  for (const [file, text] of Object.entries(changes)) {
    const path = join(root, file)
    if (text === undefined) {
      rmSync(path, { force: true })
    } else {
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, text)
    }
  }
}

export interface Project {
  root: string
  /**
   * A project with edits. The guards and Bun remember what they have read by path, so the directory gets
   * a new name every time: this is cheaper than writing the project anew.
   */
  change: (changes: Changes) => string
  remove: () => void
}

export function createProject(): Project {
  const parent = mkdtempSync(join(tmpdir(), 'guards-'))
  let count = 0
  let applied: Changes = {}
  const project: Project = {
    root: join(parent, 'green'),
    change(changes) {
      apply(project.root, Object.fromEntries(Object.keys(applied).map((file) => [file, GREEN[file]])))
      apply(project.root, changes)
      applied = changes
      count += 1
      const next = join(parent, `change-${count}`)
      renameSync(project.root, next)
      project.root = next
      return next
    },
    remove: () => rmSync(parent, { recursive: true, force: true }),
  }
  apply(project.root, GREEN)
  for (const name of LINKED) symlinkSync(join(PACKAGE_MODULES, name), join(project.root, 'node_modules', name))
  return project
}
