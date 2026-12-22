import { componentPreload } from '@mttzzz/nuxt-stack/test/component'

await componentPreload({ stubs: 'stubs.ts', tsDirs: ['shared/utils', 'app/utils'] })
