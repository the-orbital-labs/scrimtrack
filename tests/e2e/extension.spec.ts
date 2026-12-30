import type { BrowserContext } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { Script } from 'node:vm'
import {
  expect,
  getExtensionStorage,
  seedExtensionStorage,
  test,
} from './fixtures'

test('builds content and page playback entries as self-contained classic scripts', async () => {
  for (const entry of ['content', 'playback']) {
    const source = await readFile(`dist/assets/${entry}.js`, 'utf8')
    expect(() => new Script(source, { filename: `${entry}.js` })).not.toThrow()
  }
})

const getLocalDateKey = (date: Date): string => {
  const year = date.getUTCFullYear()
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  const day = String(date.getUTCDate()).padStart(2, '0')

  return `${year}-${month}-${day}`
}

const addDays = (date: Date, amount: number): Date => {
  const nextDate = new Date(date)

  nextDate.setUTCDate(nextDate.getUTCDate() + amount)

  return nextDate
}

const createTestStorage = (): Record<string, unknown> => {
  const today = new Date()
  const activities = [
    { date: addDays(today, -2), activeSeconds: 45 * 60 },
    { date: addDays(today, -1), activeSeconds: 35 * 60 },
    { date: today, activeSeconds: 20 * 60 },
  ].map(({ date, activeSeconds }) => ({
    activeSeconds,
    date: getLocalDateKey(date),
    goalCompleted: activeSeconds >= 30 * 60,
    goalSeconds: 30 * 60,
    sessions: [],
  }))

  return {
    currentScrimbaPage: null,
    dailyActivities: Object.fromEntries(
      activities.map((activity) => [activity.date, activity]),
    ),
    extensionStatus: {
      installedAt: today.toISOString(),
      lastStartedAt: today.toISOString(),
      version: '0.4.0',
    },
    pathProgress: {
      averageWindowDays: 7,
      courseUrl: 'https://scrimba.com/frontend-path-c0j',
      detectedCourses: {},
      lastProgressSyncAt: null,
      pathName: 'Frontend Developer Path',
      progressPercentage: 25,
      progressSource: 'manual',
      selectedCourseId: 'c0j',
      totalEstimatedHours: 80,
    },
    streakStatus: {
      currentStreak: 3,
      lastCalculatedAt: today.toISOString(),
      longestStreak: 3,
    },
    userSettings: {
      dailyGoalSeconds: 30 * 60,
      floatingWidgetVisible: true,
      idleTimeoutSeconds: 2 * 60,
      timezone: 'UTC',
      trackingEnabled: true,
    },
  }
}

const openExtensionPage = async (
  context: BrowserContext,
  extensionId: string,
  path: 'dashboard.html' | 'popup.html',
) => {
  const page = await context.newPage()

  await page.goto(`chrome-extension://${extensionId}/${path}`)

  return page
}

test.beforeEach(async ({ extensionServiceWorker }) => {
  await seedExtensionStorage(extensionServiceWorker, createTestStorage())
})

test.afterEach(async ({ extensionContext }) => {
  await Promise.all(extensionContext.pages().map((page) => page.close()))
})

