/* Of `./protocol.ts`, and apart from it: every page of a portal pays for what stands here. */

/** On a read of a live query: the state of the answer the tab has, `none` when it has none. On the answer: what has come, `same`,
 *  `difference` or `whole`, and the state it leads to. */
export const STATE_HEADER = 'x-realtime-state'
/** The tab has no state yet and will come again. */
export const NO_STATE = 'none'
