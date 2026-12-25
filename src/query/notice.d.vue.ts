/* Объявление `notice.vue`: чужих `.vue` проверка типов проекта не разбирает. */

import type { AllowedComponentProps, ComponentCustomProps, VNodeProps } from 'vue'

declare const ReadNotice: new () => { $props: VNodeProps & AllowedComponentProps & ComponentCustomProps }
export default ReadNotice
