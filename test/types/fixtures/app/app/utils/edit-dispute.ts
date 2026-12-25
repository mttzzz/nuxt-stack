import { useEditForm } from '@mttzzz/nuxt-stack/forms'
import EditDispute from '@mttzzz/nuxt-stack/forms/dispute'
import { useSelectSearch } from '@mttzzz/nuxt-stack/tables'

interface User {
  id: number
  name: string
  roleId: number
}

export function lines(user: User): unknown[] {
  const form = useEditForm({
    record: () => user,
    fields: (row) => ({ name: row?.name ?? '', roleId: row?.roleId ?? 0 }),
  })
  const roles = useSelectSearch<number>({ endpoint: '/api/selects/roles' })
  return [
    EditDispute({ form, name: 'roleId', text: roles.labelOf }),
    EditDispute({ form, name: 'name', text: true }),
    EditDispute({ form, name: 'roleId', text: (id) => id.toFixed() }),
    EditDispute({ form, name: 'name' }),
    // @ts-expect-error -- the form has no such field
    EditDispute({ form, name: 'phone' }),
    // @ts-expect-error -- the field value is a number
    EditDispute({ form, name: 'roleId', text: (id: string) => id }),
  ]
}