test('shows a path estimate only after choosing a course and remembers the selection', async ({
  extensionContext,
  extensionId,
  extensionServiceWorker,
}) => {
  // Existing study time would produce a finish date even for the placeholder hour.
  const storage = createTestStorage()
  delete storage.pathProgress
  await seedExtensionStorage(extensionServiceWorker, storage)

  const dashboard = await openExtensionPage(extensionContext, extensionId, 'dashboard.html')
  const courseSelector = dashboard.getByRole('combobox', { name: /Scrimba.*course/i })
  const pace = dashboard.getByRole('region', { name: 'Learning Pace' })
  const pathSetup = dashboard.getByRole('region', { name: 'Path setup' })
  const pathSections = pace.or(pathSetup)
  const finishDate = /\b[A-Z][a-z]+ \d{1,2}, \d{4}\b/

  await expect(dashboard.getByText('20m 00s / 30m 00s')).toBeVisible()
  await expect(courseSelector).toBeVisible()
  await expect(courseSelector).toHaveValue('')
  await expect(pathSections.getByText('1h', { exact: true })).toHaveCount(0)
  await expect(pathSections.getByText(finishDate)).toHaveCount(0)

  await courseSelector.selectOption({ label: 'Frontend Developer Path' })
  await expect(courseSelector).toHaveValue('c0j')
  await expect(pace.getByText('82h', { exact: true })).toBeVisible()
  await expect(pace.getByText(finishDate).first()).toBeVisible()
  await dashboard.close()

  const reopened = await openExtensionPage(extensionContext, extensionId, 'dashboard.html')
  await expect(reopened.getByRole('combobox', { name: /Scrimba.*course/i })).toHaveValue('c0j')
  const reopenedPace = reopened.getByRole('region', { name: 'Learning Pace' })
  await expect(reopenedPace.getByText('82h', { exact: true })).toBeVisible()
})

test('persists popup settings and shows them on the dashboard', async ({
  extensionContext,
  extensionId,
  extensionServiceWorker,
}) => {
  const popup = await openExtensionPage(
    extensionContext,
    extensionId,
    'popup.html',
  )

  await expect(
    popup.getByRole('heading', { name: 'Learning status' }),
  ).toBeVisible()
  await expect(popup.getByLabel("Today's progress")).toContainText('20m 00s')
  await expect(popup.getByLabel("Today's progress")).toContainText('30m 00s')

  await popup.locator('summary', { hasText: 'Settings' }).click()
  await popup
    .getByRole('group', { name: 'Daily goal presets' })
    .getByRole('button', { name: '45m' })
    .click()
  await expect(popup.getByText('Saved 45m 00s daily goal.')).toBeVisible()

  const dashboard = await openExtensionPage(
    extensionContext,
    extensionId,
    'dashboard.html',
  )

  await expect(dashboard.getByRole('heading', { name: 'ScrimTrack' })).toBeVisible()
  await expect(dashboard.getByText('20m 00s / 45m 00s')).toBeVisible()

  const { userSettings } = await getExtensionStorage(
    extensionServiceWorker,
    'userSettings',
  )

  expect(userSettings).toMatchObject({ dailyGoalSeconds: 45 * 60 })
})

test('syncs tracking changes between the dashboard and popup', async ({
  extensionContext,
  extensionId,
}) => {
  const popup = await openExtensionPage(
    extensionContext,
    extensionId,
    'popup.html',
  )
  const dashboard = await openExtensionPage(
    extensionContext,
    extensionId,
    'dashboard.html',
  )

  const trackingToggle = dashboard.getByRole('checkbox', {
    name: /Tracking on/,
  })

  await expect(trackingToggle).toBeChecked()
  await trackingToggle.click()

  await expect(
    dashboard.getByText(
      'Tracking is paused. No Scrimba activity will be counted.',
    ),
  ).toBeVisible()
  await expect(popup.getByRole('heading', { name: 'Paused' })).toBeVisible()
  await expect(popup.getByLabel('Tracking paused')).toContainText(
    'No Scrimba activity will be counted',
  )
})

test('preserves simultaneous settings saves from the popup and dashboard', async ({
  extensionContext,
  extensionId,
  extensionServiceWorker,
}) => {
  const popup = await openExtensionPage(extensionContext, extensionId, 'popup.html')
  const dashboard = await openExtensionPage(extensionContext, extensionId, 'dashboard.html')
  await popup.locator('summary', { hasText: 'Settings' }).click()
  const goal = popup.getByRole('group', { name: 'Daily goal presets' })
    .getByRole('button', { name: '45m' })
  const tracking = dashboard.getByRole('checkbox', { name: /Tracking on/ })

  await Promise.all([goal.click(), tracking.click()])

  await expect.poll(async () => {
    const { userSettings } = await getExtensionStorage(extensionServiceWorker, 'userSettings')
    return userSettings
  }).toMatchObject({ dailyGoalSeconds: 2700, trackingEnabled: false })
  await expect(popup.getByRole('heading', { name: 'Paused' })).toBeVisible()
})

