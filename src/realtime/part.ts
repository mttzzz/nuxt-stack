/* A PART OF THE PACKAGE WITH TABLES OF ITS OWN (`/voice`, `/telegram/link`): live as soon as the portal has `stack.realtime`, without a line
   of the portal's. Its tables join those of the project in the migrator step (`changes/migrate.ts`) and in the reader (`index.ts`). */

import type { ChangesDatabase } from './changes/reader.ts'
import type { Tables } from './changes/tables.ts'
import type { Visitor } from './index.ts'
import type { Circle } from './protocol.ts'

export interface LivePart {
  tables: Tables
  /** Its own handle of the project's database: the project itself may watch nothing. */
  db: ChangesDatabase
  /** The circles its tables tell, beside those everybody has. */
  circlesOf?: (visitor: Visitor) => readonly Circle[]
  /** The triggers stand and there is a gate: from now on its changes are told, and `changed` of the project is not called. */
  taken: () => void
}
