import type { ExhaustiveDataCollection } from '@sentry/core'

/**
 * What the SDK of the server puts into events, listed for every category and explicitly: the SDK defaults are broader and change between versions.
 * The type check will not let a new SDK category through without a decision here. Request bodies, queue jobs and MCP contents are not
 * collected: they hold passwords and payments. The SDK itself replaces the values of the session cookie, `authorization` and keys in
 * the query with `[Filtered]`.
 */
export const DATA_COLLECTION = {
  userInfo: true,
  cookies: true,
  httpHeaders: { request: true, response: true },
  httpBodies: [],
  urlQueryParams: true,
  graphQL: { document: true, variables: true },
  genAI: { inputs: true, outputs: true },
  mcp: { inputs: false, outputs: false },
  databaseQueryData: true,
  queues: false,
  stackFrameVariables: true,
  frameContextLines: 7,
} satisfies ExhaustiveDataCollection
