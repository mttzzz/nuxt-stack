import { defineHandler } from 'nitro/h3'

export default defineHandler(() => ({
  name: 'Anna',
  email: 'anna@example.com',
  image: null as string | null,
  phone: '',
  hasReports: true,
}))
