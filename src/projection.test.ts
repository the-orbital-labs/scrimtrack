import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getPathProgress } from './pathProgress'
import { getUserSettings } from './settings'
import {
  calculatePathHourEstimate,
  formatHoursPerDay,
  formatPathHours,
  getAveragePace,
  getFinishEstimateText,
  getPathProjection,
  hasConfiguredPath,
} from './projection'
import { getStorageValue } from './storage'
import type {
  DailyActivity,
  PathProgress,
} from './storage'

vi.mock('./pathProgress', () => ({
  getPathProgress: vi.fn(),
}))

vi.mock('./settings', () => ({
  getUserSettings: vi.fn(),
}))

vi.mock('./storage', () => ({
  getStorageValue: vi.fn(),
  setStorageValue: vi.fn(),
  updateStorageValue: vi.fn(),
}))

const mockedGetPathProgress = vi.mocked(getPathProgress)
const mockedGetStorageValue = vi.mocked(getStorageValue)

const basePathProgress: PathProgress = {
  courseUrl: null,
  detectedCourses: {},
  lastProgressSyncAt: null,
  pathName: 'Frontend Developer Path',
  progressSource: 'manual',
  totalEstimatedHours: 100,
  progressPercentage: 25,
  selectedCourseId: null,
  averageWindowDays: 7,
}

const unconfiguredPath: PathProgress = {
  ...basePathProgress,
  pathName: '',
  progressPercentage: 0,
  totalEstimatedHours: 1,
}

const createActivity = (date: string, activeSeconds: number): DailyActivity => ({
  date,
  activeSeconds,
  goalSeconds: 1_800,
  goalCompleted: activeSeconds >= 1_800,
  sessions: [],
})

beforeEach(() => {
  vi.mocked(getUserSettings).mockResolvedValue({
    dailyGoalSeconds: 1800, floatingWidgetVisible: true, idleTimeoutSeconds: 120,
    trackingEnabled: true, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  })
  mockedGetPathProgress.mockResolvedValue({ ...basePathProgress })
  mockedGetStorageValue.mockResolvedValue({})
})

describe('projection formatting', () => {
  it.each([
    [-1, '0h/day'],
    [0, '0h/day'],
    [300, '<0.1h/day'],
    [1_800, '0.5h/day'],
    [3_600, '1h/day'],
    [36_000, '10h/day'],
  ])('formats %s seconds per day as %s', (seconds, formatted) => {
    expect(formatHoursPerDay(seconds)).toBe(formatted)
  })

  it.each([
    [-1, '0h'],
    [0, '0h'],
    [0.05, '<0.1h'],
    [1.25, '1.3h'],
    [10.4, '10h'],
  ])('formats %s path hours as %s', (hours, formatted) => {
    expect(formatPathHours(hours)).toBe(formatted)
  })

  it('returns the requested projection message variant', () => {
    const projection = {
      averageDailySeconds: 3_600,
      completedHours: 5,
      daysRemaining: 5,
      finishDate: '2026-08-31',
      finishDateLabel: 'August 31, 2026',
      pace: {
        averageDailySeconds: 3_600,
        dayCount: 7,
        endDate: '2026-08-26',
        totalActiveSeconds: 25_200,
        windowDays: 7 as const,
        windowStartDate: '2026-08-20',
      },
      projectionFullMessage: 'Full projection',
      projectionMessage: 'Legacy projection',
      projectionShortMessage: 'Short projection',
      remainingHours: 5,
    }

    expect(getFinishEstimateText(projection)).toBe('Short projection')
    expect(getFinishEstimateText(projection, 'full')).toBe('Full projection')
  })
})

describe('calculatePathHourEstimate', () => {
  it('splits total hours using the completion percentage', () => {
    expect(calculatePathHourEstimate(100, 25)).toEqual({
      completedHours: 25,
      remainingHours: 75,
    })
  })

  it('clamps progress to the supported range', () => {
    expect(calculatePathHourEstimate(40, 150)).toEqual({
      completedHours: 40,
      remainingHours: 0,
    })
    expect(calculatePathHourEstimate(40, -20)).toEqual({
      completedHours: 0,
      remainingHours: 40,
    })
  })

  it('does not return negative hours', () => {
    expect(calculatePathHourEstimate(-10, 50)).toEqual({
      completedHours: 0,
      remainingHours: 0,
    })
  })
})

