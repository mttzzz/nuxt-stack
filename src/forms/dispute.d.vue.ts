/* Объявление `dispute.vue`: чужих `.vue` проверка типов проекта не разбирает. Имена пропсов сверяет test/forms/dispute-types.test.ts. */

import type { AllowedComponentProps, ComponentCustomProps, VNode, VNodeProps } from 'vue'

import type { EditForm } from './index.ts'

export interface EditDisputeProps<Fields extends object, Name extends keyof Fields & string> {
  /** То, что вернул `useEditForm`. */
  form: Pick<EditForm<object, Fields>, 'state' | 'disputes' | 'take' | 'restore' | 'showsDispute'>
  /** Поле формы, под которым стоит строка. */
  name: Name
  /**
   * Чужое значение словами: `true` — как есть, функция — своими (название вместо `id`, дата по-русски); у `useSelectSearch` это `labelOf`. Без
   * него или пока он отвечает `undefined`, человек увидит новое в самом поле, нажав «Показать новый»: так — для длинного текста и сложных полей.
   */
  text?: true | ((value: Fields[Name]) => string | undefined) | undefined
}

declare const EditDispute: <Fields extends object, Name extends keyof Fields & string>(
  props: EditDisputeProps<Fields, Name> & VNodeProps & AllowedComponentProps & ComponentCustomProps,
) => VNode
export default EditDispute
