/* A library that the bundler leaves external, like `sharp`. It executes before the project code, and
   a crash in it is caught only by a Sentry init that is the first import in `index.mjs`. */
export function crashAt(stage) {
  if (process.env.CRASH === stage) throw new RangeError(`crash at ${stage}`)
}

crashAt('library')
