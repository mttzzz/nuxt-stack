export interface WebSocketOptions {
  /** The only upgrade path, together with `app.baseURL`. The match is exact: any other path gets 404, otherwise
   *  the socket would live without the application's hooks. */
  path: `/${string}`
  /** Client frame. Above this Bun drops the connection before assembling the frame in memory; without a limit it is 16 MiB. */
  maxFrameBytes: number
  /** Outgoing buffer of a connection. Whoever does not read their socket gets closed:
   *  the client recovers from a disconnect, but not from a missed frame. */
  backpressureLimitBytes: number
  /** How long a socket lives without a single frame; 120 by default. */
  idleTimeoutSeconds?: number
}

export interface HeadersOptions {
  /** Who may show the application in a frame (`frame-ancestors`). Default: `["'self'"]`; a Mini App adds the address of its client,
   *  one that is embedded nowhere uses `["'none'"]`. */
  frameAncestors?: readonly string[]
}

export interface ServerOptions {
  /** How long Bun keeps a connection on which not a byte is moving: both an idle one and a request waiting for the application's response.
   *  Default: 255, Bun's ceiling; its own 10 seconds silently cut off a long request. */
  idleTimeoutSeconds?: number
  /** Request body limit in megabytes by endpoint address, including `app.baseURL`: `{ '/api/uploads': 500 }`;
   *  `*` in an address stands for one whole segment; an exact address goes before a pattern, of two patterns the first;
   *  the rest get 128. More than 128 suits an endpoint that reads the body as a stream:
   *  the others could not fit that much in memory. */
  bodyLimitsMb?: Readonly<Record<string, number>>
  /** The application's WebSocket (`defineWebSocketHandler`). Off by default: `crossws` is then not needed
   *  and does not get into the build. */
  websocket?: false | WebSocketOptions
}
