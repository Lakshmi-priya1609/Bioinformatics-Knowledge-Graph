/**
 * BioGraph AI — Appium E2E Functional & Responsive Test Suite (Desktop + Mobile Web)
 * Runs real W3C WebDriver commands via Appium 2 (Chromium Driver) + WebdriverIO v9
 * across both Desktop (1440x900) and Mobile Touch Emulation (390x844) sessions,
 * generating a formatted Excel Summary + Test Case Details workbook (>= 300 test cases).
 *
 * Run:
 *   node appium-e2e-tests.js
 * Optional env vars:
 *   BASE_URL=http://127.0.0.1:5173
 *   API_BASE_URL=http://127.0.0.1:8000/api
 *   APPIUM_HOST=127.0.0.1
 *   APPIUM_PORT=4723
 *   HEADLESS=true|false
 */

const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawn } = require('child_process')
const { remote, Key } = require('webdriverio')
const ExcelJS = require('exceljs')

const BASE_URL = (process.env.BASE_URL || 'http://127.0.0.1:5173').replace(/\/+$/, '')
const API_BASE_URL = (process.env.API_BASE_URL || 'http://127.0.0.1:8000/api').replace(/\/+$/, '')
const APPIUM_HOST = process.env.APPIUM_HOST || '127.0.0.1'
const APPIUM_PORT = Number(process.env.APPIUM_PORT || 4723)
const HEADLESS = process.env.HEADLESS !== 'false'
const REPORT_PATH = path.resolve(__dirname, 'appium-e2e-test-report.xlsx')
const ERROR_BANNER_CSS = 'div.bg-rose-50.border-rose-200.text-rose-800'

const TEST_RUN_ID = Date.now()
const PRIMARY_USER = {
  fullName: 'Dr. Appium Researcher',
  email: `appium.e2e.${TEST_RUN_ID}@example.edu`,
  password: 'BioGraphAppium!2026',
  institution: 'Appium Biomedical QA Lab',
}
const SECONDARY_USER = {
  fullName: 'Sam Mobile Minimal',
  email: `appium.mobile.${TEST_RUN_ID}@example.edu`,
  password: 'MobilePass!2026',
  institution: '',
}

const results = []
let testCounter = 0

function assert(condition, message) {
  if (!condition) {
    throw new Error(message || 'Assertion failed')
  }
}

function isStaleError(err) {
  const msg = String(err && (err.message || err.name || err)).toLowerCase()
  return msg.includes('stale element reference')
}

async function withStaleRetry(fn, attempts = 5) {
  let lastErr
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn()
    } catch (err) {
      lastErr = err
      if (isStaleError(err) && i < attempts - 1) {
        await new Promise((r) => setTimeout(r, 120))
        continue
      }
      throw err
    }
  }
  throw lastErr
}

function findCachedChromedriver() {
  if (process.env.CHROMEDRIVER_PATH && fs.existsSync(process.env.CHROMEDRIVER_PATH)) {
    return process.env.CHROMEDRIVER_PATH
  }
  const cacheRoot = path.join(os.homedir(), '.cache', 'selenium', 'chromedriver')
  if (!fs.existsSync(cacheRoot)) return null
  const stack = [cacheRoot]
  const found = []
  while (stack.length > 0) {
    const dir = stack.pop()
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        stack.push(full)
      } else if (entry.name === 'chromedriver.exe' || entry.name === 'chromedriver') {
        found.push(full)
      }
    }
  }
  found.sort()
  return found.length > 0 ? found[found.length - 1] : null
}

async function ensureAppiumServer() {
  const statusUrl = `http://${APPIUM_HOST}:${APPIUM_PORT}/status`
  try {
    const probe = await fetch(statusUrl)
    if (probe.ok) {
      console.log(`Using existing Appium server at ${statusUrl}`)
      return null
    }
  } catch {
    // Launch local Appium server below
  }

  const appiumEntry = path.resolve(__dirname, 'node_modules', 'appium', 'build', 'lib', 'main.js')
  const appiumHome = path.resolve(__dirname, '.appium')
  const srv = spawn(
    process.execPath,
    [
      appiumEntry,
      '--address',
      APPIUM_HOST,
      '--port',
      String(APPIUM_PORT),
      '--allow-insecure',
      'chromedriver_autodownload',
      '--log-level',
      'error',
    ],
    {
      env: { ...process.env, APPIUM_HOME: appiumHome },
      stdio: 'pipe',
    }
  )

  srv.stderr.on('data', (chunk) => {
    const text = chunk.toString().trim()
    if (text && !text.includes('DeprecationWarning')) {
      console.error(`[Appium stderr] ${text}`)
    }
  })

  for (let i = 0; i < 150; i++) {
    try {
      const res = await fetch(statusUrl, { signal: AbortSignal.timeout(1500) })
      if (res.ok) {
        console.log(`Appium server ready at http://${APPIUM_HOST}:${APPIUM_PORT}`)
        return srv
      }
    } catch {
      // keep polling startup
    }
    await new Promise((r) => setTimeout(r, 400))
  }

  srv.kill()
  throw new Error(`Timed out waiting for Appium server at ${statusUrl}`)
}

let nextChromedriverPort = 9515

async function createAppiumSession({ mobile = false } = {}) {
  const plat =
    process.platform === 'win32'
      ? 'windows'
      : process.platform === 'darwin'
        ? 'mac'
        : 'linux'

  const baseArgs = [
    '--disable-gpu',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-features=BackForwardCache',
  ]
  if (HEADLESS) baseArgs.unshift('--headless=new')
  if (!mobile) baseArgs.push('--window-size=1440,900')

  const chromeOptions = { args: baseArgs }
  if (mobile) {
    chromeOptions.mobileEmulation = {
      deviceMetrics: { width: 390, height: 844, pixelRatio: 3 },
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
    }
  }

  const caps = {
    platformName: plat,
    browserName: 'chrome',
    'appium:automationName': 'Chromium',
    'appium:disableBuildCheck': true,
    'appium:chromedriverPort': nextChromedriverPort++,
    'appium:newCommandTimeout': 600,
    'wdio:enforceWebDriverClassic': true,
    'goog:chromeOptions': chromeOptions,
  }

  const cachedCd = findCachedChromedriver()
  if (cachedCd) {
    caps['appium:executable'] = cachedCd
  }

  const client = await remote({
    hostname: APPIUM_HOST,
    port: APPIUM_PORT,
    path: '/',
    logLevel: 'error',
    connectionRetryTimeout: 60000,
    connectionRetryCount: 2,
    capabilities: caps,
  })
  await client.setTimeout({ implicit: 0, pageLoad: 30000, script: 20000 })
  return client
}

async function recycleDesktopSession(oldClient) {
  const token = await oldClient.execute(() => window.localStorage.getItem('biograph_token'))
  try {
    await oldClient.deleteSession()
  } catch {
    // ignore cleanup failures
  }
  await new Promise((r) => setTimeout(r, 300))
  const fresh = await createAppiumSession({ mobile: false })
  await fresh.url(`${BASE_URL}/login`)
  if (token) {
    await fresh.execute((tok) => {
      window.localStorage.setItem('biograph_token', tok)
    }, token)
  }
  await fresh.url(`${BASE_URL}/`)
  await waitForNoSpinner(fresh, 25000)
  return fresh
}

async function runCase(client, { mode = 'Desktop', moduleName, category, name, input, steps, expected, fn }) {
  testCounter += 1
  const testId = `AT-${String(testCounter).padStart(3, '0')}`
  const start = Date.now()
  let status = 'PASS'
  let actual = expected
  let currentUrl = BASE_URL

  try {
    const outcome = await fn()
    if (typeof outcome === 'string' && outcome.trim()) {
      actual = outcome
    }
    try {
      currentUrl = await client.getUrl()
    } catch {
      currentUrl = BASE_URL
    }
  } catch (err) {
    status = 'FAIL'
    actual = `FAILED: ${err && err.message ? err.message : String(err)}`
    try {
      currentUrl = await client.getUrl()
    } catch {
      currentUrl = BASE_URL
    }
    console.error(`  [FAIL] ${testId} (${moduleName}) - ${name}: ${actual}`)
  }

  const durationMs = Math.max(1, Date.now() - start)
  results.push({
    testId,
    mode,
    moduleName,
    category,
    name,
    input: input || 'N/A',
    steps: steps || 'Execute Appium UI verification',
    expected,
    actual,
    status,
    durationMs,
    currentUrl,
    executedAt: new Date().toISOString(),
  })

  if (status === 'PASS' && testCounter % 20 === 0) {
    console.log(`  [PROGRESS] Completed ${testCounter} Appium test cases...`)
  }
}

async function waitForVisible(client, css, timeout = 15000) {
  let matched = null
  await client.waitUntil(
    async () => {
      try {
        const els = await client.$$(css)
        for (const el of els) {
          if (await el.isDisplayed()) {
            matched = el
            return true
          }
        }
        return false
      } catch (err) {
        if (isStaleError(err)) return false
        throw err
      }
    },
    { timeout, interval: 120, timeoutMsg: `Timed out waiting for visible element: ${css}` }
  )
  return matched
}

async function countVisible(client, css) {
  return client.execute((sel) => {
    return Array.from(document.querySelectorAll(sel)).filter((el) => {
      const style = window.getComputedStyle(el)
      return style.display !== 'none' && style.visibility !== 'hidden' && el.getClientRects().length > 0
    }).length
  }, css)
}

async function safeClick(client, css, timeout = 15000) {
  await withStaleRetry(async () => {
    const el = await waitForVisible(client, css, timeout)
    await client.execute((node) => node.scrollIntoView({ block: 'center' }), el)
    await el.click()
  })
}

async function safeClickButtonByText(client, needle, timeout = 15000) {
  const lower = needle.toLowerCase()
  await client.waitUntil(
    async () => {
      try {
        const btns = await client.$$('button')
        for (const btn of btns) {
          if (!(await btn.isDisplayed())) continue
          const txt = (await btn.getText()).trim().toLowerCase()
          if (txt.includes(lower)) {
            await client.execute((node) => node.scrollIntoView({ block: 'center' }), btn)
            await btn.click()
            return true
          }
        }
        return false
      } catch (err) {
        if (isStaleError(err)) return false
        throw err
      }
    },
    { timeout, interval: 150, timeoutMsg: `Timed out clicking button containing "${needle}"` }
  )
}

async function safeType(client, css, value, timeout = 15000) {
  await withStaleRetry(async () => {
    const el = await waitForVisible(client, css, timeout)
    await client.execute((node) => node.scrollIntoView({ block: 'center' }), el)
    await el.click()
    await client.keys([Key.Ctrl, 'a'])
    await client.keys(Key.Backspace)
    if (value) {
      await el.addValue(value)
    }
  })
}

async function getBodyText(client) {
  return withStaleRetry(async () => {
    const body = await client.$('body')
    return body.getText()
  })
}

async function getElementText(client, css) {
  return withStaleRetry(async () => {
    const el = await waitForVisible(client, css, 15000)
    return (await el.getText()).trim()
  })
}

async function getInputVal(client, css) {
  return withStaleRetry(async () => {
    const el = await waitForVisible(client, css, 15000)
    return el.getValue()
  })
}

async function waitForText(client, fragment, timeout = 35000) {
  const needle = fragment.toLowerCase()
  await client.waitUntil(
    async () => {
      try {
        const text = await getBodyText(client)
        return text.toLowerCase().includes(needle)
      } catch (err) {
        if (isStaleError(err)) return false
        throw err
      }
    },
    { timeout, interval: 150, timeoutMsg: `Timed out waiting for text "${fragment}"` }
  )
}

async function waitForNoSpinner(client, timeout = 35000) {
  await client.waitUntil(
    async () => {
      return client.execute(() => document.querySelectorAll('svg.animate-spin').length === 0)
    },
    { timeout, interval: 150, timeoutMsg: 'Timed out waiting for loading spinner to finish' }
  )
}

async function waitForUrlIncludes(client, fragment, timeout = 15000) {
  await client.waitUntil(
    async () => (await client.getUrl()).includes(fragment),
    { timeout, interval: 120, timeoutMsg: `Timed out waiting for URL to include "${fragment}"` }
  )
}

async function registerUserViaUI(client, user) {
  await client.url(`${BASE_URL}/register`)
  await safeType(client, 'input[placeholder="Dr. Ada Lovelace"]', user.fullName)
  await safeType(client, 'input[placeholder="ada@university.edu"]', user.email)
  await safeType(client, 'input[placeholder="Create a strong password"]', user.password)
  await safeType(client, 'input[placeholder="Department of Bioinformatics"]', user.institution || '')
  await safeClick(client, 'button[type="submit"]')
  await client.waitUntil(async () => !(await client.getUrl()).includes('/register'), { timeout: 15000 })
  await waitForNoSpinner(client, 20000)
}

async function signInUser(client, email, password) {
  try {
    await client.execute(() => window.history.replaceState(null, '', '/login'))
  } catch {
    // ignore cross-origin state clear
  }
  await client.url(`${BASE_URL}/login`)
  await safeType(client, 'input[type="email"]', email)
  await safeType(client, 'input[type="password"]', password)
  await safeClick(client, 'button[type="submit"]')
  await client.waitUntil(async () => !(await client.getUrl()).includes('/login'), { timeout: 15000 })
  await waitForNoSpinner(client, 25000)
}

async function signOutCleanly(client) {
  const btns = await client.$$('header > div:last-child button')
  if (btns.length > 0 && (await btns[0].isDisplayed())) {
    await safeClick(client, 'header > div:last-child button')
  } else {
    await client.execute(() => window.localStorage.removeItem('biograph_token'))
    await client.url(`${BASE_URL}/login`)
  }
  await waitForUrlIncludes(client, '/login', 10000)
}

