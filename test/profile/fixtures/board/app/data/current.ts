import { type Portal, portalOf } from './portals'

let made: Portal | undefined

/** The portal of the address, one for the life of the tab. */
export function currentPortal(): Portal {
  made ??= portalOf(new URLSearchParams(location.search))
  return made
}