test('injects the widget only on supported Scrimba pages', async ({
  extensionContext,
  extensionServiceWorker,
}) => {
  await extensionContext.route('https://scrimba.com/**', async (route) => {
    await route.fulfill({
      body: '<!doctype html><html><head><title>Test Scrim</title></head><body><main>Scrimba lesson</main></body></html>',
      contentType: 'text/html',
      status: 200,
    })
  })
  await extensionContext.route('https://example.com/**', async (route) => {
    await route.fulfill({
      body: '<!doctype html><html><head><title>Other site</title></head><body><main>Other site</main></body></html>',
      contentType: 'text/html',
      status: 200,
    })
  })

  const scrimbaPage = await extensionContext.newPage()
  await scrimbaPage.goto('https://scrimba.com/e2e-course')

  const widget = scrimbaPage.locator('#scrimtrack-page-widget')

  await expect(widget).toBeVisible()
  await expect(widget.getByLabel('ScrimTrack page widget')).toBeVisible()
  await widget.getByRole('button', { name: 'Pause' }).click()
  await expect(widget.getByRole('button', { name: 'Resume' })).toBeVisible()

  const { userSettings } = await getExtensionStorage(
    extensionServiceWorker,
    'userSettings',
  )

  expect(userSettings).toMatchObject({ trackingEnabled: false })

  const unsupportedPage = await extensionContext.newPage()
  await unsupportedPage.goto('https://example.com/no-extension')
  await expect(
    unsupportedPage.locator('#scrimtrack-page-widget'),
  ).toHaveCount(0)
})

test('updates expanded and minimized widget colors with browser and page themes', async ({
  extensionContext,
}) => {
  await extensionContext.route('https://scrimba.com/**', (route) => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><title>Widget themes</title><main>Scrimba lesson</main>',
  }))
  const page = await extensionContext.newPage()
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('https://scrimba.com/e2e-course')
  const host = page.locator('#scrimtrack-page-widget')
  const widget = host.getByLabel('ScrimTrack page widget')
  await expect(widget).toBeVisible()
  await expect(widget).toHaveCSS('background-color', 'rgb(255, 255, 255)')

  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(widget).toHaveCSS('background-color', 'rgb(26, 31, 39)')
  await expect(widget).toHaveCSS('color', 'rgb(248, 250, 252)')
  await expect(host.locator('.metric').first()).toHaveCSS('background-color', 'rgb(18, 21, 27)')
  await expect(host.getByRole('button', { name: 'Dashboard' })).toHaveCSS('background-color', 'rgb(124, 58, 237)')
  await host.getByRole('button', { name: 'Collapse widget' }).click()
  await expect(host.getByRole('button', { name: 'Expand widget' })).toBeVisible()
  await expect(widget).toHaveCSS('background-color', 'rgb(26, 31, 39)')

  // An explicit page theme takes precedence over the browser preference.
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light' })
  await expect(widget).toHaveCSS('background-color', 'rgb(255, 255, 255)')
  await page.emulateMedia({ colorScheme: 'light' })
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark' })
  await expect(widget).toHaveCSS('background-color', 'rgb(26, 31, 39)')
  await host.getByRole('button', { name: 'Expand widget' }).click()
  await expect(widget).toHaveCSS('background-color', 'rgb(26, 31, 39)')
  await page.evaluate(() => { delete document.documentElement.dataset.theme })
  await expect(widget).toHaveCSS('background-color', 'rgb(255, 255, 255)')
})

