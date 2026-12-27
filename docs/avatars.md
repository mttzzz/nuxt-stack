# Pictures of people — `/avatars`

A person chooses the circle in the browser, the server keeps two copies, a small one for lists and a large one for the profile, and
everybody without a picture gets coloured initials. The copies lie in Postgres and are made by `Bun.Image`: the server needs Bun 1.5.0 or
newer and `drizzle-orm`, and no storage; the tab needs `@nuxt/ui`. The project keeps the address of the large copy in its own column.

## Turning it on

```ts
// nuxt.config.ts
export default defineNuxtConfig({ stack: { avatars: true } })
```

```ts
// server/avatars.ts — without it the build fails
import { defineAvatars } from '@mttzzz/nuxt-stack/avatars'
import { eq } from 'drizzle-orm'

export default defineAvatars({
  db, // drizzle over postgres.js or Bun.SQL
  // The project's own column, in the same transaction as the pictures.
  save: (tx, owner, image) => tx.update(users).set({ image }).where(eq(users.id, owner)),
  // optional: who may change somebody else's picture; without it nobody. May ask the database.
  mayEdit: (user, owner) => allows(editAnyUser, user),
  // optional: owners whose picture a guest sees too; without it nobody's.
  isPublic: (owner) => owner.startsWith('salon:'),
  // optional: the project's live signal, after the commit.
  changed: (owner) => emitInvalidate(owner),
})
```

```ts
// scripts/migrate-prod.ts
import { avatarsSchema } from '@mttzzz/nuxt-stack/avatars/migrate'

await migrate({ steps: [avatarsSchema()] }) // appRole — when the pods do not run under the migrator's role
```

The sign-in is read by the project's session plugin (`defineSessionPlugin`), as for every protected route. Nothing touches the database
until a request or a call asks for it: a build, a prerender and a start need none.

An **owner** is any text: a person's id, `salon:12`. `save` gets it back with the new address, or `null`. It is the only writer of the
column: a write that goes around the package leaves the two disagreeing.

**`save` says when the owner is gone.** An answer that says no row was written — `count: 0` of postgres.js and Bun.SQL, an empty
`returning()` — refuses the whole write (404), and nothing of it stays; so does a throw. A `save` that answers nothing is taken at its word:
for an owner without a column of its own, return nothing.

## The tab: `/avatars/person`, `/avatars/edit`, `/avatars/names`

```vue
<script setup lang="ts">
import AvatarEdit from '@mttzzz/nuxt-stack/avatars/edit'
import PersonAvatar from '@mttzzz/nuxt-stack/avatars/person'
</script>

<template>
  <!-- In a list, a menu, a header: the name stands beside -->
  <PersonAvatar
    :name="user.name"
    :image="user.image"
  />
  <PersonAvatar
    :name="user.name"
    :image="user.image"
    size="3xl"
  />
  <PersonAvatar
    :name="salon.name"
    :image="salon.image"
    :size="160"
  />
  <!-- Alone: say whose it is -->
  <PersonAvatar
    :name="user.name"
    :image="user.image"
    :alt="user.name"
  />

  <!-- On the profile: one's own -->
  <AvatarEdit
    :name="user.name"
    :image="user.image"
  />
  <!-- On a card: somebody else's, by the server's `mayEdit` -->
  <AvatarEdit
    :name="salon.name"
    :image="salon.image"
    :owner="`salon:${salon.id}`"
    @saved="refresh"
  />
</template>
```

### `<PersonAvatar :name :image? :size? :alt? />`

`UAvatar` underneath, so the project's `ui.avatar` theme, `UAvatarGroup`, `UChip` and `chip` work as with any avatar.

- `image` is what the project keeps (`users.image`): an address of `/avatars`, or of any other picture, shown as it is.
- `size`: a size of Nuxt UI (`3xs`…`3xl`, the small copy) or a number of px (above 48 the large copy). A theme that makes a named size
  bigger than 48 px takes a number instead.
- Without a picture, or when it does not load: one or two initials in white on the person's colour. While a picture is on its way the
  circle is the theme's quiet ground.
