import { describe, expect, it } from 'vitest'
import { getStreakDisplayState } from './streakDisplay'
import type { StreakStatus } from './storage'

const status = (currentStreak: number, longestStreak = currentStreak): StreakStatus => ({
  currentStreak,
  longestStreak,
  lastCalculatedAt: null,
})

describe('getStreakDisplayState', () => {
  it('says any learning time today keeps the streak, goal or not', () => {
    const state = getStreakDisplayState(status(3), 60)

    expect(state.tone).toBe('complete')
    expect(state.message).toBe('Streak secured. Any study time counts toward your streak.')
  })

  it('uses the same independent-of-goal message for a streak that starts today', () => {
    const state = getStreakDisplayState(status(1), 1)

    expect(state.tone).toBe('complete')
    expect(state.message).toBe('Streak secured. Any study time counts toward your streak.')
  })

  it('prompts practice when a streak is pending today', () => {
    const state = getStreakDisplayState(status(3), 0)

    expect(state.tone).toBe('pending')
    expect(state.message).toBe('Practice today to keep your streak')
  })

  it('prompts practice to start when there is no streak', () => {
    const state = getStreakDisplayState(null, 0)

    expect(state.tone).toBe('empty')
    expect(state.message).toBe('Practice today to start a streak')
  })

  it('keeps hyphenated streak labels singular', () => {
    expect(getStreakDisplayState(status(1), 0).currentLabel).toBe('1-day streak')
    expect(getStreakDisplayState(status(3), 0).currentLabel).toBe('3-day streak')
    expect(getStreakDisplayState(status(3, 5), 0).longestLabel).toBe('5-day best')
  })

  it('shows zero-day labels when there is no status', () => {
    const state = getStreakDisplayState(null, 0)

    expect(state.currentLabel).toBe('0-day streak')
    expect(state.longestLabel).toBe('0-day best')
  })
})
