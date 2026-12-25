import { componentPreload } from '@mttzzz/nuxt-stack/test/component'
/* A static import is hoisted above the call: vue loads without a DOM. */
import { ref } from 'vue'

await componentPreload()
ref(0)
