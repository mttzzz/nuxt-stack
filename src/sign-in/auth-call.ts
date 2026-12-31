/* A REFUSAL OF BETTER AUTH WITHOUT EXCEPTIONS. A file of its own: a page of the first screen that signs somebody out must not carry the state of the
   sign-in form along. */

import { describeFailure, type Failure, MalformedResponseError } from '../errors/index.ts'

export interface AuthFailure extends Failure {
  /** Seconds until the server allows a retry: `X-Retry-After` of the Better Auth limiter or `Retry-After` of our own limit. */
  retryAfter?: number
}

export type AuthResult<Data> = { data: Data; failure?: undefined } | { data?: undefined; failure: AuthFailure }

/** Second argument of a Better Auth client call: without it there is no way to learn how long the pause lasts,
 * the client's response has no headers. */
export interface AuthFetchOptions {
  onError: (context: { response: Response }) => void
}

/** What a Better Auth client call returns. */
export interface AuthAnswer {
  data: unknown
  error: { status: number } | null
}

type AuthData<Answer> = Answer extends { data: infer Data; error: infer Refusal }
  ? null extends Refusal
    ? Data
    : never
  : never

function retryAfterOf({ headers }: Response): number | undefined {
  const seconds = Number(headers.get('x-retry-after') ?? headers.get('retry-after'))
  return seconds > 0 ? seconds : undefined
}

/** A Better Auth client call that does not throw and does not pass off a refusal as success. */
export async function authCall<Answer extends AuthAnswer>(
  call: (fetchOptions: AuthFetchOptions) => PromiseLike<Answer>,
): Promise<AuthResult<AuthData<Answer>>> {
  let retryAfter: number | undefined
  try {
    const { data, error } = await call({
      onError: ({ response }) => {
        retryAfter = retryAfterOf(response)
      },
    })
    /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- no `error`: `data` is the response, not a refusal's `null` */
    if (!error) return { data: data as AuthData<Answer> }
    /* The client puts the body fields next to the status: this is the refusal body. */
    const failure = describeFailure({ status: error.status, data: error })
    return { failure: { ...failure, ...(retryAfter !== undefined && { retryAfter }) } }
  } catch (cause) {
    /* The client throws only when there is no response, and what it throws depends on the browser: the text is not checked. */
    return { failure: { ...describeFailure(new MalformedResponseError()), cause } }
  }
}
