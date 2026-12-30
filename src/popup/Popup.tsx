import { DataImport } from '../DataImport'
import type { StorageSchema } from '../storage'
import { useCallback, useEffect, useState } from 'react'
import '../App.css'
import { getActivityForDate, getCurrentStreakStatus, recalculateStreakStatus } from '../activity'
import { downloadLocalDataExport } from '../dataExport'
import { formatActiveTime, getGoalProgress, secondsToMinutes } from '../goalProgress'
import { getPopupHeatmapGrid } from '../heatmap'
import type { HeatmapGrid } from '../heatmap'
import { getHeatmapTooltipLines, getHeatmapTooltipText } from '../heatmapTooltip'
import {
  getIdleTimeoutPresetLabel,
  idleTimeoutPresets,
  isIdleTimeoutPreset,
} from '../idleTimeout'
import {
  getPathProgress,
  getSelectableScrimbaCourses,
  getSelectedScrimbaCourse,
  isValidAverageWindowDays,
  isValidProgressPercentage,
  isValidTotalEstimatedHours,
  parseAverageWindowDays,
  saveAverageWindowDays,
  saveProgressPercentage,
  saveTotalEstimatedHours,
  selectScrimbaCourse,
} from '../pathProgress'
import {
  formatHoursPerDay,
  formatPathHours,
  getEstimateInputValue,
  getFinishEstimateText,
  getPathProjection,
  hasConfiguredPath,
} from '../projection'
import type { PathProjection } from '../projection'
import { builtInScrimbaCourses } from '../scrimbaCourse'
import {
  getUserSettings,
  saveDailyGoal,
  saveIdleTimeout,
  saveTimezone,
  saveTrackingEnabled,
} from '../settings'
import { getStorageValue, resetLocalData } from '../storage'
import type {
  AverageWindowDays,
  CurrentScrimbaPage,
  DailyActivity,
  PathProgress,
  StreakStatus,
  UserSettings,
} from '../storage'
import { getStreakDisplayState } from '../streakDisplay'
import { getCurrentWeekTimeStats } from '../timeStats'
import type { WeeklyTimeStats } from '../timeStats'
import { useLiveActivitySeconds } from '../useLiveActivitySeconds'

const dailyGoalPresetMinutes = [15, 30, 45, 60] as const
const dashboardPath = 'dashboard.html'

const openDashboard = () => {
  if (typeof chrome !== 'undefined' && chrome.runtime?.openOptionsPage) {
    chrome.runtime.openOptionsPage()
    return
  }

  const dashboardUrl =
    typeof chrome !== 'undefined' && chrome.runtime?.getURL
      ? chrome.runtime.getURL(dashboardPath)
      : `/${dashboardPath}`

  if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
    chrome.tabs.create({ url: dashboardUrl })
    return
  }

  window.open(dashboardUrl, '_blank', 'noopener,noreferrer')
}

const isValidDailyGoalMinutes = (value: number): boolean =>
  Number.isInteger(value) && value > 0 && value <= 24 * 60

