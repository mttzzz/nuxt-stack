/** Better Auth `advanced.ipAddress` for a pod behind one trusted gateway. The sign-in rate limit window
 *  and the address in the session use this address.
 *
 *  The gateway appends the connection address to the END of `X-Forwarded-For`; the left part and any other
 *  address header (`X-Real-IP`, `CF-Connecting-IP`) are written by the client, so only the last element is
 *  read. A non-empty `trustedProxies` turns on reading from the right: without it a client that appended
 *  one element of its own is left without an address — in a rate limit window shared with all such clients.
 *
 *  The list has only loopback: a client from the network never has such an address. Private ranges must not
 *  go here — a request from them would get an address from the forged left part. If another proxy is put in
 *  front of the gateway, the project adds its ranges. */
export const clientAddressOptions: { ipAddressHeaders: string[]; trustedProxies: string[] } = {
  ipAddressHeaders: ['x-forwarded-for'],
  trustedProxies: ['127.0.0.0/8', '::1/128'],
}
