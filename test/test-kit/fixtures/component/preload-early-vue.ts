/* Статический import поднимается выше вызова: vue загружается без DOM. */
import { ref } from 'vue'

import { componentPreload } from '@mttzzz/nuxt-stack/test/component'

await componentPreload()
ref(0)