function Popup() {
  const [settings, setSettings] = useState<UserSettings | null>(null)
  const [todayActivity, setTodayActivity] = useState<DailyActivity | null>(null)
  const [currentScrimbaPage, setCurrentScrimbaPage] =
    useState<CurrentScrimbaPage>(null)
  const [streakStatus, setStreakStatus] = useState<StreakStatus | null>(null)
  const [heatmapGrid, setHeatmapGrid] = useState<HeatmapGrid | null>(null)
  const [weeklyTimeStats, setWeeklyTimeStats] = useState<WeeklyTimeStats | null>(null)
  const [pathProgress, setPathProgress] = useState<PathProgress | null>(null)
  const [finishDateText, setFinishDateText] = useState('Study on Scrimba to estimate')
  const [averagePaceSeconds, setAveragePaceSeconds] = useState(0)
  const [completedHours, setCompletedHours] = useState(0)
  const [remainingHours, setRemainingHours] = useState(0)
  const [dailyGoalMinutes, setDailyGoalMinutes] = useState('30')
  const [idleTimeoutSeconds, setIdleTimeoutSeconds] = useState(2 * 60)
  const [timezone, setTimezone] = useState(
    Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
  )
  const [totalEstimatedHours, setTotalEstimatedHours] = useState('')
  const [progressPercentage, setProgressPercentage] = useState('0')
  const [dailyGoalError, setDailyGoalError] = useState<string | null>(null)
  const [dailyGoalStatusText, setDailyGoalStatusText] = useState<string | null>(null)
  const [idleTimeoutStatusText, setIdleTimeoutStatusText] = useState<string | null>(null)
  const [trackingStatusMessage, setTrackingStatusMessage] = useState<string | null>(null)
  const [pathError, setPathError] = useState<string | null>(null)
  const [pathSaveStatusText, setPathSaveStatusText] = useState<string | null>(null)
  const [exportStatusText, setExportStatusText] = useState<string | null>(null)
  const [resetStatusText, setResetStatusText] = useState<string | null>(null)
  const [storageError, setStorageError] = useState<string | null>(null)

  const syncProjection = useCallback((projection: PathProjection) => {
    setFinishDateText(getFinishEstimateText(projection))
    setAveragePaceSeconds(projection.pace.averageDailySeconds)
    setCompletedHours(projection.completedHours)
    setRemainingHours(projection.remainingHours)
  }, [])

  const refreshProjection = () => {
    void getPathProjection().then((projection) => {
      syncProjection(projection)
    }).catch(() => {
      setStorageError('Could not load local data. Displayed values may be out of date. Reload and try again.')
    })
  }

  const refreshTodayActivity = useCallback(() => {
    void Promise.all([
      getActivityForDate(new Date()),
      getCurrentStreakStatus(),
      getPopupHeatmapGrid(),
      getCurrentWeekTimeStats(),
      getPathProjection(),
      getStorageValue('currentScrimbaPage'),
    ]).then(([activity, streak, heatmap, weekStats, projection, currentPage]) => {
      setTodayActivity(activity)
      setStreakStatus(streak)
      setHeatmapGrid(heatmap)
      setWeeklyTimeStats(weekStats)
      setCurrentScrimbaPage(currentPage)
      syncProjection(projection)
    }).catch(() => {
      setStorageError('Could not load local data. Displayed values may be out of date. Reload and try again.')
    })
  }, [syncProjection])

  useEffect(() => {
    let isMounted = true
    let isStorageListenerAttached = false
    const refreshIntervalId = window.setInterval(refreshTodayActivity, 5_000)
    const handleStorageChange = (
      changes: Record<string, { newValue?: unknown; oldValue?: unknown }>,
      areaName: string,
    ) => {
      if (areaName !== 'local') {
        return
      }

      if (changes.dailyActivities || changes.trackingState) refreshTodayActivity()

      const currentPageChange = changes.currentScrimbaPage

      if (currentPageChange && 'newValue' in currentPageChange) {
        setCurrentScrimbaPage(
          (currentPageChange.newValue as CurrentScrimbaPage | undefined) ?? null,
        )
      }

      const pathProgressChange = changes.pathProgress

      if (pathProgressChange && 'newValue' in pathProgressChange) {
        void getPathProgress().then((nextPathProgress) => {
          setPathProgress(nextPathProgress)
          setTotalEstimatedHours(getEstimateInputValue(nextPathProgress))
          setProgressPercentage(String(nextPathProgress.progressPercentage))
          void getPathProjection().then(syncProjection).catch(() => {
            setStorageError('Could not load local data. Displayed values may be out of date. Reload and try again.')
          })
        }).catch(() => {
          setStorageError('Could not load local data. Displayed values may be out of date. Reload and try again.')
        })
      }

      const nextSettings = changes.userSettings?.newValue

      if (nextSettings && typeof nextSettings === 'object') {
        const nextUserSettings = nextSettings as Partial<UserSettings>

        if (typeof nextUserSettings.timezone === 'string') refreshTodayActivity()

        setSettings((currentSettings) =>
          currentSettings
            ? { ...currentSettings, ...nextUserSettings }
            : currentSettings,
        )

        if (typeof nextUserSettings.idleTimeoutSeconds === 'number') {
          setIdleTimeoutSeconds(nextUserSettings.idleTimeoutSeconds)
        }
      }
    }

    try {
      if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
        chrome.storage.onChanged.addListener(handleStorageChange)
        isStorageListenerAttached = true
      }
    } catch {
      isStorageListenerAttached = false
    }

    void Promise.all([
      getUserSettings(),
      getActivityForDate(new Date()),
      recalculateStreakStatus(),
      getPopupHeatmapGrid(),
      getCurrentWeekTimeStats(),
      getPathProgress(),
      getPathProjection(),
      getStorageValue('currentScrimbaPage'),
    ]).then(
      ([
        loadedSettings,
        loadedTodayActivity,
        loadedStreakStatus,
        loadedHeatmapGrid,
        loadedWeeklyTimeStats,
        loadedPathProgress,
        projection,
        loadedCurrentScrimbaPage,
      ]) => {
        if (!isMounted) {
          return
        }

        setSettings(loadedSettings)
        setTodayActivity(loadedTodayActivity)
        setStreakStatus(loadedStreakStatus)
        setHeatmapGrid(loadedHeatmapGrid)
        setWeeklyTimeStats(loadedWeeklyTimeStats)
        setPathProgress(loadedPathProgress)
        setCurrentScrimbaPage(loadedCurrentScrimbaPage)
        syncProjection(projection)
        setDailyGoalMinutes(
          String(secondsToMinutes(loadedSettings.dailyGoalSeconds)),
        )
        setIdleTimeoutSeconds(loadedSettings.idleTimeoutSeconds)
        setTimezone(loadedSettings.timezone)
        setTotalEstimatedHours(getEstimateInputValue(loadedPathProgress))
        setProgressPercentage(String(loadedPathProgress.progressPercentage))
      },
    ).catch(() => {
      setStorageError('Could not load local data. Displayed values may be out of date. Reload and try again.')
    })

    return () => {
      isMounted = false
      window.clearInterval(refreshIntervalId)
      if (isStorageListenerAttached) {
        try {
          chrome.storage.onChanged.removeListener(handleStorageChange)
        } catch {
          // The extension context may already be invalidated during cleanup.
        }
      }
    }
  }, [refreshTodayActivity, syncProjection])

  const syncPathProgress = (nextPathProgress: PathProgress) => {
    setPathProgress(nextPathProgress)
    setTotalEstimatedHours(getEstimateInputValue(nextPathProgress))
    setProgressPercentage(String(nextPathProgress.progressPercentage))
    setPathError(null)
    refreshProjection()
  }

  const saveGoalMinutes = (minutes: number) => {
    if (!isValidDailyGoalMinutes(minutes)) {
      setDailyGoalError('Enter 1-1440 minutes.')
      setDailyGoalStatusText(null)
      setDailyGoalMinutes(
        settings ? String(secondsToMinutes(settings.dailyGoalSeconds)) : '30',
      )
      return
    }

    setDailyGoalError(null)
    setDailyGoalStatusText('Saving daily goal...')
    setDailyGoalMinutes(String(minutes))
    void saveDailyGoal(minutes * 60).then((nextSettings) => {
      setSettings(nextSettings)
      setDailyGoalMinutes(String(secondsToMinutes(nextSettings.dailyGoalSeconds)))
      setDailyGoalStatusText(
        `Saved ${formatActiveTime(nextSettings.dailyGoalSeconds)} daily goal.`,
      )
      refreshTodayActivity()
    }).catch(() => {
      setDailyGoalError('Could not save the daily goal. Reload and try again.')
      setDailyGoalStatusText(null)
    })
  }

  const saveCustomGoal = () => {
    saveGoalMinutes(Number(dailyGoalMinutes))
  }

  const saveIdleTimeoutSeconds = (seconds: number) => {
    if (!isIdleTimeoutPreset(seconds)) {
      setIdleTimeoutStatusText('Choose one of the available timeout options.')
      setIdleTimeoutSeconds(settings?.idleTimeoutSeconds ?? 2 * 60)
      return
    }

    setIdleTimeoutStatusText('Saving idle timeout...')
    setIdleTimeoutSeconds(seconds)
    void saveIdleTimeout(seconds).then((nextSettings) => {
      setSettings(nextSettings)
      setIdleTimeoutSeconds(nextSettings.idleTimeoutSeconds)
      setIdleTimeoutStatusText(
        `Saved ${getIdleTimeoutPresetLabel(seconds) ?? formatActiveTime(seconds)} idle timeout.`,
      )
    }).catch(() => {
      setIdleTimeoutStatusText('Could not save the idle timeout. Reload and try again.')
    })
  }

  const saveTimezoneValue = () => {
    void saveTimezone(timezone).then((nextSettings) => {
      setSettings(nextSettings)
      setTimezone(nextSettings.timezone)
    }).catch(() => {
      setStorageError('Could not save settings. Reload and try again.')
    })
  }

  const selectCourse = (courseId: string) => {
    if (!courseId) {
      return
    }

    setPathSaveStatusText('Selecting Scrimba course...')
    void selectScrimbaCourse(courseId).then((nextPathProgress) => {
      syncPathProgress(nextPathProgress)
      setPathSaveStatusText(
        nextPathProgress.progressSource === 'scrimba'
          ? 'Selected course and synced its Scrimba progress.'
          : 'Selected course. Open it on Scrimba to sync visible progress.',
      )
    }).catch(() => {
      setPathSaveStatusText(null)
      setPathError('Could not save path settings. Reload and try again.')
    })
  }

  const saveTotalEstimatedHoursValue = () => {
    const hours = Number(totalEstimatedHours)

    if (!isValidTotalEstimatedHours(hours)) {
      setPathError('Total estimate must be greater than 0 hours.')
      setPathSaveStatusText(null)
      setTotalEstimatedHours(getEstimateInputValue(pathProgress))
      return
    }

    setPathSaveStatusText('Saving total estimate...')
    void saveTotalEstimatedHours(hours).then((nextPathProgress) => {
      syncPathProgress(nextPathProgress)
      setPathSaveStatusText('Saved total estimate.')
    }).catch(() => {
      setPathSaveStatusText(null)
      setPathError('Could not save path settings. Reload and try again.')
    })
  }

  const saveProgressPercentageValue = () => {
    const percentage = Number(progressPercentage)

    if (!isValidProgressPercentage(percentage)) {
      setPathError('Progress must be between 0 and 100%.')
      setPathSaveStatusText(null)
      setProgressPercentage(String(pathProgress?.progressPercentage ?? 0))
      return
    }

    setPathSaveStatusText('Saving progress...')
    void saveProgressPercentage(percentage).then((nextPathProgress) => {
      syncPathProgress(nextPathProgress)
      setPathSaveStatusText('Saved progress.')
    }).catch(() => {
      setPathSaveStatusText(null)
      setPathError('Could not save path settings. Reload and try again.')
    })
  }

  const saveAverageWindowValue = (averageWindowDays: AverageWindowDays) => {
    if (!isValidAverageWindowDays(averageWindowDays)) {
      setPathError('Choose a valid average window.')
      setPathSaveStatusText(null)
      return
    }

    setPathSaveStatusText('Saving average window...')
    void saveAverageWindowDays(averageWindowDays).then((nextPathProgress) => {
      syncPathProgress(nextPathProgress)
      setPathSaveStatusText('Saved average window.')
    }).catch(() => {
      setPathSaveStatusText(null)
      setPathError('Could not save path settings. Reload and try again.')
    })
  }

  const toggleTracking = () => {
    if (!settings) {
      return
    }

    const nextTrackingEnabled = !settings.trackingEnabled

    setTrackingStatusMessage(
      nextTrackingEnabled ? 'Resuming tracking...' : 'Pausing tracking...',
    )
    void saveTrackingEnabled(nextTrackingEnabled).then((nextSettings) => {
      setSettings(nextSettings)
      setTrackingStatusMessage(
        nextSettings.trackingEnabled
          ? 'Tracking is on. Lesson playback and coding will be counted.'
          : 'Tracking is paused. No Scrimba activity will be counted.',
      )
      refreshTodayActivity()
    }).catch(() => {
      setTrackingStatusMessage('Could not update tracking. Reload to check its current state and try again.')
    })
  }

  const applyStorageSnapshot = (nextStorage: StorageSchema) => {
    setSettings(nextStorage.userSettings)
    setStreakStatus(nextStorage.streakStatus)
    setPathProgress(nextStorage.pathProgress)
    setTotalEstimatedHours(getEstimateInputValue(nextStorage.pathProgress))
    setProgressPercentage(String(nextStorage.pathProgress.progressPercentage))
    setDailyGoalMinutes(String(secondsToMinutes(nextStorage.userSettings.dailyGoalSeconds)))
    setIdleTimeoutSeconds(nextStorage.userSettings.idleTimeoutSeconds)
    setDailyGoalError(null)
    setDailyGoalStatusText(null)
    setIdleTimeoutStatusText(null)
    setTrackingStatusMessage(null)
    setPathError(null)
    setPathSaveStatusText(null)
    refreshTodayActivity()
    refreshProjection()
  }

  const resetData = (resetSettings: boolean) => {
    const message = resetSettings
      ? 'Delete all local activity, sessions, streaks, path settings, and app settings? This cannot be undone.'
      : 'Delete all local activity, sessions, and streaks while keeping your settings? This cannot be undone.'

    if (!window.confirm(message)) {
      return
    }

    setResetStatusText('Resetting local data...')
    void resetLocalData({ resetSettings }).then((nextStorage) => {
      applyStorageSnapshot(nextStorage)
      setResetStatusText(
        resetSettings
          ? 'All local data and settings were reset.'
          : 'Activity data, sessions, and streaks were reset. Settings were kept.',
      )
    }).catch(() => {
      setResetStatusText('Reset could not be completed. Some data may have changed. Reload to check and try again.')
    })
  }

  const exportData = () => {
    setExportStatusText('Preparing JSON export...')
    void downloadLocalDataExport().then((fileName) => {
      setExportStatusText(`Downloaded ${fileName}.`)
    }).catch(() => {
      setExportStatusText('Export failed. Try again.')
    })
  }

  const isLiveActivityRunning =
    settings?.trackingEnabled !== false &&
    currentScrimbaPage?.isActive === true &&
    !currentScrimbaPage.isIdle
  const liveTodayActiveSeconds = useLiveActivitySeconds(
    todayActivity,
    isLiveActivityRunning,
    settings?.timezone,
  )
  const displayedTodayActivity = todayActivity
    ? {
        ...todayActivity,
        activeSeconds: liveTodayActiveSeconds,
        goalCompleted:
          todayActivity.goalCompleted ||
          (todayActivity.goalSeconds > 0 &&
            liveTodayActiveSeconds >= todayActivity.goalSeconds),
      }
    : null
  const liveActivityOffset = Math.max(
    0,
    liveTodayActiveSeconds - (todayActivity?.activeSeconds ?? 0),
  )
  const goalProgress = getGoalProgress(displayedTodayActivity, settings)
  const todayActiveTime = formatActiveTime(liveTodayActiveSeconds)
  const todayGoalTime =
    goalProgress.goalSeconds > 0 ? formatActiveTime(goalProgress.goalSeconds) : 'Not set'
  const currentDailyGoalText =
    settings && settings.dailyGoalSeconds > 0
      ? formatActiveTime(settings.dailyGoalSeconds)
      : 'Not set'
  const currentIdleTimeoutText =
    settings && settings.idleTimeoutSeconds > 0
      ? formatActiveTime(settings.idleTimeoutSeconds)
      : 'Not set'
  const todayProgressState =
    goalProgress.goalSeconds === 0
      ? 'Set a daily goal to track progress'
      : goalProgress.isComplete
        ? 'Goal complete'
        : `${formatActiveTime(goalProgress.remainingSeconds)} remaining`
  const weeklyActiveTime = formatActiveTime(
    (weeklyTimeStats?.activeSeconds ?? 0) + liveActivityOffset,
  )
  const weeklyAverageText = `${formatActiveTime(
    Math.floor(
      ((weeklyTimeStats?.activeSeconds ?? 0) + liveActivityOffset) /
        (weeklyTimeStats?.dayCount || 1),
    ),
  )} avg/day`
  const averagePaceText = formatHoursPerDay(averagePaceSeconds)
  const completedHoursText = formatPathHours(completedHours)
  const selectableCourses = getSelectableScrimbaCourses(pathProgress)
  const builtInCourseIds = new Set(builtInScrimbaCourses.map((course) => course.id))
  const builtInCourseOptions = selectableCourses.filter((course) =>
    builtInCourseIds.has(course.id),
  )
  const discoveredCourseOptions = selectableCourses.filter(
    (course) => !builtInCourseIds.has(course.id),
  )
  const isPathConfigured = hasConfiguredPath(pathProgress)
  const selectedCourse = getSelectedScrimbaCourse(pathProgress)
  const courseSyncHelpText = !selectedCourse
    ? 'Choose a path. Other courses appear after you open them on Scrimba.'
    : pathProgress?.progressSource === 'scrimba'
      ? 'Progress was detected automatically from Scrimba.'
      : 'Open this course on Scrimba to detect visible progress automatically.'
  const streakDisplay = getStreakDisplayState(
    streakStatus,
    goalProgress.activeSeconds,
  )
  const currentStreak = streakStatus?.currentStreak ?? 0
  const currentStreakUnit = currentStreak === 1 ? 'day' : 'days'
  const learningStatusText =
    settings?.trackingEnabled === false
      ? 'Paused'
      : isLiveActivityRunning
        ? 'Tracking'
        : currentScrimbaPage?.isIdle
          ? 'Idle'
          : 'Ready'

  return (
    <main
      className={[
        'popup-shell',
        settings?.trackingEnabled === false ? 'is-tracking-paused' : '',
      ].filter(Boolean).join(' ')}
      aria-label="ScrimTrack popup"
    >
      {storageError ? (
        <div role="alert">
          <p>{storageError}</p>
          <button type="button" onClick={() => window.location.reload()}>Reload</button>
        </div>
      ) : null}
      <header className="popup-header">
        <div>
          <p className="eyebrow">Scrimba tracker</p>
          <h1>{settings?.trackingEnabled === false ? 'Paused' : 'Learning status'}</h1>
        </div>
        <span
          className={[
            'status-pill',
            settings?.trackingEnabled === false ? 'is-paused' : 'is-active',
          ].filter(Boolean).join(' ')}
        >
          {learningStatusText}
        </span>
      </header>

      {settings?.trackingEnabled === false ? (
        <section className="paused-notice" aria-label="Tracking paused">
          <strong>Tracking is paused</strong>
          <span>No Scrimba activity will be counted until you turn tracking back on.</span>
        </section>
      ) : null}

      <section className="mini-heatmap" aria-label="Recent activity heatmap">
        <div className="mini-heatmap-header">
          <span>Last 12 weeks</span>
          <span>Less More</span>
        </div>
        <div className="mini-heatmap-grid" role="img" aria-label="Daily Scrimba activity for the last 12 weeks">
          {heatmapGrid?.weeks.map((week) => (
            <div className="mini-heatmap-week" key={week.startDate}>
              {week.days.map((day) => (
                <span
                  key={day.date}
                  tabIndex={0}
                  className={[
                    'mini-heatmap-cell',
                    'heatmap-tooltip-trigger',
                    `heatmap-level-${day.intensity}`,
                    day.isFuture ? 'is-future' : '',
                  ].filter(Boolean).join(' ')}
                  aria-label={getHeatmapTooltipText(day)}
                >
                  <span className="heatmap-tooltip" role="tooltip">
                    {getHeatmapTooltipLines(day).map((line) => (
                      <span key={line}>{line}</span>
                    ))}
                  </span>
                </span>
              ))}
            </div>
          ))}
        </div>
      </section>

      <section
        className={[
          'popup-today-card',
          goalProgress.isComplete ? 'is-complete' : '',
        ].filter(Boolean).join(' ')}
        aria-label="Today's progress"
      >
        <div className="popup-today-header">
          <span>Today's progress</span>
          {goalProgress.isComplete ? (
            <span
              aria-label="Goal completed"
              className="today-goal-check"
              role="img"
            />
          ) : null}
        </div>

        <div className="popup-today-metrics">
          <span>
            Active
            <strong>{todayActiveTime}</strong>
          </span>
          <span>
            Goal
            <strong>{todayGoalTime}</strong>
          </span>
        </div>

        <div className="goal-progress" aria-label="Today goal progress">
          <div className="goal-progress-header">
            <span>{todayProgressState}</span>
            <strong>{goalProgress.percentage}%</strong>
          </div>
          <div className="progress-track" aria-hidden="true">
            <span style={{ width: `${goalProgress.visualPercentage}%` }} />
          </div>
        </div>
      </section>

      <section className="popup-status-grid" aria-label="Current status">
        <article
          className={`popup-status-card popup-streak-card streak-state-${streakDisplay.tone}`}
          aria-label="Current streak"
        >
          <div className="popup-streak-header">
            <span>Current streak</span>
            <span
              aria-hidden="true"
              className={`streak-status-mark streak-status-mark-${streakDisplay.tone}`}
            />
          </div>
          <div className="popup-streak-value">
            <strong>{currentStreak}</strong>
            <span>{currentStreakUnit}</span>
          </div>
          <small>{streakDisplay.message}</small>
          <span className="popup-streak-best">{streakDisplay.longestLabel}</span>
        </article>
        <article className="popup-status-card">
          <span>Weekly total</span>
          <strong>{weeklyActiveTime}</strong>
          <small>{weeklyAverageText}</small>
        </article>
      </section>

      <section className="popup-projection" aria-label="Pace projection">
        <span>Pace projection</span>
        {isPathConfigured ? (
          <>
            <strong>{finishDateText}</strong>
            <small>
              {remainingHours > 0 ? `${formatPathHours(remainingHours)} remaining · ` : ''}
              {averagePaceText} across all Scrimba activity
            </small>
          </>
        ) : (
          <p className="settings-help-text">Choose a course in Settings or enter its total hours to estimate your finish date.</p>
        )}
      </section>

      <button type="button" className="primary-button" onClick={openDashboard}>
        Open dashboard
      </button>

      <details className="popup-settings-shortcut">
        <summary>Settings</summary>

        <section className="settings-panel" aria-label="Tracking settings">
          <label className="toggle-row">
            <span>
              Tracking
              <small>
                {settings?.trackingEnabled === false
                  ? 'Paused across Scrimba pages'
                  : 'Counting lesson playback and coding'}
              </small>
            </span>
            <input
              type="checkbox"
              checked={settings?.trackingEnabled ?? true}
              onChange={toggleTracking}
            />
          </label>
          {trackingStatusMessage ? (
            <span className="save-status" role="status" aria-live="polite">
              {trackingStatusMessage}
            </span>
          ) : null}

          <section className="privacy-note-panel" aria-label="Privacy note">
            <span>Local-only data</span>
            <p className="settings-help-text">
              Your learning data stays on this device in Chrome storage. No accounts, server sync, or external analytics are used by default.
            </p>
          </section>

          <label>
            <span>Daily goal</span>
            <span className="settings-current-value">
              Current goal <strong>{currentDailyGoalText}</strong>
            </span>
            <div className="goal-control" role="group" aria-label="Daily goal presets">
              <div className="segmented-control">
                {dailyGoalPresetMinutes.map((minutes) => (
                  <button
                    key={minutes}
                    type="button"
                    className={
                      Number(dailyGoalMinutes) === minutes ? 'is-selected' : undefined
                    }
                    onClick={() => saveGoalMinutes(minutes)}
                  >
                    {minutes}m
                  </button>
                ))}
              </div>
              <div className="input-row goal-custom-row">
                <input
                  max="1440"
                  min="1"
                  step="1"
                  type="number"
                  value={dailyGoalMinutes}
                  onChange={(event) => setDailyGoalMinutes(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      saveCustomGoal()
                    }
                  }}
                />
                <span>min</span>
                <button type="button" className="secondary-button" onClick={saveCustomGoal}>
                  Save
                </button>
              </div>
            </div>
            {dailyGoalError ? <span className="error-text">{dailyGoalError}</span> : null}
            {dailyGoalStatusText ? (
              <span className="save-status" role="status" aria-live="polite">
                {dailyGoalStatusText}
              </span>
            ) : null}
          </label>

          <label>
            <span>Idle timeout</span>
            <span className="settings-current-value">
              Current timeout <strong>{currentIdleTimeoutText}</strong>
            </span>
            <p className="settings-help-text">
              Stops tracking after coding pauses without editor interaction. Playing lesson media keeps tracking active while the tab is visible and focused.
            </p>
            <div className="goal-control" role="group" aria-label="Idle timeout presets">
              <div className="segmented-control idle-timeout-presets">
                {idleTimeoutPresets.map((preset) => (
                  <button
                    key={preset.seconds}
                    type="button"
                    className={
                      idleTimeoutSeconds === preset.seconds ? 'is-selected' : undefined
                    }
                    onClick={() => saveIdleTimeoutSeconds(preset.seconds)}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>
            {idleTimeoutStatusText ? (
              <span className="save-status" role="status" aria-live="polite">
                {idleTimeoutStatusText}
              </span>
            ) : null}
          </label>

          <label>
            <span>Timezone</span>
            <input
              type="text"
              value={timezone}
              onBlur={saveTimezoneValue}
              onChange={(event) => setTimezone(event.target.value)}
            />
          </label>
        </section>

        <section className="settings-panel" aria-label="Path settings">
          <div className="path-setting-field">
            <label htmlFor="popup-course-selection">Scrimba path or course</label>
            <select
              id="popup-course-selection"
              value={pathProgress?.selectedCourseId ?? ''}
              onChange={(event) => selectCourse(event.target.value)}
            >
              <option value="">Choose a path or discovered course</option>
              <optgroup label="Scrimba paths">
                {builtInCourseOptions.map((course) => (
                  <option key={course.id} value={course.id}>
                    {course.name}
                  </option>
                ))}
              </optgroup>
              {discoveredCourseOptions.length > 0 ? (
                <optgroup label="Courses found on Scrimba">
                  {discoveredCourseOptions.map((course) => (
                    <option key={course.id} value={course.id}>
                      {course.name}
                    </option>
                  ))}
                </optgroup>
              ) : null}
            </select>
            <span className="path-sync-help">{courseSyncHelpText}</span>
            {selectedCourse ? (
              <a
                className="path-course-link"
                href={selectedCourse.url}
                rel="noreferrer"
                target="_blank"
              >
                Open on Scrimba
              </a>
            ) : null}
          </div>

          <div className="path-setting-field">
            <label htmlFor="popup-total-estimate">Total estimate</label>
            <div className="input-row path-setting-row">
              <input
                id="popup-total-estimate"
                placeholder="Hours"
                min="0.1"
                step="0.5"
                type="number"
                value={totalEstimatedHours}
                onChange={(event) => setTotalEstimatedHours(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    saveTotalEstimatedHoursValue()
                  }
                }}
              />
              <span>hr</span>
              <button type="button" className="secondary-button" onClick={saveTotalEstimatedHoursValue}>
                Save
              </button>
            </div>
          </div>

          <div className="path-setting-field">
            <label htmlFor="popup-path-progress">
              Progress {pathProgress?.progressSource === 'scrimba' ? '(Scrimba)' : '(manual fallback)'}
            </label>
            <div className="input-row path-setting-row">
              <input
                id="popup-path-progress"
                disabled={!isPathConfigured}
                max="100"
                min="0"
                step="1"
                type="number"
                value={progressPercentage}
                onChange={(event) => setProgressPercentage(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    saveProgressPercentageValue()
                  }
                }}
              />
              <span>%</span>
              <button type="button" className="secondary-button" disabled={!isPathConfigured} onClick={saveProgressPercentageValue}>
                Save
              </button>
            </div>
          </div>

          <div className="path-setting-field">
            <label htmlFor="popup-average-window">Average window</label>
            <select
              id="popup-average-window"
              value={pathProgress?.averageWindowDays ?? 7}
              onChange={(event) => {
                saveAverageWindowValue(parseAverageWindowDays(event.target.value))
              }}
            >
              <option value="7">7 days</option>
              <option value="14">14 days</option>
              <option value="30">30 days</option>
              <option value="all">All time</option>
            </select>
          </div>

          {isPathConfigured ? (
            <p className="projection-line">Estimated time completed: {completedHoursText}</p>
          ) : null}
          {pathError ? <span className="error-text">{pathError}</span> : null}
          {pathSaveStatusText ? (
            <span className="save-status" role="status" aria-live="polite">
              {pathSaveStatusText}
            </span>
          ) : null}
        </section>

        <section className="settings-panel data-reset-panel" aria-label="Export and reset data">
          <span>Export and reset data</span>
          <p className="settings-help-text">
            Export downloads a JSON file with daily activity, sessions, settings, streaks, and path data.
          </p>
          <div className="export-action-row">
            <button type="button" className="secondary-button" onClick={exportData}>
              Download JSON
            </button>
            {exportStatusText ? (
              <span className="save-status" role="status" aria-live="polite">
                {exportStatusText}
              </span>
            ) : null}
          </div>
          <DataImport onImported={applyStorageSnapshot} />
          <div className="reset-action-grid">
            <button
              type="button"
              className="secondary-button"
              onClick={() => resetData(false)}
            >
              Reset activity only
            </button>
            <button
              type="button"
              className="danger-button"
              onClick={() => resetData(true)}
            >
              Reset all
            </button>
          </div>
          {resetStatusText ? (
            <span className="save-status" role="status" aria-live="polite">
              {resetStatusText}
            </span>
          ) : null}
        </section>
      </details>
    </main>
  )
}

export default Popup