test('preserves widget position and restores Scrimba content after embedded dashboard navigation', async ({
  extensionContext, extensionServiceWorker,
}) => {
  await extensionContext.route('https://scrimba.com/**', (route) => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><title>Scrimba courses</title>
      <style>body { margin: 24px } nav { display: flex; height: 48px; gap: 24px }
      #courses { height: 600px; width: 100% }</style>
      <nav><button role="tab">Recent</button><button role="tab">Issues</button></nav>
      <main id="courses">Your Scrimba courses</main>`,
  }))
  const page = await extensionContext.newPage()
  await page.goto('https://scrimba.com/courses')
  const widget = page.locator('#scrimtrack-page-widget')
  await expect(widget).toBeVisible()
  const handle = widget.locator('.header')
  const bounds = (await handle.boundingBox())!
  await page.mouse.move(bounds.x + 30, bounds.y + 15)
  await page.mouse.down()
  await page.mouse.move(180, 180, { steps: 5 })
  await page.mouse.up()
  await expect.poll(async () => (await getExtensionStorage(extensionServiceWorker, 'widgetPosition')).widgetPosition)
    .toMatchObject({ x: expect.any(Number), y: expect.any(Number) })
  const position = await widget.boundingBox()
  await widget.getByRole('button', { name: 'Collapse widget' }).click()
  await expect(widget.getByRole('button', { name: 'Expand widget' })).toBeVisible()
  await widget.getByRole('button', { name: 'Expand widget' }).click()
  await expect.poll(async () => Math.round((await widget.boundingBox())!.x)).toBe(Math.round(position!.x))
  await expect.poll(async () => Math.round((await widget.boundingBox())!.y)).toBe(Math.round(position!.y))

  const tab = page.getByRole('tab', { name: 'Open ScrimTrack dashboard' })
  await tab.click()
  await expect(tab).toHaveAttribute('aria-selected', 'true')
  const embedded = page.locator('#scrimtrack-embedded-dashboard')
  await expect(embedded.locator('iframe')).toBeVisible()
  await expect(embedded.frameLocator('iframe').getByRole('heading', { name: 'Year in Scrimba' })).toBeVisible()
  await expect(page.locator('#courses')).toBeHidden()
  await page.getByRole('tab', { name: 'Recent', exact: true }).click()
  await expect(embedded).toHaveCount(0)
  await expect(page.locator('#courses')).toBeVisible()
  await expect(tab).toHaveAttribute('aria-selected', 'false')
  // Reopening must restore the same host integration, without duplicate tabs.
  await tab.click()
  await expect(embedded.locator('iframe')).toBeVisible()
  await expect(tab).toHaveCount(1)
  await page.reload()
  await expect(widget).toBeVisible()
  await expect.poll(async () => Math.round((await widget.boundingBox())!.x)).toBe(Math.round(position!.x))
  await expect(page.locator('#courses')).toBeVisible()
})

test('reports a worker storage failure and recovers on the next save', async ({
  extensionContext, extensionId, extensionServiceWorker,
}) => {
  const popup = await openExtensionPage(extensionContext, extensionId, 'popup.html')
  await popup.locator('summary', { hasText: 'Settings' }).click()
  const goal = popup.getByRole('group', { name: 'Daily goal presets' })
    .getByRole('button', { name: '45m' })
  await extensionServiceWorker.evaluate(() => {
    const originalSet = chrome.storage.local.set.bind(chrome.storage.local)
    chrome.storage.local.set = () => {
      chrome.storage.local.set = originalSet
      throw new Error('Injected storage write failure')
    }
  })
  await goal.click()
  await expect(popup.getByText('Could not save the daily goal. Reload and try again.')).toBeVisible()
  await expect(popup.getByText('Saved 45m 00s daily goal.')).toHaveCount(0)
  expect((await getExtensionStorage(extensionServiceWorker, 'userSettings')).userSettings)
    .toMatchObject({ dailyGoalSeconds: 1800 })
  await goal.click()
  await expect(popup.getByText('Saved 45m 00s daily goal.')).toBeVisible()
  expect((await getExtensionStorage(extensionServiceWorker, 'userSettings')).userSettings)
    .toMatchObject({ dailyGoalSeconds: 2700 })
})

test('refreshes open views when the saved timezone changes across a date boundary', async ({
  extensionContext, extensionId, extensionServiceWorker,
}) => {
  const storage = createTestStorage()
  await seedExtensionStorage(extensionServiceWorker, {
    ...storage,
    userSettings: { ...(storage.userSettings as object), timezone: 'America/Los_Angeles' },
    dailyActivities: Object.fromEntries([
      ['2026-03-08', 600], ['2026-03-09', 1200],
    ].map(([date, activeSeconds]) => [date, {
      date, activeSeconds, goalSeconds: 1800, goalCompleted: false, sessions: [],
    }])),
  })
  const popup = await extensionContext.newPage()
  const dashboard = await extensionContext.newPage()
  for (const [page, path] of [[popup, 'popup.html'], [dashboard, 'dashboard.html']] as const) {
    // UI clocks only: this test exercises calendar rendering, not time counting.
    await page.clock.setFixedTime(new Date('2026-03-09T00:30:00Z'))
    await page.goto(`chrome-extension://${extensionId}/${path}`)
  }
  await expect(popup.getByLabel("Today's progress")).toContainText('10m 00s')
  await expect(dashboard.getByText('10m 00s / 30m 00s')).toBeVisible()
  await popup.locator('summary', { hasText: 'Settings' }).click()
  await popup.getByRole('textbox', { name: 'Timezone', exact: true }).fill('Asia/Tokyo')
  await popup.getByRole('textbox', { name: 'Timezone', exact: true }).press('Tab')
  await expect(popup.getByLabel("Today's progress")).toContainText('20m 00s')
  await expect(dashboard.getByText('20m 00s / 30m 00s')).toBeVisible()
  expect((await getExtensionStorage(extensionServiceWorker, 'dailyActivities')).dailyActivities)
    .toEqual(expect.objectContaining({
      '2026-03-08': expect.objectContaining({ activeSeconds: 600 }),
      '2026-03-09': expect.objectContaining({ activeSeconds: 1200 }),
    }))
})

