import { defineHandler, getRouterParam } from 'nitro/h3'

import { STREAM_START, stand } from '../../utils/stand'

/** The snapshot of the portal: how much of the answer is in its database, and where in the stream that is. */
export default defineHandler((event) => stand.turns[getRouterParam(event, 'id')!] ?? { n: 0, position: STREAM_START })
