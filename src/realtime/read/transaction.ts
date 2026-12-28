/** The transaction of a run: what `db.transaction` of the project gives to its function. */
export type TransactionOf<Db> = Db extends {
  transaction: (run: (tx: infer Tx) => Promise<infer _Result>, ...rest: infer _Rest) => unknown
}
  ? Tx
  : never