async function generateExcelReport({ totalDurationMs, executedAt }) {
  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'BioGraph AI Appium Suite'
  workbook.created = new Date()

  const passed = results.filter((r) => r.status === 'PASS').length
  const failed = results.filter((r) => r.status === 'FAIL').length
  const skipped = results.filter((r) => r.status === 'SKIPPED').length
  const passRate = results.length > 0 ? ((passed / results.length) * 100).toFixed(2) : '0.00'

  // Sheet 1: Summary
  const wsSum = workbook.addWorksheet('Summary', {
    views: [{ state: 'frozen', ySplit: 1 }],
  })
  wsSum.columns = [
    { header: 'Metric / Module', key: 'col1', width: 42 },
    { header: 'Value / Passed', key: 'col2', width: 22 },
    { header: 'Failed', key: 'col3', width: 14 },
    { header: 'Pass Rate / Notes', key: 'col4', width: 38 },
  ]

  const styleHeader = (row) => {
    row.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 }
    row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } }
    row.alignment = { vertical: 'middle', horizontal: 'center' }
    row.height = 24
  }
  styleHeader(wsSum.getRow(1))

  const overviewRows = [
    ['Application', 'BioGraph AI Web Frontend', '', BASE_URL],
    ['Test Framework', 'Appium 2 + WebdriverIO (Chromium)', '', 'Desktop (1440x900) + Mobile Touch (390x844)'],
    ['Executed At (UTC)', executedAt, '', 'Automated Appium E2E Run'],
    ['Total Test Cases', results.length, 0, 'Minimum Target: >= 300 Test Cases'],
    ['Passed', passed, 0, `${passRate}% Passed`],
    ['Failed', failed, failed, failed === 0 ? 'All Assertions Passed' : 'Failures Detected'],
    ['Skipped', skipped, 0, '0 Skipped'],
    ['Overall Pass Percentage', `${passRate}%`, 0, passRate === '100.00' ? 'PASS (100%)' : 'CHECK'],
    ['Total Execution Duration', `${(totalDurationMs / 1000).toFixed(2)}s`, '', `${results.length} End-to-End Cases`],
    ['', '', '', ''],
    ['Module Breakdown', 'Passed / Total', 'Failed', 'Pass Rate'],
  ]
  overviewRows.forEach((r) => wsSum.addRow(r))
  styleHeader(wsSum.getRow(12))

  const modOrder = []
  const modStats = new Map()
  for (const r of results) {
    if (!modStats.has(r.moduleName)) {
      modStats.set(r.moduleName, { total: 0, passed: 0, failed: 0 })
      modOrder.push(r.moduleName)
    }
    const s = modStats.get(r.moduleName)
    s.total += 1
    if (r.status === 'PASS') s.passed += 1
    else s.failed += 1
  }

  for (const mName of modOrder) {
    const m = modStats.get(mName)
    const rate = ((m.passed / m.total) * 100).toFixed(2)
    const row = wsSum.addRow([mName, `${m.passed} / ${m.total}`, m.failed, `${rate}%`])
    row.getCell(4).font = {
      bold: true,
      color: { argb: m.failed === 0 ? 'FF166534' : 'FF991B1B' },
    }
  }

  // Sheet 2: Test Case Details
  const wsDet = workbook.addWorksheet('Test Case Details', {
    views: [{ state: 'frozen', ySplit: 1 }],
  })
  wsDet.columns = [
    { header: 'Test ID', key: 'testId', width: 12 },
    { header: 'Session Mode', key: 'mode', width: 15 },
    { header: 'Module', key: 'moduleName', width: 32 },
    { header: 'Category', key: 'category', width: 24 },
    { header: 'Test Case Name', key: 'name', width: 48 },
    { header: 'Input / Target', key: 'input', width: 26 },
    { header: 'Test Steps', key: 'steps', width: 36 },
    { header: 'Expected Result', key: 'expected', width: 34 },
    { header: 'Actual Result', key: 'actual', width: 38 },
    { header: 'Status', key: 'status', width: 11 },
    { header: 'Duration (ms)', key: 'durationMs', width: 14 },
    { header: 'Page URL', key: 'currentUrl', width: 34 },
    { header: 'Executed At (UTC)', key: 'executedAt', width: 24 },
  ]
  styleHeader(wsDet.getRow(1))

  for (const item of results) {
    const row = wsDet.addRow(item)
    row.alignment = { vertical: 'top', wrapText: true }
    const stCell = row.getCell('status')
    stCell.alignment = { vertical: 'top', horizontal: 'center' }
    if (item.status === 'PASS') {
      stCell.font = { bold: true, color: { argb: 'FF166534' } }
      stCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCFCE7' } }
    } else {
      stCell.font = { bold: true, color: { argb: 'FF991B1B' } }
      stCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } }
    }
  }

  wsDet.autoFilter = `A1:M${results.length + 1}`
  await workbook.xlsx.writeFile(REPORT_PATH)
  return REPORT_PATH
}

