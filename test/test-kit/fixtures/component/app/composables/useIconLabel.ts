import type { VNode } from 'vue'

import { ChildCard, UIcon } from '#components'

export const iconLabel = (name: string): VNode => h(UIcon, { name })

export const projectCard = ChildCard
