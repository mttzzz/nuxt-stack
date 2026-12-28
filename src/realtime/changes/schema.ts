/* The tables of the package's own schema. The migrator step makes them, the triggers write the log, the reader reads it.

   `log.tx` is the transaction of the write: what was finished after the snapshot of the previous pass is what this pass has not told.
   `log.at` is for the metrics alone: the moment of the statement, a little before the commit.
   `log.rows` are the named columns of the touched rows, `[]` when they are too many, null when it is not known which.
   `reader` is one row: `cursor` is that snapshot. `past` is an older one: what it sees has been told long ago and is deleted.
   `turned_at` is when it was last cleaned; long ago means that nobody reads the log, and the triggers write nothing. `server` is where the
   cursor belongs. `free_at` is when the gate will have carried all that was told to it, at the pace the reader allows itself. */

export const SCHEMA_NAME = 'nuxt_stack_realtime'
export const LOG = `${SCHEMA_NAME}.log`
export const READER = `${SCHEMA_NAME}.reader`

/** Which server this is, and which of its lives: a promoted replica begins a new timeline, and may lack the last writes of the former one.
 *  A restart loses nothing and changes nothing here. */
export const SERVER = `(select system_identifier from pg_control_system()) || '/' || left(pg_walfile_name(pg_current_wal_lsn()), 8)`

/** A statement that touches more rows than this is a bulk: it names whom it concerns, and no rows. */
export const IDS_MAX = 200
/** More different values than this, of one statement or of one pass, are "any row of this table": it concerns everybody. */
export const VALUES_MAX = 2_000

/** Nobody has read the log for so long: the triggers write nothing until somebody does. */
export const ASLEEP = '1 hour'