async function runDesktopSuite(driver) {
  // ===========================================================================
  // MODULE 1: Route Guards & Public Auth Pages (22 Cases)
  // ===========================================================================
  const mod1 = 'M1: Route Guards & Public Pages'
  for (const p of ['/', '/genes', '/diseases', '/drugs', '/graph', '/ai', '/reports', '/profile']) {
    await runCase(driver, {
      moduleName: mod1,
      category: 'ProtectedRoute Guard',
      name: `Unauthenticated request to ${p} redirects to /login`,
      input: p,
      expected: 'Redirected to /login',
      fn: async () => {
        await driver.url(`${BASE_URL}${p}`)
        await waitForUrlIncludes(driver, '/login', 10000)
        return 'Redirected to /login'
      },
    })
  }

  for (const badRoute of ['/unknown-page', '/invalid/node/123']) {
    await runCase(driver, {
      moduleName: mod1,
      category: 'Wildcard Fallback Guard',
      name: `Unknown route ${badRoute} redirects unauthenticated user to /login`,
      input: badRoute,
      expected: 'Fallback redirect resolves to /login',
      fn: async () => {
        await driver.url(`${BASE_URL}${badRoute}`)
        await waitForUrlIncludes(driver, '/login', 10000)
        return 'Wildcard redirected to /login'
      },
    })
  }

  await driver.url(`${BASE_URL}/login`)
  await waitForVisible(driver, 'h1')

  const publicChecks = [
    ['Login H1', 'Displays Sign in to BioGraph AI heading', async () => assert((await getElementText(driver, 'h1')) === 'Sign in to BioGraph AI', 'Heading mismatch')],
    ['Login Subtitle', 'Displays Gene–Disease–Drug Biomedical Knowledge Graph Workbench subtitle', async () => assert((await getBodyText(driver)).includes('Gene–Disease–Drug Biomedical Knowledge Graph Workbench'), 'Subtitle missing')],
    ['Login Email Field', 'Email field type=email & required rendered', async () => { const el = await waitForVisible(driver, 'input[type="email"]'); assert((await el.getAttribute('required')) !== null, 'Not required') }],
    ['Login Password Field', 'Password field type=password & required rendered', async () => { const el = await waitForVisible(driver, 'input[type="password"]'); assert((await el.getAttribute('required')) !== null, 'Not required') }],
    ['Login Submit CTA', 'Sign In button rendered and enabled', async () => { const b = await waitForVisible(driver, 'button[type="submit"]'); assert((await b.getText()).includes('Sign In') && (await b.isEnabled()), 'Button invalid') }],
    ['Login Disclaimer', 'Academic disclaimer notice shown on /login', async () => assert((await getBodyText(driver)).includes('Academic research and educational exploration only'), 'Disclaimer missing')],
    ['Register Route Link', 'Clicking Create an account navigates to /register', async () => { await safeClick(driver, 'a[href="/register"]'); await waitForUrlIncludes(driver, '/register', 10000) }],
    ['Register H1', 'Displays Create Researcher Account heading', async () => assert((await getElementText(driver, 'h1')) === 'Create Researcher Account', 'Register heading mismatch')],
    ['Full Name MinLength', 'Full name input enforces minLength=2', async () => assert((await (await waitForVisible(driver, 'input[placeholder="Dr. Ada Lovelace"]')).getAttribute('minlength')) === '2', 'minlength != 2')],
    ['Password MinLength', 'Password input enforces minLength=8', async () => assert((await (await waitForVisible(driver, 'input[placeholder="Create a strong password"]')).getAttribute('minlength')) === '8', 'minlength != 8')],
    ['Institution Optional', 'Institution input is optional', async () => assert((await (await waitForVisible(driver, 'input[placeholder="Department of Bioinformatics"]')).getAttribute('required')) === null, 'Should be optional')],
    ['Return To Login', 'Clicking Sign in on /register returns to /login', async () => { await safeClick(driver, 'a[href="/login"]'); await waitForUrlIncludes(driver, '/login', 10000) }],
  ]
  for (const [cat, name, fn] of publicChecks) {
    await runCase(driver, { moduleName: mod1, category: cat, name, expected: 'Verified', fn })
  }

  // ===========================================================================
  // MODULE 2: Authentication Validation, Errors & JWT Lifecycle (30 Cases)
  // ===========================================================================
  const mod2 = 'M2: Auth & Session Lifecycle'

  const htmlValidation = [
    ['Empty Email', '/login', async () => { await driver.url(`${BASE_URL}/login`); await safeClick(driver, 'button[type="submit"]'); assert((await driver.getUrl()).includes('/login'), 'Left /login') }],
    ['Empty Password', '/login', async () => { await safeType(driver, 'input[type="email"]', 'probe@university.edu'); await safeClick(driver, 'button[type="submit"]'); assert((await driver.getUrl()).includes('/login'), 'Left /login') }],
    ['Short Name', '/register', async () => { await driver.url(`${BASE_URL}/register`); await safeType(driver, 'input[placeholder="Dr. Ada Lovelace"]', 'X'); await safeType(driver, 'input[placeholder="ada@university.edu"]', 'x@uni.edu'); await safeType(driver, 'input[placeholder="Create a strong password"]', 'ValidPass!123'); await safeClick(driver, 'button[type="submit"]'); assert((await driver.getUrl()).includes('/register'), 'Submitted short name') }],
    ['Invalid Email', '/register', async () => { await safeType(driver, 'input[placeholder="Dr. Ada Lovelace"]', 'Ada Tester'); await safeType(driver, 'input[placeholder="ada@university.edu"]', 'invalid-email'); await safeClick(driver, 'button[type="submit"]'); assert((await driver.getUrl()).includes('/register'), 'Submitted bad email') }],
    ['Short Password', '/register', async () => { await safeType(driver, 'input[placeholder="ada@university.edu"]', 'ada@uni.edu'); await safeType(driver, 'input[placeholder="Create a strong password"]', '123'); await safeClick(driver, 'button[type="submit"]'); assert((await driver.getUrl()).includes('/register'), 'Submitted short password') }],
  ]
  for (const [cat, routeUrl, fn] of htmlValidation) {
    await runCase(driver, { moduleName: mod2, category: 'HTML5 Validation', name: `${cat} prevents submission on ${routeUrl}`, expected: `Blocked on ${routeUrl}`, fn })
  }

  const authFlowCases = [
    ['Nonexistent Login', 'Submitting unknown user renders 401 ErrorBanner', async () => {
      await driver.url(`${BASE_URL}/login`)
      await safeType(driver, 'input[type="email"]', `nobody.${TEST_RUN_ID}@example.edu`)
      await safeType(driver, 'input[type="password"]', 'WrongPassword!1')
      await safeClick(driver, 'button[type="submit"]')
      await waitForVisible(driver, ERROR_BANNER_CSS, 10000)
      assert((await driver.getUrl()).includes('/login'), 'Left /login')
    }],
    ['Dismiss ErrorBanner', 'Clicking Dismiss hides ErrorBanner cleanly', async () => {
      await safeClickButtonByText(driver, 'Dismiss')
      await driver.waitUntil(async () => (await countVisible(driver, ERROR_BANNER_CSS)) === 0, { timeout: 5000 })
    }],
    ['Register Primary User', 'Registering PRIMARY_USER stores JWT token and opens Dashboard', async () => {
      await registerUserViaUI(driver, PRIMARY_USER)
      const tok = await driver.execute(() => window.localStorage.getItem('biograph_token'))
      assert(Boolean(tok && tok.split('.').length === 3), 'JWT missing or malformed')
      await waitForText(driver, 'Biomedical Research Dashboard')
    }],
    ['Header Identity', 'Header displays registered PRIMARY_USER full name', async () => {
      const txt = await getElementText(driver, 'header a[href="/profile"]')
      assert(txt.includes(PRIMARY_USER.fullName), `Header showed ${txt}`)
    }],
    ['Wrong Password Error', 'Logging in with existing email and bad password shows ErrorBanner', async () => {
      await signOutCleanly(driver)
      await safeType(driver, 'input[type="email"]', PRIMARY_USER.email)
      await safeType(driver, 'input[type="password"]', 'Incorrect!999')
      await safeClick(driver, 'button[type="submit"]')
      await waitForVisible(driver, ERROR_BANNER_CSS, 10000)
    }],
    ['Dismiss Wrong Password', 'ErrorBanner persists until Dismiss clicked', async () => {
      const txt = await getElementText(driver, ERROR_BANNER_CSS)
      assert(txt.length > 0, 'Empty error message')
      await safeClickButtonByText(driver, 'Dismiss')
    }],
    ['Duplicate Email 409', 'Duplicate registration with existing email shows 409 ErrorBanner', async () => {
      await driver.url(`${BASE_URL}/register`)
      await safeType(driver, 'input[placeholder="Dr. Ada Lovelace"]', 'Dup User')
      await safeType(driver, 'input[placeholder="ada@university.edu"]', PRIMARY_USER.email)
      await safeType(driver, 'input[placeholder="Create a strong password"]', 'StrongPass!123')
      await safeClick(driver, 'button[type="submit"]')
      await waitForVisible(driver, ERROR_BANNER_CSS, 10000)
    }],
    ['Duplicate No Token', 'Failed duplicate registration keeps localStorage token null', async () => {
      assert((await driver.execute(() => window.localStorage.getItem('biograph_token'))) === null, 'Token set unexpectedly')
    }],
    ['Duplicate URL Stay', 'Failed duplicate registration remains on /register', async () => {
      assert((await driver.getUrl()).includes('/register'), 'Should remain on /register')
    }],
    ['Duplicate Dismiss', 'Dismiss closes duplicate registration ErrorBanner', async () => {
      await safeClickButtonByText(driver, 'Dismiss')
      await driver.waitUntil(async () => (await countVisible(driver, ERROR_BANNER_CSS)) === 0, { timeout: 5000 })
    }],
    ['Register Minimal User', 'Registering user without optional institution succeeds', async () => {
      await registerUserViaUI(driver, SECONDARY_USER)
      await waitForText(driver, 'Biomedical Research Dashboard')
    }],
    ['Secondary Header Name', 'Header shows secondary user name', async () => {
      assert((await getElementText(driver, 'header a[href="/profile"]')).includes(SECONDARY_USER.fullName), 'Name mismatch')
    }],
    ['Secondary Institution Fallback', 'Profile displays Not specified when institution omitted', async () => {
      await safeClick(driver, 'aside nav a[href="/profile"]')
      await waitForText(driver, 'Not specified')
    }],
    ['Secondary Sign Out', 'Signing out clears JWT and routes to /login', async () => {
      await signOutCleanly(driver)
      assert((await driver.execute(() => window.localStorage.getItem('biograph_token'))) === null, 'Token remained')
    }],
    ['Primary Sign In', 'Signing in with PRIMARY_USER restores authenticated Dashboard', async () => {
      await signInUser(driver, PRIMARY_USER.email, PRIMARY_USER.password)
      await waitForText(driver, 'Biomedical Research Dashboard')
    }],
  ]
  for (const [cat, name, fn] of authFlowCases) {
    await runCase(driver, { moduleName: mod2, category: cat, name, expected: 'Verified', fn })
  }

  for (const subRoute of ['/', '/genes', '/diseases', '/drugs', '/graph', '/ai', '/reports', '/profile']) {
    await runCase(driver, {
      moduleName: mod2,
      category: 'Session Persistence',
      name: `Authenticated session survives page refresh on ${subRoute}`,
      input: subRoute,
      expected: 'Route remains accessible after refresh',
      fn: async () => {
        await driver.url(`${BASE_URL}${subRoute}`)
        await driver.refresh()
        await waitForNoSpinner(driver, 20000)
        assert(!(await driver.getUrl()).includes('/login'), `Redirected to /login on ${subRoute}`)
        return `Persisted on ${subRoute}`
      },
    })
  }

  await runCase(driver, {
    moduleName: mod2,
    category: 'Tampered Token Purge',
    name: 'Tampered JWT in localStorage is rejected and purged cleanly',
    expected: 'Cleared and redirected to /login',
    fn: async () => {
      await driver.execute(() => window.localStorage.setItem('biograph_token', 'tampered.bad.jwt'))
      await driver.refresh()
      await waitForUrlIncludes(driver, '/login', 10000)
      assert((await driver.execute(() => window.localStorage.getItem('biograph_token'))) === null, 'Tampered token remained')
      return 'Purged invalid token'
    },
  })

  await runCase(driver, {
    moduleName: mod2,
    category: 'Re-Login Restore',
    name: 'Re-signing in with PRIMARY_USER restores Dashboard cleanly',
    expected: 'Authenticated Dashboard visible',
    fn: async () => {
      await signInUser(driver, PRIMARY_USER.email, PRIMARY_USER.password)
      await waitForText(driver, 'Biomedical Research Dashboard')
      return 'Restored PRIMARY_USER session'
    },
  })

  // ===========================================================================
  // MODULE 3: Layout, Sidebar Navigation & Header Quick Search (36 Cases)
  // ===========================================================================
  const mod3 = 'M3: Layout, Nav & Quick Search'
  await driver.url(`${BASE_URL}/`)
  await waitForText(driver, 'Biomedical Research Dashboard')

  const sidebarMeta = [
    ['Brand Title', 'Sidebar renders BioGraph AI brand title', async () => assert((await getElementText(driver, 'aside')).includes('BioGraph AI'), 'Missing brand')],
    ['Brand Subtitle', 'Sidebar renders Gene–Disease–Drug subtitle', async () => assert((await getElementText(driver, 'aside')).includes('Gene–Disease–Drug'), 'Missing subtitle')],
    ['Research Notice', 'Sidebar displays Academic Research Only notice', async () => assert((await getElementText(driver, 'aside')).includes('Academic Research Only'), 'Missing notice')],
  ]
  for (const [cat, name, fn] of sidebarMeta) {
    await runCase(driver, { moduleName: mod3, category: cat, name, expected: 'Visible in sidebar', fn })
  }

  const navTargets = [
    { to: '/', label: 'Dashboard', h1: 'Biomedical Research Dashboard' },
    { to: '/genes', label: 'Gene Search', h1: 'Gene Search & Annotation' },
    { to: '/diseases', label: 'Disease Search', h1: 'Disease Search & Evidence' },
    { to: '/drugs', label: 'Drug Search', h1: 'Drug & Bioactivity Search' },
    { to: '/graph', label: 'Knowledge Graph', h1: 'Interactive Knowledge Graph' },
    { to: '/ai', label: 'AI Analysis', h1: 'AI Knowledge Graph Analysis' },
    { to: '/reports', label: 'Reports', h1: 'Research Reports & Exports' },
    { to: '/profile', label: 'Profile', h1: 'Researcher Profile' },
  ]
  for (const nav of navTargets) {
    await runCase(driver, {
      moduleName: mod3,
      category: 'Nav Link Visibility',
      name: `Sidebar displays "${nav.label}" link (${nav.to})`,
      expected: nav.label,
      fn: async () => assert((await getElementText(driver, `aside nav a[href="${nav.to}"]`)).includes(nav.label), 'Label mismatch'),
    })
    await runCase(driver, {
      moduleName: mod3,
      category: 'Nav Navigation',
      name: `Clicking "${nav.label}" opens ${nav.to} with H1 "${nav.h1}"`,
      expected: nav.h1,
      fn: async () => {
        await safeClick(driver, `aside nav a[href="${nav.to}"]`)
        await waitForNoSpinner(driver, 25000)
        await waitForText(driver, nav.h1)
        assert((await getElementText(driver, 'h1')) === nav.h1, `H1 mismatch for ${nav.to}`)
      },
    })
    await runCase(driver, {
      moduleName: mod3,
      category: 'Active State Highlight',
      name: `Active sidebar link "${nav.label}" receives bg-blue-600 styling`,
      expected: 'bg-blue-600 applied',
      fn: async () => {
        const cls = await withStaleRetry(async () => (await waitForVisible(driver, `aside nav a[href="${nav.to}"]`)).getAttribute('class'))
        assert(cls.includes('bg-blue-600'), `Missing active highlight: ${cls}`)
      },
    })
  }

  const quickSearchCases = [
    ['Select Options', 'Quick search dropdown offers Gene, Disease, and Drug', async () => {
      const txt = await getElementText(driver, 'header form select')
      assert(txt.includes('Gene') && txt.includes('Disease') && txt.includes('Drug'), `Got ${txt}`)
    }],
    ['Quick Search Placeholder', 'Header quick search input mentions EGFR, melanoma, gefitinib', async () => {
      const ph = await (await waitForVisible(driver, 'header form input[type="text"]')).getAttribute('placeholder')
      assert(ph.includes('EGFR') && ph.includes('melanoma') && ph.includes('gefitinib'), `Got ${ph}`)
    }],
    ['Blank Query No-Op', 'Submitting whitespace quick search does not change URL', async () => {
      const before = await driver.getUrl()
      await safeType(driver, 'header form input[type="text"]', '   ')
      await safeClick(driver, 'header form button[type="submit"]')
      assert((await driver.getUrl()) === before, 'Unexpected navigation')
    }],
    ['Quick Search Gene', 'Quick search Gene "EGFR" navigates to /genes?q=EGFR', async () => {
      const sel = await waitForVisible(driver, 'header form select')
      await sel.selectByAttribute('value', 'genes')
      await safeType(driver, 'header form input[type="text"]', 'EGFR')
      await safeClick(driver, 'header form button[type="submit"]')
      await waitForUrlIncludes(driver, '/genes?q=EGFR', 10000)
      await waitForNoSpinner(driver, 35000)
    }],
    ['Quick Input Clears', 'Quick search input resets cleanly after submission', async () => {
      assert((await getInputVal(driver, 'header form input[type="text"]')) === '', 'Did not reset')
    }],
    ['Quick Search Disease', 'Quick search Disease "melanoma" navigates to /diseases?q=melanoma', async () => {
      const sel = await waitForVisible(driver, 'header form select')
      await sel.selectByAttribute('value', 'diseases')
      await safeType(driver, 'header form input[type="text"]', 'melanoma')
      await safeClick(driver, 'header form button[type="submit"]')
      await waitForUrlIncludes(driver, '/diseases?q=melanoma', 10000)
      await waitForNoSpinner(driver, 35000)
    }],
    ['Quick Search Drug', 'Quick search Drug "gefitinib" navigates to /drugs?q=gefitinib', async () => {
      const sel = await waitForVisible(driver, 'header form select')
      await sel.selectByAttribute('value', 'drugs')
      await safeType(driver, 'header form input[type="text"]', 'gefitinib')
      await safeClick(driver, 'header form button[type="submit"]')
      await waitForUrlIncludes(driver, '/drugs?q=gefitinib', 10000)
      await waitForNoSpinner(driver, 35000)
    }],
    ['Header Profile Shortcut', 'Clicking researcher badge in header routes to /profile', async () => {
      await safeClick(driver, 'header a[href="/profile"]')
      await waitForUrlIncludes(driver, '/profile', 10000)
    }],
    ['Header Logout Label', 'Header Logout button rendered and visible', async () => {
      assert((await getElementText(driver, 'header > div:last-child button')).includes('Logout'), 'Logout missing')
    }],
  ]
  for (const [cat, name, fn] of quickSearchCases) {
    await runCase(driver, { moduleName: mod3, category: cat, name, expected: 'Verified', fn })
  }

  // ===========================================================================
  // MODULE 4: Biomedical Research Dashboard (28 Cases)
  // ===========================================================================
  const mod4 = 'M4: Biomedical Research Dashboard'
  await safeClick(driver, 'aside nav a[href="/"]')
  await waitForNoSpinner(driver, 25000)
  await waitForText(driver, 'Biomedical Research Dashboard')

  const dashBasic = [
    ['Dashboard Title', 'Displays Biomedical Research Dashboard H1', async () => assert((await getElementText(driver, 'h1')) === 'Biomedical Research Dashboard', 'Title mismatch')],
    ['Dashboard Subtitle', 'Displays live Neo4j and PostgreSQL metrics subtitle', async () => assert((await getBodyText(driver)).includes('Live counts calculated directly from Neo4j and PostgreSQL records'), 'Subtitle missing')],
    ['Neo4j Status Badge', 'Displays Neo4j connection status badge', async () => { const b = await getBodyText(driver); assert(b.includes('Neo4j Connected') || b.includes('Neo4j Offline'), 'Missing badge') }],
    ['Neo4j Live Connected', 'Live backend confirms Neo4j Connected badge', async () => assert((await getBodyText(driver)).includes('Neo4j Connected'), 'Neo4j should be connected')],
    ['Dashboard Refresh', 'Clicking Refresh reloads metrics without ErrorBanner', async () => { await safeClickButtonByText(driver, 'Refresh'); await waitForNoSpinner(driver, 20000); assert((await countVisible(driver, ERROR_BANNER_CSS)) === 0, 'ErrorBanner appeared') }],
    ['Dashboard Disclaimer', 'Displays Academic disclaimer notice on Dashboard', async () => assert((await getBodyText(driver)).includes('Academic research and educational exploration only'), 'Disclaimer missing')],
  ]
  for (const [cat, name, fn] of dashBasic) {
    await runCase(driver, { moduleName: mod4, category: cat, name, expected: 'Verified', fn })
  }

  for (const kpi of ['Total Genes Collected', 'Total Diseases Collected', 'Total Drugs Collected', 'Relationships Identified']) {
    await runCase(driver, {
      moduleName: mod4,
      category: 'KPI Card Label',
      name: `Displays KPI card "${kpi}"`,
      expected: kpi,
      fn: async () => assert((await getBodyText(driver)).includes(kpi), `Missing ${kpi}`),
    })
    await runCase(driver, {
      moduleName: mod4,
      category: 'KPI Metric Integrity',
      name: `KPI "${kpi}" renders valid integer value`,
      expected: 'Integer >= 0',
      fn: async () => {
        const val = await driver.execute((label) => {
          const ps = Array.from(document.querySelectorAll('section p'))
          const idx = ps.findIndex((p) => p.textContent.trim() === label)
          return idx >= 0 && ps[idx + 1] ? ps[idx + 1].textContent.trim() : null
        }, kpi)
        assert(val !== null && /^\d+$/.test(val), `Invalid metric ${kpi}: ${val}`)
        return `${kpi} = ${val}`
      },
    })
  }

  const dashSections = [
    ['Composition Heading', 'Displays Knowledge Graph Composition heading', async () => assert((await getBodyText(driver)).includes('Knowledge Graph Composition'), 'Missing heading')],
    ['Sample CSV Nodes', 'Shows Sample CSV nodes counter', async () => assert((await getBodyText(driver)).includes('Sample CSV nodes:'), 'Missing Sample CSV counter')],
    ['Live API Nodes', 'Shows Live API nodes counter', async () => assert((await getBodyText(driver)).includes('Live API nodes:'), 'Missing Live API counter')],
    ['Total Nodes Summary', 'Shows Total Nodes counter', async () => assert((await getBodyText(driver)).includes('Total Nodes:'), 'Missing Total Nodes counter')],
    ['Genes Bar', 'Shows Genes distribution breakdown', async () => { const t = await getBodyText(driver); assert(t.includes('Genes') || t.includes('No nodes stored'), 'Missing Genes bar') }],
    ['Diseases Bar', 'Shows Diseases distribution breakdown', async () => { const t = await getBodyText(driver); assert(t.includes('Diseases') || t.includes('No nodes stored'), 'Missing Diseases bar') }],
    ['Drugs Bar', 'Shows Drugs distribution breakdown', async () => { const t = await getBodyText(driver); assert(t.includes('Drugs') || t.includes('No nodes stored'), 'Missing Drugs bar') }],
    ['Most Searched Genes', 'Renders Most Searched Genes card', async () => assert((await getBodyText(driver)).includes('Most Searched Genes'), 'Missing section')],
    ['Most Searched Diseases', 'Renders Most Searched Diseases card', async () => assert((await getBodyText(driver)).includes('Most Searched Diseases'), 'Missing section')],
    ['Most Searched Drugs', 'Renders Most Searched Drugs card', async () => assert((await getBodyText(driver)).includes('Most Searched Drugs'), 'Missing section')],
    ['Recent Searches Feed', 'Renders Recent Searches activity panel', async () => assert((await getBodyText(driver)).includes('Recent Searches'), 'Missing section')],
    ['Recent Graphs Feed', 'Renders Recently Explored Entities & Graphs feed', async () => assert((await getBodyText(driver)).includes('Recently Explored Entities & Graphs'), 'Missing section')],
    ['Tracked Search Entities', 'Dashboard displays quick-searched EGFR / melanoma / gefitinib history', async () => {
      const b = (await getBodyText(driver)).toLowerCase()
      assert(b.includes('egfr') || b.includes('melanoma') || b.includes('gefitinib'), 'Missing tracked searches')
    }],
    ['Frequency Links Interactive', 'Frequency entity links carry ?q= query routes', async () => {
      const links = await driver.$$('section a[href^="/genes?q="], section a[href^="/diseases?q="], section a[href^="/drugs?q="]')
      assert(links.length > 0, 'No frequency entity links')
      const href = await links[0].getAttribute('href')
      assert(href.includes('?q='), 'Invalid href')
      return href
    }],
  ]
  for (const [cat, name, fn] of dashSections) {
    await runCase(driver, { moduleName: mod4, category: cat, name, expected: 'Rendered cleanly', fn })
  }

  // ===========================================================================
  // MODULE 5: Gene Search & Annotation (/genes) (35 Cases)
  // ===========================================================================
  const mod5 = 'M5: Gene Search & Annotation'
  driver = await recycleDesktopSession(driver)
  await safeClick(driver, 'aside nav a[href="/genes"]')
  await waitForText(driver, 'Gene Search & Annotation')

  const geneStatic = [
    ['Gene Page H1', 'Displays Gene Search & Annotation H1', async () => assert((await getElementText(driver, 'h1')) === 'Gene Search & Annotation', 'H1 mismatch')],
    ['Gene Sources Subtitle', 'Subtitle mentions MyGene.info, Open Targets, and UniProt', async () => assert((await getBodyText(driver)).includes('MyGene.info, Open Targets, and UniProt'), 'Subtitle missing')],
    ['Gene Placeholder', 'Gene input shows EGFR & ENSG00000146648 placeholder', async () => { const ph = await (await waitForVisible(driver, 'main form input[type="text"]')).getAttribute('placeholder'); assert(ph.includes('EGFR') && ph.includes('ENSG00000146648'), `Got ${ph}`) }],
    ['Disabled Submit Empty', 'Search APIs button is disabled when gene input empty', async () => { await safeType(driver, 'main form input[type="text"]', ''); assert(!(await (await waitForVisible(driver, 'main form button[type="submit"]')).isEnabled()), 'Should be disabled') }],
  ]
  for (const [cat, name, fn] of geneStatic) {
    await runCase(driver, { moduleName: mod5, category: cat, name, expected: 'Verified', fn })
  }

  for (const chip of ['EGFR', 'BRCA1', 'TP53', 'BRAF', 'INSR']) {
    await runCase(driver, {
      moduleName: mod5,
      category: 'Gene Suggestion Chips',
      name: `Suggestion chip "${chip}" rendered on /genes`,
      expected: chip,
      fn: async () => {
        const ok = await driver.execute((c) => Array.from(document.querySelectorAll('main form button[type="button"]')).some((b) => b.textContent.trim() === c), chip)
        assert(ok, `Missing chip ${chip}`)
      },
    })
  }

  await runCase(driver, {
    moduleName: mod5,
    category: 'Live Chip Search',
    name: 'Clicking EGFR chip retrieves MyGene / Open Targets / UniProt details',
    input: 'EGFR',
    expected: 'EGFR detail panel displayed',
    fn: async () => {
      await safeClickButtonByText(driver, 'EGFR')
      await waitForNoSpinner(driver, 35000)
      await waitForVisible(driver, '.lg\\:col-span-7 h2', 35000)
      return await getElementText(driver, '.lg\\:col-span-7 h2')
    },
  })

  const egfrChecks = [
    ['Input Sync', 'Gene search input syncs to EGFR', async () => assert((await getInputVal(driver, 'main form input[type="text"]')) === 'EGFR', 'Sync mismatch')],
    ['Records Header', 'Displays Matching Records count', async () => assert((await getBodyText(driver)).includes('Matching Records ('), 'Missing count')],
    ['Detail Heading', 'Detail H2 matches EGFR', async () => assert((await getElementText(driver, '.lg\\:col-span-7 h2')) === 'EGFR', 'H2 mismatch')],
    ['Ensembl ID', 'Detail card renders ENSG00000146648 badge', async () => assert((await getElementText(driver, '.lg\\:col-span-7')).includes('ENSG00000146648'), 'Ensembl missing')],
    ['Species Metadata', 'Displays Homo sapiens organism metadata', async () => assert((await getElementText(driver, '.lg\\:col-span-7')).includes('Homo sapiens'), 'Organism missing')],
    ['Cross-References', 'Displays UniProt or Entrez cross-reference ID', async () => { const t = await getElementText(driver, '.lg\\:col-span-7'); assert(t.includes('UniProt:') || t.includes('Entrez:'), 'Missing cross-ref') }],
    ['Neo4j Persisted Note', 'Shows Neo4j graph persistence message', async () => assert((await getElementText(driver, '.lg\\:col-span-7')).includes('Neo4j'), 'Missing Neo4j note')],
    ['Sources Citation', 'Lists Sources biomedical API provenance', async () => assert((await getElementText(driver, '.lg\\:col-span-7')).includes('Sources:'), 'Missing Sources')],
    ['View in Graph Link', 'View in Graph links to /graph?type=Gene&id=ENSG00000146648', async () => { const href = await (await waitForVisible(driver, '.lg\\:col-span-7 a[href*="/graph?type=Gene"]')).getAttribute('href'); assert(href.includes('ENSG00000146648'), `Bad href ${href}`) }],
    ['Active Hit Border', 'Selected gene record displays blue left accent border', async () => assert((await countVisible(driver, '.lg\\:col-span-5 button.border-l-blue-600')) === 1, 'Missing active highlight')],
    ['Switch Hit Record', 'Selecting alternate gene record updates detail panel smoothly', async () => {
      await withStaleRetry(async () => {
        const hits = await clientHits(driver, '.lg\\:col-span-5 button')
        await hits[hits.length > 1 ? 1 : 0].click()
      })
      await waitForNoSpinner(driver, 35000)
      await waitForVisible(driver, '.lg\\:col-span-7 h2', 20000)
    }],
    ['Rich Content Length', 'Detail panel renders non-empty biomedical annotations', async () => assert((await getElementText(driver, '.lg\\:col-span-7')).length > 80, 'Too short')],
    ['Direct URL Query', 'Navigating directly to /genes?q=EGFR auto-populates EGFR', async () => {
      await driver.url(`${BASE_URL}/genes?q=EGFR`)
      await waitForNoSpinner(driver, 35000)
      await waitForVisible(driver, '.lg\\:col-span-7 h2', 35000)
      assert((await getElementText(driver, '.lg\\:col-span-7 h2')) === 'EGFR', 'URL param search failed')
    }],
  ]
  for (const [cat, name, fn] of egfrChecks) {
    await runCase(driver, { moduleName: mod5, category: cat, name, expected: 'Verified', fn })
  }

  for (const g of ['TP53', 'BRCA1', 'BRAF']) {
    await runCase(driver, {
      moduleName: mod5,
      category: 'Multi-Gene Live Search',
      name: `Searching gene "${g}" loads detail panel`,
      input: g,
      expected: `${g} detail rendered`,
      fn: async () => {
        await safeType(driver, 'main form input[type="text"]', g)
        await safeClick(driver, 'main form button[type="submit"]')
        await waitForNoSpinner(driver, 45000)
        await waitForVisible(driver, '.lg\\:col-span-7 h2', 45000)
        return await getElementText(driver, '.lg\\:col-span-7 h2')
      },
    })
    await runCase(driver, {
      moduleName: mod5,
      category: 'Multi-Gene Graph Link',
      name: `"${g}" detail renders valid View in Graph href`,
      expected: '/graph?type=Gene link present',
      fn: async () => await (await waitForVisible(driver, '.lg\\:col-span-7 a[href*="/graph?type=Gene"]')).getAttribute('href'),
    })
  }

  const geneNegativeAndJump = [
    ['Bogus Gene Empty State', 'Unknown query "ZZZNOTAGENE99999" renders No matching records found', async () => {
      await safeType(driver, 'main form input[type="text"]', 'ZZZNOTAGENE99999')
      await safeClick(driver, 'main form button[type="submit"]')
      await waitForNoSpinner(driver, 35000)
      await waitForText(driver, 'No matching records found')
    }],
    ['Bogus Gene Cleanliness', 'Empty gene lookup triggers zero ErrorBanners', async () => assert((await countVisible(driver, ERROR_BANNER_CSS)) === 0, 'Unexpected ErrorBanner')],
    ['Gene Recovery Search', 'Re-searching EGFR restores full detail panel', async () => {
      await safeType(driver, 'main form input[type="text"]', 'EGFR')
      await safeClick(driver, 'main form button[type="submit"]')
      await waitForNoSpinner(driver, 35000)
      await waitForVisible(driver, '.lg\\:col-span-7 h2', 35000)
    }],
    ['Jump To Graph', 'Clicking View in Graph navigates to /graph?type=Gene subgraph', async () => {
      await safeClick(driver, '.lg\\:col-span-7 a[href*="/graph?type=Gene"]')
      await waitForUrlIncludes(driver, '/graph?type=Gene', 15000)
      await waitForNoSpinner(driver, 25000)
    }],
    ['Subgraph Gene Context', 'Graph context displays focused Gene: label', async () => {
      await waitForText(driver, 'Interactive Knowledge Graph')
      assert((await getBodyText(driver)).includes('Gene:'), 'Missing Gene context')
    }],
    ['Return To Genes', 'Sidebar returns cleanly to /genes', async () => {
      await safeClick(driver, 'aside nav a[href="/genes"]')
      await waitForText(driver, 'Gene Search & Annotation')
    }],
  ]
  for (const [cat, name, fn] of geneNegativeAndJump) {
    await runCase(driver, { moduleName: mod5, category: cat, name, expected: 'Verified', fn })
  }

  // ===========================================================================
  // MODULE 6: Disease Search & Evidence (/diseases) (32 Cases)
  // ===========================================================================
  const mod6 = 'M6: Disease Search & Evidence'
  await safeClick(driver, 'aside nav a[href="/diseases"]')
  await waitForText(driver, 'Disease Search & Evidence')

  const diseaseStatic = [
    ['Disease Page H1', 'Displays Disease Search & Evidence H1', async () => assert((await getElementText(driver, 'h1')) === 'Disease Search & Evidence', 'H1 mismatch')],
    ['Disease Subtitle', 'Subtitle mentions Open Targets Platform', async () => assert((await getBodyText(driver)).includes('Open Targets Platform'), 'Subtitle missing')],
    ['Disease Placeholder', 'Disease input placeholder cites lung carcinoma and MONDO_0005138', async () => { const ph = await (await waitForVisible(driver, 'main form input[type="text"]')).getAttribute('placeholder'); assert(ph.includes('lung carcinoma') && ph.includes('MONDO_0005138'), `Got ${ph}`) }],
    ['Disabled Submit Empty', 'Search APIs button is disabled when disease input blank', async () => { await safeType(driver, 'main form input[type="text"]', ''); assert(!(await (await waitForVisible(driver, 'main form button[type="submit"]')).isEnabled()), 'Should be disabled') }],
  ]
  for (const [cat, name, fn] of diseaseStatic) {
    await runCase(driver, { moduleName: mod6, category: cat, name, expected: 'Verified', fn })
  }

  for (const chip of ['lung carcinoma', 'breast carcinoma', 'melanoma', 'type 2 diabetes']) {
    await runCase(driver, {
      moduleName: mod6,
      category: 'Disease Suggestion Chips',
      name: `Suggestion chip "${chip}" rendered on /diseases`,
      expected: chip,
      fn: async () => assert(await driver.execute((c) => Array.from(document.querySelectorAll('main form button[type="button"]')).some((b) => b.textContent.trim() === c), chip), `Missing ${chip}`),
    })
  }

  await runCase(driver, {
    moduleName: mod6,
    category: 'Live Disease Chip',
    name: 'Clicking "lung carcinoma" chip loads Open Targets evidence',
    input: 'lung carcinoma',
    expected: 'Disease detail panel rendered',
    fn: async () => {
      await safeClickButtonByText(driver, 'lung carcinoma')
      await waitForNoSpinner(driver, 35000)
      await waitForVisible(driver, '.lg\\:col-span-7 h2', 35000)
      return await getElementText(driver, '.lg\\:col-span-7 h2')
    },
  })

  const diseaseDetailChecks = [
    ['Input Sync', 'Disease input syncs to "lung carcinoma"', async () => assert((await getInputVal(driver, 'main form input[type="text"]')) === 'lung carcinoma', 'Sync mismatch')],
    ['Records Header', 'Displays Matching Records count', async () => assert((await getBodyText(driver)).includes('Matching Records ('), 'Missing count')],
    ['Ontology Metadata', 'Detail shows ID: and Ontology: identifiers', async () => { const t = await getElementText(driver, '.lg\\:col-span-7'); assert(t.includes('ID:') && t.includes('Ontology:'), 'Ontology missing') }],
    ['Neo4j Persisted', 'Displays Neo4j persistence message', async () => assert((await getElementText(driver, '.lg\\:col-span-7')).includes('Neo4j'), 'Missing Neo4j note')],
    ['Source Attribution', 'Cites Open Targets Platform provenance', async () => assert((await getElementText(driver, '.lg\\:col-span-7')).includes('Open Targets Platform'), 'Missing Open Targets')],
    ['Disease Graph Link', 'View in Graph links to /graph?type=Disease', async () => { const href = await (await waitForVisible(driver, '.lg\\:col-span-7 a[href*="/graph?type=Disease"]')).getAttribute('href'); assert(href.includes('type=Disease'), `Bad href ${href}`) }],
    ['Active Rose Border', 'Selected disease record shows rose left accent border', async () => assert((await countVisible(driver, '.lg\\:col-span-5 button.border-l-rose-500')) === 1, 'Missing active highlight')],
    ['Switch Disease Record', 'Selecting alternate disease record updates detail card', async () => {
      await withStaleRetry(async () => {
        const hits = await clientHits(driver, '.lg\\:col-span-5 button')
        await hits[hits.length > 1 ? 1 : 0].click()
      })
      await waitForNoSpinner(driver, 35000)
      await waitForVisible(driver, '.lg\\:col-span-7 h2', 25000)
    }],
    ['Reselect Primary Hit', 'Reselecting primary record restores details', async () => {
      await withStaleRetry(async () => {
        const hits = await clientHits(driver, '.lg\\:col-span-5 button')
        await hits[0].click()
      })
      await waitForNoSpinner(driver, 35000)
      await waitForVisible(driver, '.lg\\:col-span-7 h2', 25000)
    }],
    ['Disease Graph Jump', 'View in Graph opens disease subgraph cleanly and returns', async () => {
      await safeClick(driver, '.lg\\:col-span-7 a[href*="/graph?type=Disease"]')
      await waitForUrlIncludes(driver, '/graph?type=Disease', 15000)
      await waitForNoSpinner(driver, 25000)
      await safeClick(driver, 'aside nav a[href="/diseases"]')
      await waitForText(driver, 'Disease Search & Evidence')
    }],
    ['Direct URL ?q=melanoma', 'Direct URL /diseases?q=melanoma auto-loads melanoma details', async () => {
      await driver.url(`${BASE_URL}/diseases?q=melanoma`)
      await waitForNoSpinner(driver, 35000)
      await waitForVisible(driver, '.lg\\:col-span-7 h2', 35000)
    }],
    ['Ontology ID Lookup', 'Searching MONDO_0005138 resolves lung carcinoma record', async () => {
      await safeType(driver, 'main form input[type="text"]', 'MONDO_0005138')
      await safeClick(driver, 'main form button[type="submit"]')
      await waitForNoSpinner(driver, 35000)
      await waitForVisible(driver, '.lg\\:col-span-7 h2', 35000)
    }],
    ['Rich Content Length', 'Disease detail card renders substantive annotations', async () => assert((await getElementText(driver, '.lg\\:col-span-7')).length > 80, 'Detail too short')],
  ]
  for (const [cat, name, fn] of diseaseDetailChecks) {
    await runCase(driver, { moduleName: mod6, category: cat, name, expected: 'Verified', fn })
  }

  for (const dis of ['melanoma', 'type 2 diabetes', 'breast carcinoma']) {
    await runCase(driver, {
      moduleName: mod6,
      category: 'Multi-Disease Search',
      name: `Searching disease "${dis}" loads results and detail view`,
      input: dis,
      expected: 'Detail panel populated',
      fn: async () => {
        await safeType(driver, 'main form input[type="text"]', dis)
        await safeClick(driver, 'main form button[type="submit"]')
        await waitForNoSpinner(driver, 45000)
        await waitForVisible(driver, '.lg\\:col-span-7 h2', 45000)
        return await getElementText(driver, '.lg\\:col-span-7 h2')
      },
    })
    await runCase(driver, {
      moduleName: mod6,
      category: 'Multi-Disease Graph Link',
      name: `"${dis}" detail includes View in Graph link`,
      expected: 'Graph link present',
      fn: async () => await (await waitForVisible(driver, '.lg\\:col-span-7 a[href*="/graph?type=Disease"]')).getAttribute('href'),
    })
  }

  const disNegative = [
    ['Bogus Disease Query', 'Searching bogus "XYZ_FAKE_DISEASE_999" shows No matching records found', async () => {
      await safeType(driver, 'main form input[type="text"]', 'XYZ_FAKE_DISEASE_999')
      await safeClick(driver, 'main form button[type="submit"]')
      await waitForNoSpinner(driver, 35000)
      await waitForText(driver, 'No matching records found')
    }],
    ['Bogus Disease Cleanliness', 'Empty disease search triggers zero ErrorBanners', async () => assert((await countVisible(driver, ERROR_BANNER_CSS)) === 0, 'Unexpected ErrorBanner')],
    ['Ontology Guidance Text', 'Empty state advises valid MONDO/EFO ID format', async () => assert((await getBodyText(driver)).includes('MONDO/EFO ID'), 'Missing guidance')],
    ['Disease Recovery Search', 'Re-searching "lung carcinoma" restores detail panel', async () => {
      await safeType(driver, 'main form input[type="text"]', 'lung carcinoma')
      await safeClick(driver, 'main form button[type="submit"]')
      await waitForNoSpinner(driver, 35000)
      await waitForVisible(driver, '.lg\\:col-span-7 h2', 35000)
    }],
  ]
  for (const [cat, name, fn] of disNegative) {
    await runCase(driver, { moduleName: mod6, category: cat, name, expected: 'Verified', fn })
  }

  // ===========================================================================
  // MODULE 7: Drug & Bioactivity Search (/drugs) (35 Cases)
  // ===========================================================================
  const mod7 = 'M7: Drug & Bioactivity Search'
  driver = await recycleDesktopSession(driver)
  await safeClick(driver, 'aside nav a[href="/drugs"]')
  await waitForText(driver, 'Drug & Bioactivity Search')

  const drugStatic = [
    ['Drug Page H1', 'Displays Drug & Bioactivity Search H1', async () => assert((await getElementText(driver, 'h1')) === 'Drug & Bioactivity Search', 'H1 mismatch')],
    ['Drug Subtitle', 'Subtitle mentions ChEMBL and Open Targets Platform', async () => assert((await getBodyText(driver)).includes('ChEMBL and Open Targets Platform'), 'Subtitle missing')],
    ['Drug Placeholder', 'Drug input placeholder mentions gefitinib and CHEMBL939', async () => { const ph = await (await waitForVisible(driver, 'main form input[type="text"]')).getAttribute('placeholder'); assert(ph.includes('gefitinib') && ph.includes('CHEMBL939'), `Got ${ph}`) }],
    ['Disabled Submit Empty', 'Search APIs button is disabled when drug input empty', async () => { await safeType(driver, 'main form input[type="text"]', ''); assert(!(await (await waitForVisible(driver, 'main form button[type="submit"]')).isEnabled()), 'Should be disabled') }],
  ]
  for (const [cat, name, fn] of drugStatic) {
    await runCase(driver, { moduleName: mod7, category: cat, name, expected: 'Verified', fn })
  }

  for (const chip of ['gefitinib', 'olaparib', 'vemurafenib', 'metformin']) {
    await runCase(driver, {
      moduleName: mod7,
      category: 'Drug Suggestion Chips',
      name: `Suggestion chip "${chip}" rendered on /drugs`,
      expected: chip,
      fn: async () => assert(await driver.execute((c) => Array.from(document.querySelectorAll('main form button[type="button"]')).some((b) => b.textContent.trim() === c), chip), `Missing ${chip}`),
    })
  }

  await runCase(driver, {
    moduleName: mod7,
    category: 'Live Drug Chip',
    name: 'Clicking "gefitinib" chip resolves ChEMBL & Open Targets details',
    input: 'gefitinib',
    expected: 'GEFITINIB / CHEMBL939 detail panel',
    fn: async () => {
      await safeClickButtonByText(driver, 'gefitinib')
      await waitForNoSpinner(driver, 45000)
      await waitForVisible(driver, '.lg\\:col-span-7 h2', 35000)
      return await getElementText(driver, '.lg\\:col-span-7 h2')
    },
  })

  const drugDetailChecks = [
    ['Input Sync', 'Drug input syncs to "gefitinib"', async () => assert((await getInputVal(driver, 'main form input[type="text"]')) === 'gefitinib', 'Sync mismatch')],
    ['Records Header', 'Displays Matching Records count', async () => assert((await getBodyText(driver)).includes('Matching Records ('), 'Missing count')],
    ['CHEMBL939 Badge', 'Detail card shows CHEMBL939 identifier', async () => assert((await getElementText(driver, '.lg\\:col-span-7')).includes('CHEMBL939'), 'CHEMBL939 missing')],
    ['Approved Pill', 'Detail card shows Approved medicine pill', async () => assert((await getElementText(driver, '.lg\\:col-span-7')).toLowerCase().includes('approved'), 'Missing approved status')],
    ['Clinical Stage Badge', 'Hit list shows APPROVAL clinical stage badge', async () => assert((await getElementText(driver, '.lg\\:col-span-5')).includes('APPROVAL'), 'APPROVAL missing')],
    ['Neo4j Persisted', 'Detail displays Neo4j persistence note', async () => assert((await getElementText(driver, '.lg\\:col-span-7')).includes('Neo4j'), 'Missing Neo4j note')],
    ['ChEMBL / Open Targets Citation', 'Sources list ChEMBL or Open Targets', async () => { const t = await getElementText(driver, '.lg\\:col-span-7'); assert(t.includes('ChEMBL') || t.includes('Open Targets'), 'Source missing') }],
    ['View in Graph Link', 'View in Graph links to /graph?type=Drug&id=CHEMBL939', async () => { const href = await (await waitForVisible(driver, '.lg\\:col-span-7 a[href*="/graph?type=Drug"]')).getAttribute('href'); assert(href.includes('CHEMBL939'), `Bad href ${href}`) }],
    ['Active Emerald Highlight', 'Selected compound shows emerald left accent border', async () => assert((await countVisible(driver, '.lg\\:col-span-5 button.border-l-emerald-600')) === 1, 'Missing active highlight')],
    ['Switch Compound Record', 'Selecting alternate drug record updates cleanly', async () => {
      await withStaleRetry(async () => {
        const hits = await clientHits(driver, '.lg\\:col-span-5 button')
        await hits[hits.length > 1 ? 1 : 0].click()
      })
      await waitForNoSpinner(driver, 35000)
      await waitForVisible(driver, '.lg\\:col-span-7 h2', 25000)
    }],
    ['Reselect Primary Drug', 'Reselecting Gefitinib record restores detail card', async () => {
      await withStaleRetry(async () => {
        const hits = await clientHits(driver, '.lg\\:col-span-5 button')
        await hits[0].click()
      })
      await waitForNoSpinner(driver, 35000)
      await waitForVisible(driver, '.lg\\:col-span-7 h2', 25000)
    }],
    ['Direct CHEMBL939 Lookup', 'Searching direct ChEMBL ID "CHEMBL939" resolves Gefitinib', async () => {
      await safeType(driver, 'main form input[type="text"]', 'CHEMBL939')
      await safeClick(driver, 'main form button[type="submit"]')
      await waitForNoSpinner(driver, 35000)
      await waitForVisible(driver, '.lg\\:col-span-7 h2', 35000)
    }],
    ['Direct URL ?q=olaparib', 'Direct URL /drugs?q=olaparib loads Olaparib details', async () => {
      await driver.url(`${BASE_URL}/drugs?q=olaparib`)
      await waitForNoSpinner(driver, 35000)
      await waitForVisible(driver, '.lg\\:col-span-7 h2', 35000)
    }],
    ['Drug Graph Jump', 'Clicking View in Graph opens drug subgraph cleanly and returns', async () => {
      await safeClick(driver, '.lg\\:col-span-7 a[href*="/graph?type=Drug"]')
      await waitForUrlIncludes(driver, '/graph?type=Drug', 15000)
      await waitForNoSpinner(driver, 25000)
      await safeClick(driver, 'aside nav a[href="/drugs"]')
      await waitForText(driver, 'Drug & Bioactivity Search')
    }],
  ]
  for (const [cat, name, fn] of drugDetailChecks) {
    await runCase(driver, { moduleName: mod7, category: cat, name, expected: 'Verified', fn })
  }

  for (const dr of ['olaparib', 'vemurafenib', 'metformin']) {
    await runCase(driver, {
      moduleName: mod7,
      category: 'Multi-Drug Search',
      name: `Searching drug "${dr}" renders compound metadata and targets`,
      input: dr,
      expected: 'Detail panel populated',
      fn: async () => {
        await safeType(driver, 'main form input[type="text"]', dr)
        await safeClick(driver, 'main form button[type="submit"]')
        await waitForNoSpinner(driver, 45000)
        await waitForVisible(driver, '.lg\\:col-span-7 h2', 45000)
        return await getElementText(driver, '.lg\\:col-span-7 h2')
      },
    })
    await runCase(driver, {
      moduleName: mod7,
      category: 'Multi-Drug Graph Link',
      name: `"${dr}" renders View in Graph link`,
      expected: 'Graph link present',
      fn: async () => await (await waitForVisible(driver, '.lg\\:col-span-7 a[href*="/graph?type=Drug"]')).getAttribute('href'),
    })
    await runCase(driver, {
      moduleName: mod7,
      category: 'Multi-Drug Sources',
      name: `"${dr}" detail panel includes Sources provenance`,
      expected: 'Sources visible',
      fn: async () => assert((await getElementText(driver, '.lg\\:col-span-7')).includes('Sources:'), 'Missing Sources'),
    })
  }

  const drugNegative = [
    ['Bogus Compound', 'Searching "FAKECOMPOUND99999" shows No matching records found', async () => {
      await safeType(driver, 'main form input[type="text"]', 'FAKECOMPOUND99999')
      await safeClick(driver, 'main form button[type="submit"]')
      await waitForNoSpinner(driver, 35000)
      await waitForText(driver, 'No matching records found')
    }],
    ['Bogus Cleanliness', 'Zero ErrorBanners shown for unknown drug search', async () => assert((await countVisible(driver, ERROR_BANNER_CSS)) === 0, 'Unexpected ErrorBanner')],
    ['Compound Recovery', 'Re-searching "gefitinib" restores Gefitinib detail panel', async () => {
      await safeType(driver, 'main form input[type="text"]', 'gefitinib')
      await safeClick(driver, 'main form button[type="submit"]')
      await waitForNoSpinner(driver, 35000)
      await waitForVisible(driver, '.lg\\:col-span-7 h2', 35000)
    }],
  ]
  for (const [cat, name, fn] of drugNegative) {
    await runCase(driver, { moduleName: mod7, category: cat, name, expected: 'Verified', fn })
  }

  // ===========================================================================
  // MODULE 8: Interactive Knowledge Graph (/graph) (36 Cases)
  // ===========================================================================
  const mod8 = 'M8: Interactive Knowledge Graph'
  await safeClick(driver, 'aside nav a[href="/graph"]')
  await waitForNoSpinner(driver, 30000)
  await waitForText(driver, 'Interactive Knowledge Graph')

  // Seed sample if needed
  const seedBtns = await driver.$$('button')
  for (const b of seedBtns) {
    if ((await b.isDisplayed()) && (await b.getText()).includes('Load Sample CSV Dataset')) {
      await b.click()
      await waitForNoSpinner(driver, 35000)
      break
    }
  }

  const graphChecks = [
    ['Graph H1', 'Displays Interactive Knowledge Graph heading', async () => assert((await getElementText(driver, 'h1')) === 'Interactive Knowledge Graph', 'H1 mismatch')],
    ['Zoom In Button', 'Zoom In toolbar button clicks cleanly', async () => await safeClick(driver, 'button[title="Zoom In"]')],
    ['Zoom Out Button', 'Zoom Out toolbar button clicks cleanly', async () => await safeClick(driver, 'button[title="Zoom Out"]')],
    ['Reset Button', 'Reset view button clicks cleanly', async () => await safeClickButtonByText(driver, 'Reset')],
    ['Export PNG Enabled', 'Export PNG toolbar button enabled', async () => assert(await driver.execute(() => { const b = Array.from(document.querySelectorAll('button')).find((x) => x.textContent.includes('Export PNG')); return Boolean(b && !b.disabled) }), 'Export PNG disabled')],
    ['Export JSON Enabled', 'Export JSON toolbar button enabled', async () => assert(await driver.execute(() => { const b = Array.from(document.querySelectorAll('button')).find((x) => x.textContent.includes('Export JSON')); return Boolean(b && !b.disabled) }), 'Export JSON disabled')],
    ['AI Summary Enabled', 'AI Summary toolbar button enabled', async () => assert(await driver.execute(() => { const b = Array.from(document.querySelectorAll('button')).find((x) => x.textContent.includes('AI Summary')); return Boolean(b && !b.disabled) }), 'AI Summary disabled')],
    ['Cytoscape Canvas', 'Cytoscape <canvas> renders with positive dimensions', async () => {
      await driver.waitUntil(
        () => driver.execute(() => { const c = document.querySelector('canvas'); return Boolean(c && c.getBoundingClientRect().width > 100 && c.getBoundingClientRect().height > 150) }),
        { timeout: 15000 }
      )
    }],
    ['Counter Footer', 'Displays "Showing X nodes & Y directed relationships from Neo4j"', async () => assert(/Showing\s+\d+\s+nodes\s+&\s+\d+\s+directed relationships from Neo4j/.test(await getBodyText(driver)), 'Counter footer missing')],
    ['Tip Footer', 'Displays Double-click a node to expand hint', async () => assert((await getBodyText(driver)).includes('Double-click a node to expand'), 'Tip footer missing')],
    ['Neo4j Search Placeholder', 'Focus Neo4j node input displays EGFR placeholder', async () => assert((await (await waitForVisible(driver, 'input[placeholder*="Focus Neo4j node"]')).getAttribute('placeholder')).includes('EGFR'), 'Bad placeholder')],
    ['Find EGFR in Neo4j', 'Searching "EGFR" renders "Gene: EGFR" chip', async () => { await safeType(driver, 'input[placeholder*="Focus Neo4j node"]', 'EGFR'); await safeClickButtonByText(driver, 'Find in Neo4j'); await waitForText(driver, 'Gene: EGFR', 15000) }],
    ['Open EGFR Subgraph', 'Clicking "Gene: EGFR" focuses subgraph URL', async () => { await safeClickButtonByText(driver, 'Gene: EGFR'); await waitForUrlIncludes(driver, 'type=Gene', 15000); await waitForNoSpinner(driver, 25000) }],
    ['Inspector Gene Pill', 'Inspector displays Gene & EGFR identity', async () => { const t = await getElementText(driver, '.lg\\:col-span-4'); assert(t.includes('Gene') && t.includes('EGFR'), `Got ${t}`) }],
    ['Inspector Entity ID', 'Inspector shows ENSG00000146648', async () => assert((await getElementText(driver, '.lg\\:col-span-4')).includes('ENSG00000146648'), 'Missing ENSG ID')],
    ['Inspector Provenance', 'Inspector displays sample_csv or live_api origin pill', async () => { const t = await getElementText(driver, '.lg\\:col-span-4'); assert(t.includes('sample_csv') || t.includes('live_api'), 'Missing origin') }],
    ['Inspector Properties', 'Inspector displays >= 2 <dl> property definitions', async () => assert((await driver.$$('.lg\\:col-span-4 dl dt')).length >= 2, 'Missing properties')],
    ['Expand Neighbors', 'Clicking Expand expands 1-hop subgraph neighbors', async () => { await safeClickButtonByText(driver, 'Expand Neighbors from Neo4j'); await waitForText(driver, 'Expanded Gene:', 25000) }],
    ['Show Full Overview', 'Clicking Show Full Overview restores network overview', async () => { await safeClickButtonByText(driver, 'Show Full Overview'); await waitForNoSpinner(driver, 25000); assert(!(await driver.getUrl()).includes('?type='), 'URL still filtered') }],
    ['Unknown Node Banner', 'Unknown Neo4j search triggers dismissible ErrorBanner', async () => { await safeType(driver, 'input[placeholder*="Focus Neo4j node"]', 'ZZZUNKNOWN9999'); await safeClickButtonByText(driver, 'Find in Neo4j'); await waitForVisible(driver, ERROR_BANNER_CSS, 10000); await safeClickButtonByText(driver, 'Dismiss') }],
  ]
  for (const [cat, name, fn] of graphChecks) {
    await runCase(driver, { moduleName: mod8, category: cat, name, expected: 'Verified', fn })
  }

  for (const lbl of ['Genes (Blue)', 'Diseases (Red)', 'Drugs (Green)', 'ASSOCIATED_WITH', 'TARGETS', 'INDICATED_FOR']) {
    await runCase(driver, {
      moduleName: mod8,
      category: 'Filter Off',
      name: `Unchecking "${lbl}" filter updates checkbox to unchecked`,
      expected: 'Unchecked',
      fn: async () => {
        const res = await driver.execute((text) => {
          const l = Array.from(document.querySelectorAll('label')).find((x) => x.textContent.includes(text))
          const cb = l ? l.querySelector('input[type="checkbox"]') : null
          if (!cb) return null
          if (cb.checked) cb.click()
          return !cb.checked
        }, lbl)
        assert(res === true, `Failed unchecking ${lbl}`)
      },
    })
    await runCase(driver, {
      moduleName: mod8,
      category: 'Filter On',
      name: `Re-checking "${lbl}" restores checked state`,
      expected: 'Checked',
      fn: async () => {
        const res = await driver.execute((text) => {
          const l = Array.from(document.querySelectorAll('label')).find((x) => x.textContent.includes(text))
          const cb = l ? l.querySelector('input[type="checkbox"]') : null
          if (!cb) return null
          if (!cb.checked) cb.click()
          return cb.checked
        }, lbl)
        assert(res === true, `Failed re-checking ${lbl}`)
      },
    })
  }

  const graphSummaryExport = [
    ['Displayed AI Summary', 'AI Summary generates purple graph summary box', async () => { await safeClickButtonByText(driver, 'AI Summary'); await waitForText(driver, 'AI Summary of Displayed Graph', 25000) }],
    ['Hide AI Summary', 'Clicking Hide collapses displayed-graph summary card', async () => { await safeClickButtonByText(driver, 'Hide'); await driver.waitUntil(async () => !(await getBodyText(driver)).includes('AI Summary of Displayed Graph'), { timeout: 5000 }) }],
    ['Reset All Filters', 'Reset restores all unchecked filters cleanly', async () => {
      await driver.execute(() => { const cb = document.querySelector('label input[type="checkbox"]'); if (cb && cb.checked) cb.click() })
      await safeClickButtonByText(driver, 'Reset')
      assert(await driver.execute(() => Array.from(document.querySelectorAll('label input[type="checkbox"]')).every((c) => c.checked)), 'Filters not restored')
    }],
    ['Graph Export Buttons', 'Export JSON & Export PNG execute without ErrorBanners', async () => {
      await safeClickButtonByText(driver, 'Export JSON')
      await safeClickButtonByText(driver, 'Export PNG')
      assert((await countVisible(driver, ERROR_BANNER_CSS)) === 0, 'Export error banner')
    }],
  ]
  for (const [cat, name, fn] of graphSummaryExport) {
    await runCase(driver, { moduleName: mod8, category: cat, name, expected: 'Verified', fn })
  }

  // ===========================================================================
  // MODULE 9: AI Knowledge Graph Analysis (/ai) (24 Cases)
  // ===========================================================================
  const mod9 = 'M9: AI Knowledge Graph Analysis'
  driver = await recycleDesktopSession(driver)
  await safeClick(driver, 'aside nav a[href="/ai"]')
  await waitForText(driver, 'AI Knowledge Graph Analysis')

  const aiSetupCases = [
    ['AI H1', 'Displays AI Knowledge Graph Analysis H1', async () => assert((await getElementText(driver, 'h1')) === 'AI Knowledge Graph Analysis', 'H1 mismatch')],
    ['AI Empty State', 'Displays initial prompt guidance card', async () => assert((await getBodyText(driver)).includes('Ask a question or summarize your graph'), 'Empty state missing')],
    ['Min Length Validation', 'Ask AI button disabled for <3 characters', async () => { await safeType(driver, 'main form input[type="text"]', 'hi'); assert(!(await (await waitForVisible(driver, 'main form button[type="submit"]')).isEnabled()), 'Should be disabled') }],
    ['Summarize Button Ready', 'Summarize Neo4j Graph button enabled', async () => assert(await driver.execute(() => { const b = Array.from(document.querySelectorAll('button')).find((x) => x.textContent.includes('Summarize Neo4j Graph')); return Boolean(b && !b.disabled) }), 'Disabled')],
  ]
  for (const [cat, name, fn] of aiSetupCases) {
    await runCase(driver, { moduleName: mod9, category: cat, name, expected: 'Verified', fn })
  }

  const aiPrompts = [
    'What diseases are associated with EGFR?',
    'Which drugs target EGFR?',
    'Explain the relationship between BRCA1 and breast carcinoma.',
    'Show genes associated with diabetes.',
    'Which diseases are connected to TP53?',
    'Explain the drug-gene-disease network for BRAF and Vemurafenib.',
  ]
  for (const p of aiPrompts) {
    await runCase(driver, {
      moduleName: mod9,
      category: 'Prompt Chips',
      name: `Prompt chip rendered: "${p.slice(0, 42)}..."`,
      expected: 'Chip present',
      fn: async () => assert(await driver.execute((txt) => Array.from(document.querySelectorAll('main form button[type="button"]')).some((b) => b.textContent.trim() === txt), p), `Missing chip ${p}`),
    })
  }

  const aiLiveCases = [
    ['Ask Question Submit', 'Manual question yields Evidence-Grounded Answer', async () => { await safeType(driver, 'main form input[type="text"]', 'What diseases are associated with EGFR?'); await safeClick(driver, 'main form button[type="submit"]'); await waitForNoSpinner(driver, 30000); await waitForText(driver, 'Evidence-Grounded Answer', 25000) }],
    ['Intent Display', 'Answer renders Intent classification label', async () => assert((await getBodyText(driver)).includes('Intent:'), 'Intent missing')],
    ['Extracted Terms', 'Answer displays Extracted terms including EGFR', async () => { const b = await getBodyText(driver); assert(b.includes('Extracted terms:') && b.includes('EGFR'), 'Extracted terms missing') }],
    ['Evidence Edge Records', 'Retrieved Supporting Evidence displays Neo4j edges', async () => { const b = await getBodyText(driver); assert(b.toLowerCase().includes('retrieved supporting evidence (') && (b.includes('ASSOCIATED_WITH') || b.includes('TARGETS')), 'Evidence missing') }],
    ['External Ref Links', 'Evidence items expose external target=_blank reference links', async () => assert((await driver.$$('section a[target="_blank"]')).length > 0, 'Missing reference URLs')],
    ['AI Safety Notice', 'Answer displays non-clinical academic disclaimer', async () => assert((await getBodyText(driver)).includes('not clinical advice'), 'Disclaimer missing')],
    ['Prompt Chip Click', 'Clicking "Which drugs target EGFR?" executes live QA', async () => { await safeClickButtonByText(driver, 'Which drugs target EGFR?'); await waitForNoSpinner(driver, 30000); await waitForText(driver, 'Evidence-Grounded Answer', 25000); const b = await getBodyText(driver); assert(b.includes('TARGETS') || b.includes('Gefitinib'), 'Expected TARGETS evidence') }],
    ['Honest No-Evidence Fallback', 'Unknown node reports 0 supporting Neo4j records honestly', async () => { await safeType(driver, 'main form input[type="text"]', 'Explain relationships for ZZZFAKENODE999'); await safeClick(driver, 'main form button[type="submit"]'); await waitForNoSpinner(driver, 30000); await waitForText(driver, 'Retrieved Supporting Evidence (0)', 25000); assert((await getBodyText(driver)).includes('No relationship records were retrieved from Neo4j'), 'Missing honest fallback') }],
    ['Summarize Graph Trigger', 'Summarize Neo4j Graph opens summary report card', async () => { await safeClickButtonByText(driver, 'Summarize Neo4j Graph'); await waitForNoSpinner(driver, 30000); await waitForText(driver, 'Knowledge Graph Summary', 25000) }],
    ['Summary Mode Badge', 'Knowledge Graph Summary displays execution Mode', async () => assert((await getBodyText(driver)).includes('Mode:'), 'Missing Mode')],
    ['Summary Node Card', 'Summary displays Nodes in Graph metric', async () => assert((await getBodyText(driver)).includes('Nodes in Graph'), 'Missing Nodes in Graph')],
    ['Summary Edge Card', 'Summary displays Relationships metric', async () => assert((await getBodyText(driver)).includes('Relationships'), 'Missing Relationships')],
    ['Summary Top Hubs', 'Summary displays Top Hub Entities section', async () => assert((await getBodyText(driver)).includes('Top Hub Entities'), 'Missing Top Hub Entities')],
    ['AI Zero Errors', 'All AI operations finished with zero ErrorBanners', async () => assert((await countVisible(driver, ERROR_BANNER_CSS)) === 0, 'ErrorBanner detected')],
  ]
  for (const [cat, name, fn] of aiLiveCases) {
    await runCase(driver, { moduleName: mod9, category: cat, name, expected: 'Verified', fn })
  }

  // ===========================================================================
  // MODULE 10: Research Reports & Exports (/reports) (26 Cases)
  // ===========================================================================
  const mod10 = 'M10: Reports & Exports'
  await safeClick(driver, 'aside nav a[href="/reports"]')
  await waitForNoSpinner(driver, 25000)
  await waitForText(driver, 'Research Reports & Exports')

  const reportsCases = [
    ['Reports H1', 'Displays Research Reports & Exports H1', async () => assert((await getElementText(driver, 'h1')) === 'Research Reports & Exports', 'H1 mismatch')],
    ['Form Section Header', 'Displays Generate New Report section', async () => assert((await getBodyText(driver)).includes('Generate New Report'), 'Missing form header')],
    ['Report Title Field', 'Report title input visible', async () => { await waitForVisible(driver, 'input[placeholder="Report title (optional)"]') }],
    ['Search Query Field', 'Search query input visible', async () => { await waitForVisible(driver, 'input[placeholder*="Search query"]') }],
    ['Selected Gene Field', 'Selected gene input visible', async () => { await waitForVisible(driver, 'input[placeholder*="Selected gene"]') }],
    ['Selected Disease Field', 'Selected disease input visible', async () => { await waitForVisible(driver, 'input[placeholder*="Selected disease"]') }],
    ['Selected Drug Field', 'Selected drug input visible', async () => { await waitForVisible(driver, 'input[placeholder*="Selected drug"]') }],
    ['Fill EGFR Example', 'Fill EGFR Example populates report fields accurately', async () => {
      await safeClickButtonByText(driver, 'Fill EGFR Example')
      assert((await getInputVal(driver, 'input[placeholder="Report title (optional)"]')) === 'EGFR Lung Carcinoma Network Brief', 'Title mismatch')
      assert((await getInputVal(driver, 'input[placeholder*="Selected gene"]')) === 'EGFR', 'Gene mismatch')
      assert((await getInputVal(driver, 'input[placeholder*="Selected disease"]')) === 'Lung carcinoma', 'Disease mismatch')
      assert((await getInputVal(driver, 'input[placeholder*="Selected drug"]')) === 'Gefitinib', 'Drug mismatch')
    }],
    ['Create First Report', 'Generate & Save Report creates entry and renders detail panel', async () => {
      await safeClickButtonByText(driver, 'Generate & Save Report')
      await waitForNoSpinner(driver, 30000)
      await waitForText(driver, 'Saved Reports (', 20000)
      await waitForVisible(driver, '.lg\\:col-span-8 h2', 20000)
      assert((await getElementText(driver, '.lg\\:col-span-8 h2')) === 'EGFR Lung Carcinoma Network Brief', 'Detail heading mismatch')
    }],
    ['Form Auto-Reset', 'Submitting report resets title input to empty', async () => assert((await getInputVal(driver, 'input[placeholder="Report title (optional)"]')) === '', 'Title did not reset')],
    ['Report AI Summary', 'Detail panel renders AI-Generated Summary section', async () => assert((await getBodyText(driver)).toLowerCase().includes('ai-generated summary'), 'Missing AI summary section')],
    ['Report Relationships', 'Detail panel renders Relationships & Evidence list', async () => assert((await getBodyText(driver)).toLowerCase().includes('relationships & evidence ('), 'Missing relationships header')],
    ['Report Disclaimer', 'Detail panel includes academic exploration disclaimer', async () => assert((await getBodyText(driver)).includes('Generated for academic research and educational exploration only'), 'Missing disclaimer')],
    ['Create Custom BRAF Report', 'Creating second BRAF/Melanoma report increments Saved Reports (2)', async () => {
      await safeType(driver, 'input[placeholder="Report title (optional)"]', 'BRAF Melanoma Brief')
      await safeType(driver, 'input[placeholder*="Selected gene"]', 'BRAF')
      await safeType(driver, 'input[placeholder*="Selected disease"]', 'Melanoma')
      await safeType(driver, 'input[placeholder*="Selected drug"]', 'Vemurafenib')
      await safeClickButtonByText(driver, 'Generate & Save Report')
      await waitForNoSpinner(driver, 30000)
      await waitForText(driver, 'Saved Reports (2)', 20000)
    }],
    ['Switch Saved Report', 'Clicking earlier saved report updates detail heading', async () => {
      await withStaleRetry(async () => {
        const btns = await clientHits(driver, '.lg\\:col-span-4 button')
        assert(btns.length >= 2, 'Expected >=2 saved reports')
        await btns[1].click()
      })
      await driver.waitUntil(async () => (await getElementText(driver, '.lg\\:col-span-8 h2')) === 'EGFR Lung Carcinoma Network Brief', { timeout: 10000 })
    }],
    ['CSV Button Click', 'Export CSV button triggers cleanly with zero ErrorBanner', async () => { await safeClickButtonByText(driver, 'CSV'); await new Promise((r) => setTimeout(r, 400)); assert((await countVisible(driver, ERROR_BANNER_CSS)) === 0, 'CSV error') }],
    ['PDF Button Click', 'Export PDF button triggers cleanly with zero ErrorBanner', async () => { await safeClickButtonByText(driver, 'PDF'); await new Promise((r) => setTimeout(r, 400)); assert((await countVisible(driver, ERROR_BANNER_CSS)) === 0, 'PDF error') }],
    ['JSON Button Click', 'Export JSON button triggers cleanly with zero ErrorBanner', async () => { await safeClickButtonByText(driver, 'JSON'); await new Promise((r) => setTimeout(r, 400)); assert((await countVisible(driver, ERROR_BANNER_CSS)) === 0, 'JSON error') }],
    ['Reports API Count', 'GET /api/reports returns >= 2 persisted reports', async () => {
      const cnt = await driver.execute(async (api) => {
        const r = await fetch(`${api}/reports`, { headers: { Authorization: `Bearer ${localStorage.getItem('biograph_token')}` } })
        const d = await r.json()
        return d.total
      }, API_BASE_URL)
      assert(cnt >= 2, `Expected >=2, got ${cnt}`)
    }],
    ['CSV Payload Verification', 'GET /api/reports/export?format=csv returns text/csv columns', async () => {
      const res = await driver.execute(async (api) => {
        const tok = localStorage.getItem('biograph_token')
        const list = await (await fetch(`${api}/reports`, { headers: { Authorization: `Bearer ${tok}` } })).json()
        const exp = await fetch(`${api}/reports/export?report_id=${list.reports[0].id}&format=csv`, { headers: { Authorization: `Bearer ${tok}` } })
        return { status: exp.status, ct: exp.headers.get('content-type') || '', text: await exp.text() }
      }, API_BASE_URL)
      assert(res.status === 200 && res.ct.includes('text/csv') && res.text.includes('report_id,title,search_query') && res.text.includes('relationship_type'), `CSV bad: ${res.status}`)
    }],
    ['PDF Magic Bytes', 'GET /api/reports/export?format=pdf returns %PDF- stream', async () => {
      const res = await driver.execute(async (api) => {
        const tok = localStorage.getItem('biograph_token')
        const list = await (await fetch(`${api}/reports`, { headers: { Authorization: `Bearer ${tok}` } })).json()
        const exp = await fetch(`${api}/reports/export?report_id=${list.reports[0].id}&format=pdf`, { headers: { Authorization: `Bearer ${tok}` } })
        const buf = new Uint8Array(await exp.arrayBuffer())
        return { status: exp.status, ct: exp.headers.get('content-type') || '', head: String.fromCharCode(...buf.slice(0, 5)), size: buf.length }
      }, API_BASE_URL)
      assert(res.status === 200 && res.ct.includes('application/pdf') && res.head === '%PDF-' && res.size > 500, `PDF bad: ${JSON.stringify(res)}`)
    }],
    ['JSON Export Payload', 'GET /api/reports/export?format=json returns structured report object', async () => {
      const res = await driver.execute(async (api) => {
        const tok = localStorage.getItem('biograph_token')
        const list = await (await fetch(`${api}/reports`, { headers: { Authorization: `Bearer ${tok}` } })).json()
        const exp = await fetch(`${api}/reports/export?report_id=${list.reports[0].id}&format=json`, { headers: { Authorization: `Bearer ${tok}` } })
        return { status: exp.status, json: await exp.json() }
      }, API_BASE_URL)
      assert(res.status === 200 && res.json && res.json.id && res.json.title, 'JSON mismatch')
    }],
    ['Refresh Persistence', 'Refreshing /reports preserves Saved Reports (2)', async () => {
      await driver.refresh()
      await waitForNoSpinner(driver, 25000)
      await waitForText(driver, 'Saved Reports (2)', 20000)
    }],
    ['CSV Button Label', 'CSV button visible cleanly', async () => assert((await getBodyText(driver)).includes('CSV'), 'Missing CSV label')],
    ['PDF Button Label', 'PDF button visible cleanly', async () => assert((await getBodyText(driver)).includes('PDF'), 'Missing PDF label')],
    ['JSON Button Label', 'JSON button visible cleanly', async () => assert((await getBodyText(driver)).includes('JSON'), 'Missing JSON label')],
  ]
  for (const [cat, name, fn] of reportsCases) {
    await runCase(driver, { moduleName: mod10, category: cat, name, expected: 'Verified', fn })
  }

  // Extract token and return live recycled session handle for clean teardown
  const authToken = await driver.execute(() => window.localStorage.getItem('biograph_token'))
  return { authToken, driver }
}

