/* `UForm` OVER A RELOAD, with not a line in a project: what the person has changed in its `state` is offered to him when the same form is there
   again. By the state and not through the fields of the page: a list, a date or an editor cannot be typed into.

   It is the component of Nuxt UI itself with a longer `setup`, not one around it: refs, types and styles stay as they were. */

import UForm from '@nuxt/ui/components/Form.vue'
import { type ComponentInternalInstance, getCurrentInstance, onBeforeUnmount, type SetupContext } from 'vue'

import { clone } from '../forms/values.ts'
import { keeping, type Route } from './keepers.ts'
import { whenAwake } from './wake.ts'

/* What of `UForm` is used. */
export interface FormProps {
  state?: Record<string, unknown>
  name?: string | undefined
  nested?: boolean | undefined
  onSubmit?: unknown
}

/** A form of the page, as the code that keeps finds it. */
export interface FoundForm {
  instance: ComponentInternalInstance
  route: Route | undefined
  /** What stood in the fields before anybody touched it, if that was before this code came. */
  before?: Record<string, unknown>
}

/** With a longer `setup`. */
function withKeeping<Component>(form: Component): Component {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the options of the component, which its public type leaves out
  const component = form as { setup: (props: FormProps, context: SetupContext) => unknown }
  const { setup } = component
  component.setup = (props, context) => {
    const render = setup(props, context)
    if (keeping.parts && !props.nested) {
      const found: FoundForm = { instance: getCurrentInstance()!, route: keeping.route?.() }
      onBeforeUnmount(
        whenAwake(
          ({ attachForm }) => attachForm(found),
          (target) => {
            /* In this form: elsewhere a press may put another record into it. */
            const element: unknown = found.instance.proxy?.$el
            if (target instanceof Node && element instanceof Node && element.contains(target)) {
              found.before ??= clone({ ...props.state })
            }
          },
        ),
      )
    }
    return render
  }
  return form
}

export default withKeeping(UForm)
