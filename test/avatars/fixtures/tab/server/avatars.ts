import { defineHandler } from 'nitro/h3'

/* Never reached: the test answers in front of this server. The part has to be on for its styles to come. */
const none = defineHandler(() => null)

export default { routes: { file: none, upload: none, remove: none, uploadOf: none, removeOf: none } }