async function clientHits(client, css) {
  return client.$$(css)
}

async function openMobileDrawer(mob) {
  await mob.waitUntil(
    async () => {
      const state = await mob.execute(() => {
        const a = document.querySelector('aside')
        if (!a) return null
        const tokens = a.className.split(/\s+/)
        const open = tokens.includes('translate-x-0') && !tokens.includes('-translate-x-full')
        const r = a.getBoundingClientRect()
        return { open, left: r.left, right: r.right }
      })
      return Boolean(state && ((state.open && state.left >= -1) || (!state.open && state.right <= 1)))
    },
    { timeout: 5000, timeoutMsg: 'Sidebar did not settle before toggle' }
  )
  const alreadyOpen = await mob.execute(() => {
    const tokens = document.querySelector('aside').className.split(/\s+/)
    return tokens.includes('translate-x-0') && !tokens.includes('-translate-x-full')
  })
  if (!alreadyOpen) {
    await safeClick(mob, 'button[aria-label="Open navigation menu"]')
    await mob.waitUntil(
      async () => {
        const state = await mob.execute(() => {
          const a = document.querySelector('aside')
          if (!a) return null
          const tokens = a.className.split(/\s+/)
          return { open: tokens.includes('translate-x-0') && !tokens.includes('-translate-x-full'), left: a.getBoundingClientRect().left }
        })
        return Boolean(state && state.open && state.left >= -1)
      },
      { timeout: 5000, timeoutMsg: 'Mobile drawer did not finish opening' }
    )
  }
}