describe('hasConfiguredPath', () => {
  it('rejects missing and untouched default paths', () => {
    expect(hasConfiguredPath(null)).toBe(false)
    expect(hasConfiguredPath(unconfiguredPath)).toBe(false)
    expect(hasConfiguredPath({ ...unconfiguredPath, pathName: '  ' })).toBe(false)
    expect(hasConfiguredPath({ ...unconfiguredPath, averageWindowDays: 30 })).toBe(false)
  })

  it.each<Partial<PathProgress>>([
    { pathName: 'My path' },
    { selectedCourseId: 'c0j' },
    { totalEstimatedHours: 40 },
    { progressPercentage: 10 },
  ])('accepts a path configured with %o', (overrides) => {
    expect(hasConfiguredPath({ ...unconfiguredPath, ...overrides })).toBe(true)
  })
})

describe('getAveragePace', () => {
  it('averages activity across the complete configured window', async () => {
    mockedGetStorageValue.mockResolvedValue({
      '2026-08-20': createActivity('2026-08-20', 600),
      '2026-08-26': createActivity('2026-08-26', 300),
      '2026-08-27': createActivity('2026-08-27', 9_999),
    })

    await expect(getAveragePace(new Date(2026, 7, 26, 12))).resolves.toEqual({
      averageDailySeconds: 128,
      dayCount: 7,
      endDate: '2026-08-26',
      totalActiveSeconds: 900,
      windowDays: 7,
      windowStartDate: '2026-08-20',
    })
  })

  it.each([7, 14, 30] as const)(
    'starts a %s-day window at the first study day and counts later missed days',
    async (averageWindowDays) => {
      mockedGetPathProgress.mockResolvedValue({ ...basePathProgress, averageWindowDays })
      mockedGetStorageValue.mockResolvedValue({
        '2026-08-22': createActivity('2026-08-22', 0),
        '2026-08-23': createActivity('2026-08-23', 3_600),
        '2026-08-25': createActivity('2026-08-25', 0),
      })

      await expect(getAveragePace(new Date(2026, 7, 26, 12))).resolves.toEqual({
        averageDailySeconds: 900,
        dayCount: 4,
        endDate: '2026-08-26',
        totalActiveSeconds: 3_600,
        windowDays: averageWindowDays,
        windowStartDate: '2026-08-23',
      })
    },
  )

  it.each([
    [7, 1_000, '2026-08-20'],
    [14, 2_000, '2026-08-13'],
    [30, 3_000, '2026-07-28'],
  ] as const)(
    'keeps the full %s-day window when study began before it',
    async (averageWindowDays, totalActiveSeconds, windowStartDate) => {
      mockedGetPathProgress.mockResolvedValue({ ...basePathProgress, averageWindowDays })
      mockedGetStorageValue.mockResolvedValue({
        '2026-07-01': createActivity('2026-07-01', 9_999),
        '2026-08-01': createActivity('2026-08-01', 1_000),
        '2026-08-15': createActivity('2026-08-15', 1_000),
        '2026-08-24': createActivity('2026-08-24', 1_000),
      })

      await expect(getAveragePace(new Date(2026, 7, 26, 12))).resolves.toMatchObject({
        averageDailySeconds: Math.floor(totalActiveSeconds / averageWindowDays),
        dayCount: averageWindowDays,
        totalActiveSeconds,
        windowStartDate,
      })
    },
  )

  it('reports a full window of missed days when all study predates it', async () => {
    mockedGetStorageValue.mockResolvedValue({
      '2026-08-01': createActivity('2026-08-01', 3_600),
    })

    await expect(getAveragePace(new Date(2026, 7, 26, 12))).resolves.toMatchObject({
      averageDailySeconds: 0,
      dayCount: 7,
      totalActiveSeconds: 0,
      windowStartDate: '2026-08-20',
    })
  })

  it.each([
    ['America/Los_Angeles', '2026-08-25', 1, 1_800],
    ['Asia/Kathmandu', '2026-08-26', 2, 2_700],
  ])('ends the window on the current date in %s', async (
    timezone, endDate, dayCount, averageDailySeconds,
  ) => {
    vi.mocked(getUserSettings).mockResolvedValue({
      dailyGoalSeconds: 1800, floatingWidgetVisible: true, idleTimeoutSeconds: 120,
      trackingEnabled: true, timezone,
    })
    mockedGetStorageValue.mockResolvedValue({
      '2026-08-25': createActivity('2026-08-25', 1_800),
      '2026-08-26': createActivity('2026-08-26', 3_600),
    })

    await expect(getAveragePace(new Date('2026-08-26T01:00:00Z'))).resolves.toMatchObject({
      averageDailySeconds,
      dayCount,
      endDate,
      windowStartDate: '2026-08-25',
    })
  })

  it.each([
    ['no records', {}],
    ['only zero-second and future records', {
      '2026-08-25': createActivity('2026-08-25', 0),
      '2026-08-27': createActivity('2026-08-27', 3_600),
    }],
  ])('returns an empty fixed-window pace with %s', async (_label, activities) => {
    mockedGetStorageValue.mockResolvedValue(activities)

    await expect(getAveragePace(new Date(2026, 7, 26, 12))).resolves.toMatchObject({
      averageDailySeconds: 0,
      dayCount: 0,
      totalActiveSeconds: 0,
      windowStartDate: null,
    })
  })

  it('uses the first activity date for an all-time window', async () => {
    mockedGetPathProgress.mockResolvedValue({
      ...basePathProgress,
      averageWindowDays: 'all',
    })
    mockedGetStorageValue.mockResolvedValue({
      '2026-08-23': createActivity('2026-08-23', 400),
      '2026-08-26': createActivity('2026-08-26', 400),
    })

    await expect(getAveragePace(new Date(2026, 7, 26, 12))).resolves.toEqual({
      averageDailySeconds: 200,
      dayCount: 4,
      endDate: '2026-08-26',
      totalActiveSeconds: 800,
      windowDays: 'all',
      windowStartDate: '2026-08-23',
    })
  })

  it('returns an empty all-time pace without recorded activity', async () => {
    mockedGetPathProgress.mockResolvedValue({
      ...basePathProgress,
      averageWindowDays: 'all',
    })

    await expect(getAveragePace(new Date(2026, 7, 26, 12))).resolves.toMatchObject({
      averageDailySeconds: 0,
      dayCount: 0,
      totalActiveSeconds: 0,
      windowStartDate: null,
    })
  })
})