test('exports the stored data as a readable JSON download', async ({
  extensionContext, extensionId,
}) => {
  const dashboard = await openExtensionPage(extensionContext, extensionId, 'dashboard.html')
  const downloadEvent = dashboard.waitForEvent('download')
  await dashboard.getByRole('button', { name: 'Download JSON export' }).click()
  const download = await downloadEvent
  expect(download.suggestedFilename()).toMatch(/^scrimtrack-\d{4}-\d{2}-\d{2}\.json$/)
  const path = await download.path()
  expect(path).not.toBeNull()
  const data = JSON.parse(await readFile(path!, 'utf8'))
  expect(data).toMatchObject({ app: 'scrimtrack', schemaVersion: 3, data: {
    userSettings: { timezone: 'UTC', dailyGoalSeconds: 1800 },
    pathProgress: { pathName: 'Frontend Developer Path' },
  } })
  expect(Object.keys(data.data.dailyActivities)).toHaveLength(3)
})

test('cancels reset safely and resets activity without changing settings', async ({
  extensionContext, extensionId, extensionServiceWorker,
}) => {
  const dashboard = await openExtensionPage(extensionContext, extensionId, 'dashboard.html')
  const popup = await openExtensionPage(extensionContext, extensionId, 'popup.html')
  const reset = dashboard.getByRole('button', { name: 'Reset activity only' })
  const before = await getExtensionStorage(extensionServiceWorker, ['dailyActivities', 'userSettings', 'pathProgress'])
  dashboard.once('dialog', (dialog) => dialog.dismiss())
  await reset.click()
  expect(await getExtensionStorage(extensionServiceWorker, ['dailyActivities', 'userSettings', 'pathProgress'])).toEqual(before)
  dashboard.once('dialog', (dialog) => dialog.accept())
  await reset.click()
  await expect(dashboard.getByText('Activity data, sessions, and streaks were reset. Settings were kept.')).toBeVisible()
  await expect(popup.getByLabel("Today's progress").getByText('0s', { exact: true })).toBeVisible()
  const after = await getExtensionStorage(extensionServiceWorker, ['dailyActivities', 'userSettings', 'pathProgress', 'currentScrimbaPage', 'streakStatus'])
  expect(after).toMatchObject({
    currentScrimbaPage: null,
    userSettings: before.userSettings,
    pathProgress: before.pathProgress,
    streakStatus: { currentStreak: 0, longestStreak: 0 },
  })
  expect(Object.values(after.dailyActivities as object).every((day) => day.activeSeconds === 0 && day.sessions.length === 0)).toBe(true)
})