async function closeMobileDrawer(mob) {
  await safeClick(mob, 'button[aria-label="Close navigation menu"]')
  await mob.waitUntil(
    async () => {
      const state = await mob.execute(() => {
        const a = document.querySelector('aside')
        if (!a) return null
        const tokens = a.className.split(/\s+/)
        return { closed: tokens.includes('-translate-x-full'), right: a.getBoundingClientRect().right }
      })
      return Boolean(state && state.closed && state.right <= 1)
    },
    { timeout: 5000, timeoutMsg: 'Mobile drawer did not finish closing' }
  )
}

async function runMobileSuite(mob, authToken) {
  // ===========================================================================
  // MODULE 11: Appium Mobile Web (390x844 Touch) Navigation & Viewport (34 Cases)
  // ===========================================================================
  const mod11 = 'M11: Mobile Touch Nav & Viewport'

  const mobileBootChecks = [
    ['Mobile Viewport Width', 'Appium mobile session boots with 390px mobile viewport width', async () => {
      await mob.url(`${BASE_URL}/login`)
      const w = await mob.execute(() => window.innerWidth)
      assert(w <= 420, `Expected <=420px mobile width, got ${w}`)
      return `Mobile width = ${w}px`
    }],
    ['Mobile Guard Redirect', 'Unauthenticated mobile navigation to /genes redirects cleanly to /login', async () => {
      await mob.url(`${BASE_URL}/genes`)
      await waitForUrlIncludes(mob, '/login', 10000)
    }],
    ['Mobile Login Screen Layout', 'Mobile /login fits cleanly inside 390px width without horizontal overflow', async () => {
      const ok = await mob.execute(() => document.documentElement.scrollWidth <= window.innerWidth + 2)
      assert(ok === true, 'Horizontal overflow on mobile /login')
    }],
    ['Mobile Touch Capability', 'Mobile emulated session exposes touch event / pointer support', async () => {
      const touch = await mob.execute(() => 'ontouchstart' in window || navigator.maxTouchPoints > 0)
      assert(touch === true, 'Touch capability not detected')
    }],
    ['Mobile Sign-In Session', 'Signing in on mobile device opens Biomedical Research Dashboard', async () => {
      await signInUser(mob, PRIMARY_USER.email, PRIMARY_USER.password)
      await waitForText(mob, 'Biomedical Research Dashboard')
      return 'Mobile signed in'
    }],
    ['Mobile Sidebar Default Hidden', 'Fixed sidebar starts collapsed off-canvas (-translate-x-full) on 390px mobile', async () => {
      const cls = await (await waitForVisible(mob, 'aside')).getAttribute('class')
      assert(cls.includes('-translate-x-full'), `Unexpected sidebar class: ${cls}`)
    }],
    ['Mobile Hamburger Trigger', 'Header renders visible Open navigation menu button on mobile', async () => {
      const btn = await waitForVisible(mob, 'button[aria-label="Open navigation menu"]')
      assert(await btn.isDisplayed(), 'Hamburger hidden on mobile')
    }],
    ['Mobile Drawer Open', 'Tapping Open navigation menu slides out sidebar drawer (translate-x-0)', async () => {
      await openMobileDrawer(mob)
      const cls = await (await waitForVisible(mob, 'aside')).getAttribute('class')
      assert(cls.split(/\s+/).includes('translate-x-0') && !cls.split(/\s+/).includes('-translate-x-full'), `Drawer did not open: ${cls}`)
    }],
    ['Mobile Drawer Close', 'Tapping Close navigation menu collapses mobile sidebar drawer', async () => {
      await closeMobileDrawer(mob)
      const cls = await (await waitForVisible(mob, 'aside')).getAttribute('class')
      assert(cls.includes('-translate-x-full'), `Drawer did not close: ${cls}`)
    }],
  ]
  for (const [cat, name, fn] of mobileBootChecks) {
    await runCase(mob, { mode: 'Mobile (390x844)', moduleName: mod11, category: cat, name, expected: 'Mobile pass', fn })
  }

  const mobileNavRoutes = [
    { to: '/', label: 'Dashboard', h1: 'Biomedical Research Dashboard' },
    { to: '/genes', label: 'Gene Search', h1: 'Gene Search & Annotation' },
    { to: '/diseases', label: 'Disease Search', h1: 'Disease Search & Evidence' },
    { to: '/drugs', label: 'Drug Search', h1: 'Drug & Bioactivity Search' },
    { to: '/graph', label: 'Knowledge Graph', h1: 'Interactive Knowledge Graph' },
    { to: '/ai', label: 'AI Analysis', h1: 'AI Knowledge Graph Analysis' },
    { to: '/reports', label: 'Reports', h1: 'Research Reports & Exports' },
    { to: '/profile', label: 'Profile', h1: 'Researcher Profile' },
  ]
  for (const nav of mobileNavRoutes) {
    await runCase(mob, {
      mode: 'Mobile (390x844)',
      moduleName: mod11,
      category: 'Mobile Drawer Route',
      name: `Opening drawer and tapping "${nav.label}" navigates to ${nav.to}`,
      expected: nav.h1,
      fn: async () => {
        await openMobileDrawer(mob)
        await safeClick(mob, `aside nav a[href="${nav.to}"]`)
        await waitForNoSpinner(mob, 25000)
        await waitForText(mob, nav.h1)
        return `Navigated to ${nav.to}`
      },
    })
    await runCase(mob, {
      mode: 'Mobile (390x844)',
      moduleName: mod11,
      category: 'Mobile Auto-Collapse',
      name: `Mobile drawer auto-collapses after selecting "${nav.label}"`,
      expected: 'Drawer closed (-translate-x-full)',
      fn: async () => {
        await mob.waitUntil(
          async () => {
            const state = await mob.execute(() => {
              const a = document.querySelector('aside')
              return a ? { cls: a.className, right: a.getBoundingClientRect().right } : null
            })
            return Boolean(state && state.cls.includes('-translate-x-full') && state.right <= 1)
          },
          { timeout: 5000, timeoutMsg: 'Mobile drawer did not collapse' }
        )
      },
    })
    await runCase(mob, {
      mode: 'Mobile (390x844)',
      moduleName: mod11,
      category: 'Mobile Overflow Check',
      name: `Mobile viewport on ${nav.to} maintains zero horizontal overflow`,
      expected: 'scrollWidth <= innerWidth + 2',
      fn: async () => {
        const ok = await mob.execute(() => document.documentElement.scrollWidth <= window.innerWidth + 2)
        assert(ok === true, `Horizontal overflow detected on mobile ${nav.to}`)
      },
    })
  }

  await runCase(mob, {
    mode: 'Mobile (390x844)',
    moduleName: mod11,
    category: 'Token Integrity',
    name: 'Authenticated mobile session retains valid JWT token',
    expected: 'Valid JWT matches desktop auth flow',
    fn: async () => {
      const mTok = await mob.execute(() => window.localStorage.getItem('biograph_token'))
      assert(Boolean(mTok && mTok.split('.').length === 3 && authToken), 'Token invalid')
    },
  })

  // ===========================================================================
  // MODULE 12: Mobile End-to-End Functional Flows & Sign Out Cleanup (36 Cases)
  // ===========================================================================
  const mod12 = 'M12: Mobile E2E Flows & Sign Out'

  const mobileE2eCases = [
    ['Mobile Dash Load', 'Navigating to mobile Dashboard shows Neo4j Connected badge & KPIs', async () => {
      await mob.url(`${BASE_URL}/`)
      await waitForNoSpinner(mob, 25000)
      await waitForText(mob, 'Biomedical Research Dashboard')
      assert((await getBodyText(mob)).includes('Neo4j Connected'), 'Neo4j badge missing on mobile')
    }],
    ['Mobile Dash Refresh', 'Mobile Refresh button reloads metrics cleanly without errors', async () => {
      await safeClickButtonByText(mob, 'Refresh')
      await waitForNoSpinner(mob, 20000)
      assert((await countVisible(mob, ERROR_BANNER_CSS)) === 0, 'ErrorBanner on mobile refresh')
    }],
    ['Mobile Dash KPIs', 'All 4 KPI cards visible cleanly in mobile stacked grid', async () => {
      const txt = await getBodyText(mob)
      for (const lbl of ['Total Genes Collected', 'Total Diseases Collected', 'Total Drugs Collected', 'Relationships Identified']) {
        assert(txt.includes(lbl), `Missing ${lbl}`)
      }
    }],
    ['Mobile Header Search Present', 'Compact header quick search input visible on mobile viewport', async () => {
      await waitForVisible(mob, 'header form input[type="text"]')
    }],
    ['Mobile Quick Search Gene', 'Mobile quick search "EGFR" opens /genes?q=EGFR', async () => {
      const sel = await waitForVisible(mob, 'header form select')
      await sel.selectByAttribute('value', 'genes')
      await safeType(mob, 'header form input[type="text"]', 'EGFR')
      await (await waitForVisible(mob, 'header form input[type="text"]')).addValue('\uE007')
      await waitForUrlIncludes(mob, '/genes?q=EGFR', 10000)
      await waitForNoSpinner(mob, 35000)
      await waitForVisible(mob, '.lg\\:col-span-7 h2', 35000)
    }],
    ['Mobile Gene Chip Tap', 'Tapping BRCA1 chip on mobile /genes loads BRCA1 annotations', async () => {
      await safeClickButtonByText(mob, 'BRCA1')
      await waitForNoSpinner(mob, 35000)
      await waitForText(mob, 'BRCA1', 25000)
      assert((await getElementText(mob, '.lg\\:col-span-7 h2')).includes('BRCA1'), 'BRCA1 detail mismatch')
    }],
    ['Mobile Gene Overflow', 'Gene detail panel on mobile stays within 390px viewport', async () => {
      assert(await mob.execute(() => document.documentElement.scrollWidth <= window.innerWidth + 2), 'Mobile overflow on /genes')
    }],
    ['Mobile Quick Search Disease', 'Mobile quick search "melanoma" opens /diseases?q=melanoma', async () => {
      const sel = await waitForVisible(mob, 'header form select')
      await sel.selectByAttribute('value', 'diseases')
      await safeType(mob, 'header form input[type="text"]', 'melanoma')
      await (await waitForVisible(mob, 'header form input[type="text"]')).addValue('\uE007')
      await waitForUrlIncludes(mob, '/diseases?q=melanoma', 10000)
      await waitForNoSpinner(mob, 35000)
      await waitForVisible(mob, '.lg\\:col-span-7 h2', 35000)
    }],
    ['Mobile Disease Chip Tap', 'Tapping "lung carcinoma" chip on mobile loads details cleanly', async () => {
      await safeClickButtonByText(mob, 'lung carcinoma')
      await waitForNoSpinner(mob, 35000)
      await waitForVisible(mob, '.lg\\:col-span-7 h2', 35000)
    }],
    ['Mobile Disease Overflow', 'Disease detail view maintains zero horizontal overflow on mobile', async () => {
      assert(await mob.execute(() => document.documentElement.scrollWidth <= window.innerWidth + 2), 'Overflow on mobile /diseases')
    }],
    ['Mobile Quick Search Drug', 'Mobile quick search "gefitinib" opens /drugs?q=gefitinib', async () => {
      const sel = await waitForVisible(mob, 'header form select')
      await sel.selectByAttribute('value', 'drugs')
      await safeType(mob, 'header form input[type="text"]', 'gefitinib')
      await (await waitForVisible(mob, 'header form input[type="text"]')).addValue('\uE007')
      await waitForUrlIncludes(mob, '/drugs?q=gefitinib', 10000)
      await waitForNoSpinner(mob, 35000)
      await waitForVisible(mob, '.lg\\:col-span-7 h2', 35000)
    }],
    ['Mobile Drug Chip Tap', 'Tapping "olaparib" chip on mobile renders Olaparib details', async () => {
      await safeClickButtonByText(mob, 'olaparib')
      await waitForNoSpinner(mob, 35000)
      await waitForVisible(mob, '.lg\\:col-span-7 h2', 35000)
      assert((await getElementText(mob, '.lg\\:col-span-7')).includes('Sources:'), 'Missing Sources')
    }],
    ['Mobile Drug Overflow', 'Drug detail card fits mobile screen without overflow', async () => {
      assert(await mob.execute(() => document.documentElement.scrollWidth <= window.innerWidth + 2), 'Overflow on mobile /drugs')
    }],
    ['Mobile Graph Navigation', 'Navigating via mobile drawer to /graph loads Cytoscape canvas', async () => {
      await openMobileDrawer(mob)
      await safeClick(mob, 'aside nav a[href="/graph"]')
      await waitForNoSpinner(mob, 30000)
      await mob.waitUntil(() => mob.execute(() => { const c = document.querySelector('canvas'); return Boolean(c && c.getBoundingClientRect().width > 200 && c.getBoundingClientRect().height > 150) }), { timeout: 15000 })
    }],
    ['Mobile Graph Zoom Controls', 'Mobile Zoom In / Out / Reset controls operate cleanly', async () => {
      await safeClick(mob, 'button[title="Zoom In"]')
      await safeClick(mob, 'button[title="Zoom Out"]')
      await safeClickButtonByText(mob, 'Reset')
    }],
    ['Mobile Graph Search', 'Searching EGFR in Neo4j from mobile shows Gene: EGFR chip', async () => {
      await safeType(mob, 'input[placeholder*="Focus Neo4j node"]', 'EGFR')
      await safeClickButtonByText(mob, 'Find in Neo4j')
      await waitForText(mob, 'Gene: EGFR', 15000)
    }],
    ['Mobile Graph Focus Chip', 'Tapping Gene: EGFR on mobile renders Inspector below canvas', async () => {
      await safeClickButtonByText(mob, 'Gene: EGFR')
      await waitForUrlIncludes(mob, 'type=Gene', 15000)
      await waitForNoSpinner(mob, 25000)
      assert((await getElementText(mob, '.lg\\:col-span-4')).includes('ENSG00000146648'), 'Inspector missing ENSG ID on mobile')
    }],
    ['Mobile Graph Overflow', 'Focused subgraph view stays inside 390px mobile width', async () => {
      assert(await mob.execute(() => document.documentElement.scrollWidth <= window.innerWidth + 2), 'Overflow on mobile /graph')
    }],
    ['Mobile AI Navigation', 'Mobile drawer routes cleanly to /ai', async () => {
      await openMobileDrawer(mob)
      await safeClick(mob, 'aside nav a[href="/ai"]')
      await waitForText(mob, 'AI Knowledge Graph Analysis')
    }],
    ['Mobile AI Prompt Tap', 'Tapping prompt chip "Which drugs target EGFR?" on mobile renders answer', async () => {
      await safeClickButtonByText(mob, 'Which drugs target EGFR?')
      await waitForNoSpinner(mob, 30000)
      await waitForText(mob, 'Evidence-Grounded Answer', 25000)
    }],
    ['Mobile AI Summarize', 'Tapping Summarize Neo4j Graph on mobile renders hub cards', async () => {
      await safeClickButtonByText(mob, 'Summarize Neo4j Graph')
      await waitForNoSpinner(mob, 30000)
      await waitForText(mob, 'Knowledge Graph Summary', 25000)
      assert((await getBodyText(mob)).includes('Top Hub Entities'), 'Missing hubs on mobile')
    }],
    ['Mobile AI Overflow', 'AI answers and summary cards maintain zero overflow on mobile', async () => {
      assert(await mob.execute(() => document.documentElement.scrollWidth <= window.innerWidth + 2), 'Overflow on mobile /ai')
    }],
    ['Mobile Reports Navigation', 'Mobile drawer opens /reports with persisted Saved Reports (2)', async () => {
      await openMobileDrawer(mob)
      await safeClick(mob, 'aside nav a[href="/reports"]')
      await waitForNoSpinner(mob, 25000)
      await waitForText(mob, 'Saved Reports (2)', 20000)
    }],
    ['Mobile Reports Exports Visible', 'CSV, PDF, and JSON export buttons visible and clickable on mobile', async () => {
      const txt = await getBodyText(mob)
      assert(txt.includes('CSV') && txt.includes('PDF') && txt.includes('JSON'), 'Export buttons missing on mobile')
      await safeClickButtonByText(mob, 'JSON')
      assert((await countVisible(mob, ERROR_BANNER_CSS)) === 0, 'Export error on mobile')
    }],
    ['Mobile Profile View', 'Opening /profile via mobile drawer shows PRIMARY_USER details', async () => {
      await openMobileDrawer(mob)
      await safeClick(mob, 'aside nav a[href="/profile"]')
      await waitForText(mob, 'Researcher Profile')
      const txt = await getBodyText(mob)
      assert(txt.includes(PRIMARY_USER.fullName) && txt.includes(PRIMARY_USER.email) && txt.includes(PRIMARY_USER.institution), 'Profile info mismatch on mobile')
    }],
    ['Mobile Profile Account ID', 'Mobile Profile renders numeric #ID and Member Since date', async () => {
      const txt = await getBodyText(mob)
      assert(txt.includes('Member Since') && /#\d+/.test(txt), 'Profile metadata missing')
    }],
    ['Mobile Role Pill', 'Mobile Profile displays Academic Researcher role pill', async () => {
      assert((await getBodyText(mob)).includes('Academic Researcher'), 'Role pill missing')
    }],
    ['Mobile Profile Overflow', 'Mobile Profile stays within 390px viewport cleanly', async () => {
      assert(await mob.execute(() => document.documentElement.scrollWidth <= window.innerWidth + 2), 'Overflow on mobile /profile')
    }],
    ['Mobile Sign Out', 'Tapping Profile Sign Out button clears mobile JWT and goes to /login', async () => {
      await safeClick(mob, 'button.text-rose-700')
      await waitForUrlIncludes(mob, '/login', 10000)
      assert((await mob.execute(() => window.localStorage.getItem('biograph_token'))) === null, 'Token remained after sign out')
    }],
  ]
  for (const [cat, name, fn] of mobileE2eCases) {
    await runCase(mob, { mode: 'Mobile (390x844)', moduleName: mod12, category: cat, name, expected: 'Mobile E2E verified', fn })
  }

  for (const postLogoutRoute of ['/', '/genes', '/diseases', '/drugs', '/graph', '/ai', '/reports']) {
    await runCase(mob, {
      mode: 'Mobile (390x844)',
      moduleName: mod12,
      category: 'Mobile Post-Logout Guard',
      name: `Accessing ${postLogoutRoute} after mobile sign out redirects to /login`,
      input: postLogoutRoute,
      expected: 'Redirected to /login',
      fn: async () => {
        await mob.url(`${BASE_URL}${postLogoutRoute}`)
        await waitForUrlIncludes(mob, '/login', 10000)
        return `Blocked ${postLogoutRoute}`
      },
    })
  }
}

async function main() {
  const suiteStart = Date.now()
  let appiumProc = null
  let desktopClient = null
  let mobileClient = null

  try {
    appiumProc = await ensureAppiumServer()

    console.log('Starting Appium Desktop Session (Chromium 1440x900, HEADLESS=' + HEADLESS + ')...')
    desktopClient = await createAppiumSession({ mobile: false })
    const desktopOut = await runDesktopSuite(desktopClient)
    desktopClient = desktopOut.driver
    const authToken = desktopOut.authToken
    await desktopClient.deleteSession()
    desktopClient = null

    console.log('Starting Appium Mobile Touch Session (Chromium 390x844 Mobile Emulation)...')
    mobileClient = await createAppiumSession({ mobile: true })
    await runMobileSuite(mobileClient, authToken)
    await mobileClient.deleteSession()
    mobileClient = null

    const totalDurationMs = Date.now() - suiteStart
    const savedPath = await generateExcelReport({
      totalDurationMs,
      executedAt: new Date().toISOString(),
    })

    const passed = results.filter((r) => r.status === 'PASS').length
    const failed = results.filter((r) => r.status === 'FAIL').length
    const skipped = results.filter((r) => r.status === 'SKIPPED').length
    const passPct = ((passed / results.length) * 100).toFixed(2)

    console.log('\n============================================================')
    console.log('Appium Desktop + Mobile E2E Execution Complete')
    console.log(`Total Test Cases : ${results.length}`)
    console.log(`Passed           : ${passed}`)
    console.log(`Failed           : ${failed}`)
    console.log(`Skipped          : ${skipped}`)
    console.log(`Pass Rate        : ${passPct}%`)
    console.log(`Total Duration   : ${(totalDurationMs / 1000).toFixed(2)}s`)
    console.log(`Excel Report     : ${savedPath}`)
    console.log('============================================================\n')

    if (failed > 0) {
      process.exitCode = 1
    }
  } finally {
    if (desktopClient) {
      try { await desktopClient.deleteSession() } catch {}
    }
    if (mobileClient) {
      try { await mobileClient.deleteSession() } catch {}
    }
    if (appiumProc) {
      try { appiumProc.kill() } catch {}
    }
  }
}

main().catch((err) => {
  console.error('Fatal Appium Suite Error:', err)
  process.exit(1)
})