describe('getPathProjection', () => {
  it('reports a completed path without requiring a learning pace', async () => {
    mockedGetPathProgress.mockResolvedValue({
      ...basePathProgress,
      progressPercentage: 100,
    })

    await expect(getPathProjection(new Date(2026, 7, 26, 12))).resolves.toMatchObject({
      daysRemaining: 0,
      finishDate: '2026-08-26',
      projectionShortMessage: 'Path complete',
      remainingHours: 0,
    })
  })

  it('withholds an estimate until activity establishes a pace', async () => {
    await expect(getPathProjection(new Date(2026, 7, 26, 12))).resolves.toMatchObject({
      averageDailySeconds: 0,
      daysRemaining: null,
      finishDate: null,
      projectionShortMessage: 'Study today to estimate',
    })
  })

  it('calculates a finish date from remaining hours and average pace', async () => {
    mockedGetPathProgress.mockResolvedValue({
      ...basePathProgress,
      totalEstimatedHours: 10,
      progressPercentage: 75,
    })
    mockedGetStorageValue.mockResolvedValue({
      '2026-08-20': createActivity('2026-08-20', 25_200),
    })

    await expect(getPathProjection(new Date(2026, 7, 26, 12))).resolves.toMatchObject({
      averageDailySeconds: 3_600,
      completedHours: 7.5,
      daysRemaining: 3,
      finishDate: '2026-08-29',
      projectionShortMessage: 'Finish in 3 days',
      remainingHours: 2.5,
    })
  })

  it('withholds an estimate for an unconfigured path but still reports pace', async () => {
    mockedGetPathProgress.mockResolvedValue({ ...unconfiguredPath })
    mockedGetStorageValue.mockResolvedValue({
      '2026-08-26': createActivity('2026-08-26', 1_800),
    })

    await expect(getPathProjection(new Date(2026, 7, 26, 12))).resolves.toMatchObject({
      averageDailySeconds: 1_800,
      daysRemaining: null,
      finishDate: null,
      finishDateLabel: null,
      pace: { dayCount: 1 },
      projectionShortMessage: 'Set up your path to estimate',
    })
  })

  it('still projects a legacy manual path without a name or course', async () => {
    mockedGetPathProgress.mockResolvedValue({
      ...unconfiguredPath,
      totalEstimatedHours: 10,
    })
    mockedGetStorageValue.mockResolvedValue({
      '2026-08-26': createActivity('2026-08-26', 3_600),
    })

    await expect(getPathProjection(new Date(2026, 7, 26, 12))).resolves.toMatchObject({
      averageDailySeconds: 3_600,
      daysRemaining: 10,
      finishDate: '2026-09-05',
    })
  })
})