- A picture that is not square is cut nearer the top (`object-position: 50% 35%`), has a thin line inside its edge, and is white under its
  transparent parts.
- Loaded lazily. Silent to a screen reader: the name is beside it. A picture that stands alone takes `alt`.

### `<AvatarEdit :name :image? :owner? @saved />`

The large circle with «Загрузить фото» or «Изменить», and «Убрать» (with a question). A file is chosen or dropped onto the block; the window
moves and zooms it in the circle (mouse, fingers, wheel, trackpad, keyboard), shows it at three sizes and sends a square of at most 512 px,
never enlarged, WebP or, where the browser cannot encode it (Safari), JPEG. HEIC is converted by the iPhone itself; a computer's browser
that cannot open it says to save it as JPEG.

- `@saved(image)`: the new address, `null` after «Убрать». The block shows it at once.
- **One's own picture elsewhere on the page** (header, menu): a project with `provideAccess` (`/access/client`) needs nothing, the block
  reads the session again. With Better Auth's `session.cookieCache` that read answers the cached user, so write the picture into the
  store:

  ```ts
  const saved = (image: string | null) => updateSessionUser(authClient, { image })
  ```

  Without `provideAccess`, read the session again in `@saved` yourself.

- Somebody else's picture: refresh the project's own query in `@saved` (other people's tabs: `changed` of the server and the live channel).
- **«Enter as»:** (a page that has already said so may draw a plain `<PersonAvatar>` in a visit) the block shows the picture and why it cannot be changed. It learns of the visit from the session of `provideAccess`
  (`session.impersonatedBy`; a `customSession` must return it). Without it the buttons stay, and the server's refusal is shown in the window.
- **A portal without a profile page** may show the block in a `UModal` opened from the menu of the user. The item of a `UDropdownMenu` is gone
  when that window closes, and the focus falls on `body`: give it back to the button of the menu in
  `:content="{ onCloseAutoFocus }"` of the window.
- The window's code (about 32 KB gzipped) is not part of the first screen. On a direct load of a page with the block Nuxt prefetches it at
  idle, as any lazy part of a page.

### `/avatars/names`

`initialsOf(name)` and `tintOf(name)`: the letters and the colour of `<PersonAvatar>`, for a place that draws its own (a PDF, a letter, a
chart). Pure, for the tab and the server. The name must be a string: a record without one is an empty string.

`avatarProps(name, image)`: the same person for a component that draws a `UAvatar` by itself and takes only its props, such as the menu of
mentions of the editor.

### What a project deletes

- its own initials and colour-by-name helpers, `UAvatar` wrappers that compute `text`, and checks of which copy to show;
- its own upload block for pictures of people: cropper libraries (`cropperjs`, `vue-advanced-cropper`), client-side resizing and
  compression (`browser-image-compression`, canvas code), HEIC conversion (`heic2any`);
- `<img>` or `UAvatar` with `:src="user.image"` where a person is shown: `<PersonAvatar :name :image />` instead.

## Routes

| Route                                     | Who                                 | What                                                                                             |
| ----------------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------ |
| `GET`, `HEAD /api/avatars/<hash>.webp`    | signed in; a guest for a public one | the large copy, short side 512                                                                   |
| `GET`, `HEAD /api/avatars/<hash>-96.webp` | the same                            | the small copy, short side 96                                                                    |
| `PUT /api/avatars/mine`                   | signed in                           | raw body with `content-type` `image/webp`, `image/jpeg` or `image/png`, up to 1 MB → `{ image }` |
| `DELETE /api/avatars/mine`                | signed in                           | → `{ image: null }`                                                                              |
| `PUT`, `DELETE /api/avatars/of/<owner>`   | `mayEdit`                           | the same for somebody else; `<owner>` is `encodeURIComponent(owner)`                             |

- A picture comes with `cache-control: private, max-age=31536000, immutable`, a public one with `public`. The address is made of the content,
  so there is no `ETag` and nothing to drop: a new picture is a new address.
- Refusals are in words and never cached: 401 (before 404: a guest does not learn which pictures there are), 404, 403 (no `mayEdit`, or an
  «enter as» visit), 413 (before the body is read whole), 415.
- Nothing of the received file is kept: both copies are decoded and written anew, the turn of the camera applied, no EXIF. A picture is never
  enlarged; one longer than four of its short sides is drawn smaller. Transparency stays: the background of the circle shows through.
- Refused with 415: not a JPEG, PNG, WebP or GIF, a file cut in the middle, an animated WebP (an animated GIF or PNG gives its first frame),
  more than 16 megapixels from a browser (50 through `put`). At most two pictures are worked on at once in a pod.

## For the project's own code

```ts
const avatars = … // the default export of server/avatars.ts

await db.transaction((tx) => avatars.put(tx, owner, bytes)) // { image } | undefined
await db.transaction((tx) => avatars.remove(tx, owner))
await avatars.forget(owner, tx) // the person is deleted
await avatars.move(from, to, tx) // two logins are one person
```

- `put(tx, owner, bytes, { chosen? })` takes a picture from another system. It never replaces one the person has chosen or removed, also when
  they do it at the same moment: then it answers `undefined`. `chosen: true` marks the picture as the person's own, so that no later import
  replaces it. A bad picture is thrown as a 415. A small one, 50 px say, is taken as it is and never enlarged.
- **The same bytes again cost one hash and one read.** When the owner's picture was made of these very bytes, `put` answers the same
  `{ image }`: nothing is decoded or written, `save` and `changed` are not called. It does not read your column. The picture is written anew
  once it is not the owner's any more (after `forget`); a removal or an upload by the person stays.
- **`put(tx, owner, null)`: the other system has no picture any more.** An imported one goes (`{ image: null }`, `save` gets `null`); one the
  person has chosen, or a removal, stays (`undefined`). For an owner without a picture it is one read and nothing is written.
- `remove` is the person's own removal: an import brings no picture back after it.
- `forget` deletes the row and the copies at once, unless somebody else has the same picture; it does not call `save`. A test of
  it needs a file nobody else in the suite uploads. A picture replaced
  earlier goes with its day.
- `move` gives the picture of `from` to `to`, unless `to` has its own later word: a chosen one (a removal too) beats an imported one, of two
  chosen the later wins, by the time each was said at. `save` clears the column of `from` and writes that of `to` when its picture changes.
- `changed` is called after writes the package commits itself: the routes, `forget` and `move` without `tx`. After `put`, `remove` or a call
  with your `tx`, tell the tabs yourself once it has committed.

**One lock for all writes.** Writes of pictures wait for one another until the transaction that made them ends, in every pod. So: one picture,
one short transaction, not a loop of thousands in one. Your transaction may write the owner's row before or after `put`, `remove`, `forget` or
`move`: an upload or another write the package makes in a transaction of its own never waits for your row while it holds the lock — after
300 ms it gives up, lets the lock go and goes again (some three seconds in all, then it fails).

**A replaced picture lives one more day** — open tabs still ask for it — and goes with the next write after that; there is no tick.

## A job that brings pictures from another system

```ts
const people = await db.select({ id: users.id, image: users.image }).from(users).where(inArray(users.id, batch))
const refused: string[] = []
for (const person of people) {
  try {
    const bytes = await theirs.photoOf(person.id) // outside the transaction; `null`: they have none
    const saved = await db.transaction((tx) => avatars.put(tx, String(person.id), bytes))
    // `put` calls no `changed`: tell the tabs of those whose picture is new
    if (saved && saved.image !== person.image) emitInvalidate(person.id)
  } catch (error) {
    refused.push(`${person.id}: ${error instanceof Error ? error.message : String(error)}`) // the rest go on
  }
}
```

One transaction per person: a failure undoes that person only, and uploads go on between them. Without `chosen`, what a person has uploaded or
removed stays theirs. A run that brings what it brought before decodes and writes nothing; a system that encodes a photo anew on every request
sends other bytes each time, and each of them is written.

- **`null` only when the other system says there is no picture.** A failure or a timeout of theirs is thrown, or a bad hour there takes
  everybody's pictures away.
- **Look at `content-type` before `put`.** A 200 with a page of HTML is refused as «not a picture»; a job that remembers which addresses it
  has been through would never ask again.
- **A job that stops after several failures in a row should not go in the order of ids:** the same broken ones would stop every run.

## What is public

`isPublic(owner)` is asked **at the write** of that owner's picture and kept with it: changing the function changes nothing for pictures
already written until their next write (a `put` of the same bytes is not one). A picture is public while some owner of it is: the same file
uploaded by two owners is one picture.
A public picture is served with `public`, so a browser or a shared cache that has it keeps it for a year: removing or replacing it cannot take
it back from there. A pod keeps a small copy, with its mark, for a minute.

## What a person may do

|                        | own picture             | somebody else's | see pictures |
| ---------------------- | ----------------------- | --------------- | ------------ |
| guest                  | —                       | —               | public ones  |
| signed in              | upload, replace, remove | —               | all          |
| with `mayEdit`         | upload, replace, remove | the same        | all          |
| in an «enter as» visit | nothing                 | nothing         | all          |

| the owner's picture   | `put`       | `put` with `chosen: true` | upload              | remove          |
| --------------------- | ----------- | ------------------------- | ------------------- | --------------- |
| none yet, or imported | replaces it | replaces it, now chosen   | replaces it, chosen | removes, chosen |
| chosen or removed     | `undefined` | `undefined`               | replaces it         | removes         |

## What it costs and what a sign-out leaves

The first view of a list asks for some fifty small pictures at once. Requests that arrive together share one read of the session and one query
of the copies; small copies stay in the memory of the pod, 8 MB at most, for a minute. For fifty distinct pictures on a cold pod: 2–3 queries
(without this: 100), then none.

The route of the pictures, and no other, keeps a verdict about a session for **5 seconds**, by the `cookie`, `authorization` and `x-api-key`
of the request: after a sign-out or a ban, the same cookie may still be given pictures by a pod that has just read it for that long. What the
browser has already received it keeps for a year in its private cache, signed out or not. After `forget`, a pod that had served the small copy
may give it to the signed-in for up to a minute more. A session reader that tells people apart by another header must not be used with cookies
that are the same for different people.

## Moving old pictures from a bucket, once

After the rollout that has `/avatars` and its migration, in a script or a task of the project:

```ts
const rows = await db.select({ id: users.id, image: users.image }).from(users).where(isNotNull(users.image))
for (const { id, image } of rows) {
  if (hashOf(image)) continue // already ours, `hashOf` is from '@mttzzz/nuxt-stack/avatars'
  try {
    const bytes = await storage.read(keyOf(image), 25 * 1024 * 1024) // `keyOf`: your own, from the old address to the key
    if (bytes) await db.transaction((tx) => avatars.put(tx, String(id), bytes, { chosen: true }))
  } catch (error) {
    console.error(id, error instanceof Error ? error.message : error) // a broken or too large file: the person keeps the old address
  }
}
```

**Not before the pods of the former build have gone** (a minute after the start will do): they do not know `/api/avatars`, and a person whose
picture has moved is seen as initials there. A rollback shows initials for the moved ones until the next rollout.

One transaction per person, so that uploads go on meanwhile. It can be run again: what is moved is skipped, and a picture the person has
chosen or removed since is not touched.

**The cut may change.** `put` keeps the whole picture and the circle shows it cut at 35 % from the top; former previews may have been cut
otherwise (`position: 'attention'` of sharp, say), and a face lands elsewhere. Then make the preview once more exactly as before, take the
window it was cut by, cut the original by that window and give `put` the square. Compare every photo with its former preview.

**What an old tab still asks for.** It holds the old addresses of the bucket: keep the objects for a day or so, then delete them. It may still
call the old upload of the project: answer it with a refusal in words («Обновите страницу») rather than keep two ways of writing the column.
