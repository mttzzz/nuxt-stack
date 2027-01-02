/* WHAT BELONGS TO A FORM WITHOUT LYING IN IT: a window, a list, a calendar that its components have teleported to the end of the page. Told by the
   components and not by the page: what stands beside it there may be of another form. */

import { type ComponentInternalInstance, isVNode, Teleport } from 'vue'

/** The forms of the page. */
const forms = new Map<Element, ComponentInternalInstance>()

export function registerForm(form: Element, instance: ComponentInternalInstance): () => void {
  forms.set(form, instance)
  return () => forms.delete(form)
}

/* `isOut`: inside of something teleported. */
function holds(node: unknown, target: Element, isOut = false): boolean {
  if (Array.isArray(node)) return node.some((one) => holds(one, target, isOut))
  if (!isVNode(node)) return false
  const { component, suspense, children, el, type } = node
  if (component) return holds(component.subTree, target, isOut)
  if (suspense) return holds(suspense.activeBranch, target, isOut)
  if (isOut && el instanceof Element) return el.contains(target)
  return holds(children, target, isOut || type === Teleport)
}

export function belongsTo(form: Element, target: Element): boolean {
  return form.contains(target) || holds(forms.get(form)?.subTree, target)
}

/** The form an element is of. */
export function formAround(element: Element): Element | undefined {
  const own = element.closest('form')
  if (own) return own
  for (const form of forms.keys()) if (belongsTo(form, element)) return form
  return undefined
}
