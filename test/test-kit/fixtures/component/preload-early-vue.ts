import { componentPreload } from '@mttzzz/nuxt-stack/test/component'
/* Статический import поднимается выше вызова: vue загружается без DOM. */
import { ref } from 'vue'

await componentPreload()
ref(0)
