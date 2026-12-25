import { defineHandler } from 'nitro'

import { findOrders } from '../utils/orders.ts'

export default defineHandler(() => findOrders())
