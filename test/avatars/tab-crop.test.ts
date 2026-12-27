/* The arithmetic of the crop: whatever the gesture and the proportions, the square stays in the picture. */
import { expect, test } from 'bun:test'

import {
  closestSide,
  type Crop,
  type Gesture,
  moved,
  outputSide,
  wholeCrop,
  widestSide,
} from '../../src/avatars/client.ts'
import { LARGE } from '../../src/avatars/types.ts'

/* Repeatable: a failing run names the same picture and gestures. */
function random(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 48_271) % 2_147_483_647
    return state / 2_147_483_647
  }
}

const PICTURES = [
  { width: 4000, height: 3000 },
  { width: 3000, height: 4000 },
  { width: 12_000, height: 600 },
  { width: 500, height: 500 },
  { width: 97, height: 4000 },
  { width: 60, height: 80 },
  { width: 1, height: 1 },
]

test.each(PICTURES)('the square never leaves a picture of $width by $height', (picture) => {
  const next = random(picture.width * 31 + picture.height)
  const point = () => ({ x: (next() - 0.5) * 3000, y: (next() - 0.5) * 3000 })
  let crop: Crop = wholeCrop(picture)
  for (let step = 0; step < 400; step += 1) {
    const gesture: Gesture = { from: point(), to: point(), zoom: 4 ** (next() - 0.5) * (next() < 0.1 ? 100 : 1) }
    if (next() < 0.1) gesture.zoom = 1 / 100
    crop = moved(crop, picture, 100 + next() * 500, gesture)
    const half = crop.side / 2
    expect(crop.side).toBeGreaterThanOrEqual(closestSide(picture))
    expect(crop.side).toBeLessThanOrEqual(widestSide(picture))
    expect(crop.x - half).toBeGreaterThanOrEqual(-1e-6)
    expect(crop.y - half).toBeGreaterThanOrEqual(-1e-6)
    expect(crop.x + half).toBeLessThanOrEqual(picture.width + 1e-6)
    expect(crop.y + half).toBeLessThanOrEqual(picture.height + 1e-6)
    expect(outputSide(crop)).toBeLessThanOrEqual(Math.min(LARGE, widestSide(picture)))
  }
})

test('the point under the fingers stays under them', () => {
  const picture = { width: 4000, height: 3000 }
  const start = { x: 2000, y: 1500, side: 1500 }
  const at = (crop: Crop, { x, y }: { x: number; y: number }) => ({
    x: crop.x + (x * crop.side) / 300,
    y: crop.y + (y * crop.side) / 300,
  })
  const from = { x: 80, y: -40 }
  const to = { x: 60, y: 10 }
  const after = moved(start, picture, 300, { from, to, zoom: 2 })
  expect(after.side).toBeCloseTo(750)
  expect(at(after, to).x).toBeCloseTo(at(start, from).x)
  expect(at(after, to).y).toBeCloseTo(at(start, from).y)
})
