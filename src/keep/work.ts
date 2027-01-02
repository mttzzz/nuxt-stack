/* What a form tells of what a reload has left. It is there from the start, and says nothing until the code that keeps has come. */

import { shallowReactive } from 'vue'

import type { KeptWork } from './types.ts'

type Actions = 'bringBack' | 'insist' | 'undo' | 'understood' | 'isKept'
export type Told = { -readonly [Name in Exclude<keyof KeptWork, Actions>]: KeptWork[Name] }
export type Work = Told & { -readonly [Name in Actions]: KeptWork[Name] }

const nothing = (): void => {}

export const createWork = (): Work =>
  shallowReactive({
    isOffered: false,
    excerpt: '',
    isReturned: false,
    isSent: false,
    hasGaps: false,
    missing: [],
    files: [],
    isOutdated: false,
    bringBack: nothing,
    insist: nothing,
    undo: nothing,
    understood: nothing,
    isKept: () => false,
  })
