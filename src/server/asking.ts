/* FOR WHAT THE DATABASE IS ASKED, said by the code that asks. The server of a test stand alone listens (`../test/stack/runtime/reads.ts`):
   the page inspection has to tell what an answer is made of from what is asked beside it. */

/** `route`: of the answer the statements are for; `undefined`: they are for none. */
type Note = <Value>(route: string | undefined, work: () => Promise<Value>) => Promise<Value>

let note: Note = (_, work) => work()

export function noteAsking(next: Note): void {
  note = next
}

export const askingFor: Note = (route, work) => note(route, work)
