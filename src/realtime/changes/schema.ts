/* The tables of the package's own schema. The migrator step makes them, the triggers write the log, the reader reads it.

   `log.tx` is the transaction of the write: what was finished after the snapshot of the previous pass is what this pass has not told. `log.at` is for the
   metrics alone: the moment of the statement, a little before the commit.
   `reader` is one row: `cursor` is that snapshot. `past` is an older one: what it sees has been told long ago and is deleted. */

export const SCHEMA_NAME = 'nuxt_stack_realtime'
export const LOG = `${SCHEMA_NAME}.log`
export const READER = `${SCHEMA_NAME}.reader`

/** More values than this and a statement says "any row of this table". */
export const VALUES_MAX = 200