for (const path of ['popup.html', 'dashboard.html'] as const) {
  test(`validates and confirms a replacement import through ${path}`, async ({
    extensionContext, extensionId, extensionServiceWorker,
  }) => {
    const page = await openExtensionPage(extensionContext, extensionId, path)
    if (path === 'popup.html') await page.locator('summary', { hasText: 'Settings' }).click()
    const fileInput = page.getByLabel('Import JSON export')
    const before = await getExtensionStorage(extensionServiceWorker, ['dailyActivities', 'userSettings'])
    await fileInput.setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{bad') })
    await expect(page.getByText(/not valid ScrimTrack JSON/)).toBeVisible()
    expect(await getExtensionStorage(extensionServiceWorker, ['dailyActivities', 'userSettings'])).toEqual(before)
    const data = createTestStorage()
    const today = getLocalDateKey(new Date())
    data.dailyActivities = { [today]: { date: today, activeSeconds: 600, goalSeconds: 300, goalCompleted: false, sessions: [] } }
    data.userSettings = { ...(data.userSettings as object), dailyGoalSeconds: 300 }
    const backup = { app: 'scrimtrack', schemaVersion: 2, exportedAt: new Date().toISOString(), data }
    const file = { name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) }
    await fileInput.setInputFiles(file)
    await expect(page.getByText(/Ready to replace with 1 saved dates/)).toBeVisible()
    expect(await getExtensionStorage(extensionServiceWorker, ['dailyActivities', 'userSettings'])).toEqual(before)
    await page.getByRole('button', { name: 'Cancel import' }).click()
    expect(await getExtensionStorage(extensionServiceWorker, ['dailyActivities', 'userSettings'])).toEqual(before)
    await fileInput.setInputFiles(file)
    await page.getByRole('button', { name: 'Replace local data with import' }).click()
    await expect(page.getByText(/Import complete/)).toBeVisible()
    const after = await getExtensionStorage(extensionServiceWorker, ['dailyActivities', 'userSettings', 'storageVersion'])
    expect(after).toMatchObject({ storageVersion: 3, userSettings: { dailyGoalSeconds: 300 },
      dailyActivities: { [today]: { activeSeconds: 600, goalCompleted: true } } })
    expect(Object.keys(after.dailyActivities as object)).toEqual([today])
    if (path === 'popup.html') await expect(page.getByLabel("Today's progress")).toContainText('10m 00s')
    else await expect(page.getByText('10m 00s / 5m 00s')).toBeVisible()
    await fileInput.setInputFiles(file)
    await page.getByRole('button', { name: 'Replace local data with import' }).click()
    await expect(page.getByText(/Import complete/)).toBeVisible()
    expect((await getExtensionStorage(extensionServiceWorker, 'dailyActivities')).dailyActivities).toEqual(after.dailyActivities)
  })
}
