import type { StreakStatus } from './storage'

export type StreakDisplayState = {
  currentLabel: string
  longestLabel: string
  message: string
  tone: 'complete' | 'pending' | 'empty'
}

export const getStreakDisplayState = (
  streakStatus: StreakStatus | null,
  todayActiveSeconds: number,
): StreakDisplayState => {
  const currentStreak = streakStatus?.currentStreak ?? 0
  const longestStreak = streakStatus?.longestStreak ?? 0
  const currentLabel = `${currentStreak}-day streak`
  const longestLabel = `${longestStreak}-day best`

  if (todayActiveSeconds > 0) {
    return {
      currentLabel,
      longestLabel,
      message: 'Streak secured. Any study time counts toward your streak.',
      tone: 'complete',
    }
  }

  return {
    currentLabel,
    longestLabel,
    message:
      currentStreak > 0
        ? 'Practice today to keep your streak'
        : 'Practice today to start a streak',
    tone: currentStreak > 0 ? 'pending' : 'empty',
  }
}
