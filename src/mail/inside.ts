/* WHETHER A MAIL SERVER IS ONE OF OURS, by its address alone. Unknown means outside. */

import { BlockList, isIP } from 'node:net'

/* A name of one word (`mailpit`, `localhost`; not a number, which is an address too) and the endings nobody outside can have:
   a cluster's, and those reserved for private networks and for tests. */
const OWN_NAME = /^[a-z][^.]*$|\.(?:svc|local|internal|localhost|test|invalid)$/iu

/** Loopback, a private network, a service of the cluster. */
export function isInside(host: string): boolean {
  const version = isIP(host)
  if (version === 0) return OWN_NAME.test(host)
  /* Not at the load of the module: a bundler may drop what a module only does to its own list. */
  const own = new BlockList()
  own.addSubnet('127.0.0.0', 8)
  own.addSubnet('10.0.0.0', 8)
  own.addSubnet('172.16.0.0', 12)
  own.addSubnet('192.168.0.0', 16)
  own.addAddress('::1', 'ipv6')
  own.addSubnet('fc00::', 7, 'ipv6')
  return own.check(host, version === 4 ? 'ipv4' : 'ipv6')
}
