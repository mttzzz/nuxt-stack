import { crashAt } from 'native-lib'
import { definePlugin } from 'nitro'

crashAt('import')

export default definePlugin(() => crashAt('plugin'))
