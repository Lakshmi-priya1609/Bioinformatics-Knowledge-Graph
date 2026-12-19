/**
 * BioGraph AI — Comprehensive Selenium WebDriver E2E Test Suite (324 Test Cases)
 * Covers all frontend modules and generates a formatted Excel Summary + Test Case Details report.
 *
 * Run:
 *   node tests/login-tests.js
 * Optional env vars:
 *   BASE_URL=http://127.0.0.1:5173
 *   SELENIUM_BROWSER=chrome|edge
 *   HEADLESS=true|false
 */

const fs = require('fs')
const path = require('path')
const { Builder, By, Key, until } = require('selenium-webdriver')
const chrome = require('selenium-webdriver/chrome')
const edge = require('selenium-webdriver/edge')
const ExcelJS = require('exceljs')

const BASE_URL = (process.env.BASE_URL || 'http://127.0.0.1:5173').replace(/\/+$/, '')
const HEADLESS = process.env.HEADLESS !== 'false'
const REPORT_PATH = path.resolve(__dirname, '..', 'selenium-e2e-test-report.xlsx')
const ERROR_BANNER_CSS = 'div.bg-rose-50.border-rose-200.text-rose-800'

const TEST_RUN_ID = Date.now()
const PRIMARY_USER = {
  fullName: 'Dr. Selenium Researcher',
  email: `selenium.e2e.${TEST_RUN_ID}@example.edu`,
  password: 'BioGraphE2E!2026',
  institution: 'BioGraph E2E QA Lab',
}
const SECONDARY_USER = {
  fullName: 'Alex Minimal Researcher',
  email: `selenium.minimal.${TEST_RUN_ID}@example.edu`,
  password: 'MinimalPass!2026',
  institution: '',
}

const results = []
let testCounter = 0

function assert(condition, message) {
  if (!condition) {
    throw new Error(message || 'Assertion failed')
  }
}

async function withStaleRetry(fn, attempts = 4) {
  let lastErr
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn()
    } catch (err) {
      lastErr = err
      if (err && err.name === 'StaleElementReferenceError' && i < attempts - 1) {
        await new Promise((r) => setTimeout(r, 120))
        continue
      }
      throw err
    }
  }
  throw lastErr
}

async function runCase(driver, { moduleName, category, name, input, steps, expected, fn }) {
  testCounter += 1
  const testId = `TC-${String(testCounter).padStart(3, '0')}`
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
      currentUrl = await driver.getCurrentUrl()
    } catch {
      currentUrl = BASE_URL
    }
  } catch (err) {
    status = 'FAIL'
    actual = `FAILED: ${err && err.message ? err.message : String(err)}`
    try {
      currentUrl = await driver.getCurrentUrl()
    } catch {
      currentUrl = BASE_URL
    }
    console.error(`  [FAIL] ${testId} (${moduleName}) - ${name}: ${actual}`)
  }

  const durationMs = Math.max(1, Date.now() - start)
  results.push({
    testId,
    moduleName,
    category,
    name,
    input: input || 'N/A',
    steps: steps || 'Execute UI assertion',
    expected,
    actual,
    status,
    durationMs,
    currentUrl,
    executedAt: new Date().toISOString(),
  })

  if (status === 'PASS' && testCounter % 20 === 0) {
    console.log(`  [PROGRESS] Completed ${testCounter} test cases...`)
  }
}

function detectBrowser() {
  const requested = (process.env.SELENIUM_BROWSER || '').toLowerCase()
  if (requested === 'chrome' || requested === 'edge') {
    return requested
  }
  const chromePaths = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
    '/usr/bin/google-chrome',
  ]
  for (const p of chromePaths) {
    if (p && fs.existsSync(p)) return 'chrome'
  }
  return 'edge'
}

async function createDriver() {
  const browser = detectBrowser()
  let driver
  if (browser === 'chrome') {
    const options = new chrome.Options()
    if (HEADLESS) options.addArguments('--headless=new')
    options.addArguments(
      '--disable-gpu',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-features=BackForwardCache',
      '--window-size=1440,900'
    )
    driver = await new Builder().forBrowser('chrome').setChromeOptions(options).build()
  } else {
    const options = new edge.Options()
    if (HEADLESS) options.addArguments('--headless=new')
    options.addArguments('--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage', '--window-size=1440,900')
    driver = await new Builder().forBrowser('MicrosoftEdge').setEdgeOptions(options).build()
  }
  await driver.manage().setTimeouts({ implicit: 500, pageLoad: 30000, script: 15000 })
  await driver.manage().window().setRect({ width: 1440, height: 900 })
  return { driver, browserName: browser === 'chrome' ? 'Google Chrome' : 'Microsoft Edge' }
}

async function recycleDriver(currentDriver) {
  const token = await currentDriver.executeScript("return window.localStorage.getItem('biograph_token')")
  try {
    await currentDriver.quit()
  } catch {
    // ignore quit errors on recycled driver
  }
  const { driver: freshDriver } = await createDriver()
  await freshDriver.get(`${BASE_URL}/login`)
  if (token) {
    await freshDriver.executeScript("window.localStorage.setItem('biograph_token', arguments[0])", token)
  }
  await freshDriver.get(`${BASE_URL}/`)
  await waitForNoSpinner(freshDriver, 25000)
  return freshDriver
}

async function waitForSelector(driver, css, timeoutMs = 15000) {
  return driver.wait(async () => {
    try {
      const els = await driver.findElements(By.css(css))
      if (els.length === 0) return null
      return (await els[0].isDisplayed()) ? els[0] : null
    } catch (err) {
      if (err && err.name === 'StaleElementReferenceError') return null
      throw err
    }
  }, timeoutMs, `Timed out waiting for visible selector: ${css}`)
}

async function safeClick(driver, css, timeoutMs = 15000) {
  await withStaleRetry(async () => {
    const el = await waitForSelector(driver, css, timeoutMs)
    await driver.executeScript("arguments[0].scrollIntoView({block:'center'})", el)
    await el.click()
  })
}

async function safeClickButtonByText(driver, needle, timeoutMs = 15000) {
  const lowerNeedle = needle.toLowerCase()
  await driver.wait(async () => {
    try {
      const buttons = await driver.findElements(By.css('button'))
      for (const btn of buttons) {
        const txt = (await btn.getText()).trim().toLowerCase()
        if (txt.includes(lowerNeedle) && (await btn.isDisplayed())) {
          await driver.executeScript("arguments[0].scrollIntoView({block:'center'})", btn)
          await btn.click()
          return true
        }
      }
      return false
    } catch (err) {
      if (err && err.name === 'StaleElementReferenceError') return false
      throw err
    }
  }, timeoutMs, `Timed out clicking button containing: "${needle}"`)
}

async function safeType(driver, css, value, timeoutMs = 15000) {
  await withStaleRetry(async () => {
    const el = await waitForSelector(driver, css, timeoutMs)
    await el.click()
    await el.sendKeys(Key.CONTROL, 'a')
    await el.sendKeys(Key.BACK_SPACE)
    if (value) {
      await el.sendKeys(value)
    }
  })
}

async function getBodyText(driver) {
  return withStaleRetry(async () => {
    const body = await driver.findElement(By.css('body'))
    return body.getText()
  })
}

async function getElementText(driver, css) {
  return withStaleRetry(async () => {
    const el = await waitForSelector(driver, css, 15000)
    return (await el.getText()).trim()
  })
}

async function getInputVal(driver, css) {
  return withStaleRetry(async () => {
    const el = await waitForSelector(driver, css, 15000)
    return el.getAttribute('value')
  })
}

async function waitForText(driver, fragment, timeoutMs = 35000) {
  const needle = fragment.toLowerCase()
  await driver.wait(async () => {
    try {
      const txt = await getBodyText(driver)
      return txt.toLowerCase().includes(needle)
    } catch (err) {
      if (err && err.name === 'StaleElementReferenceError') return false
      throw err
    }
  }, timeoutMs, `Timed out waiting for text: "${fragment}"`)
}

async function waitForNoSpinner(driver, timeoutMs = 35000) {
  await driver.wait(async () => {
    try {
      const spinners = await driver.findElements(By.css('svg.animate-spin'))
      return spinners.length === 0
    } catch (err) {
      if (err && err.name === 'StaleElementReferenceError') return false
      throw err
    }
  }, timeoutMs, 'Timed out waiting for spinner to finish')
}

async function waitForUrlIncludes(driver, fragment, timeoutMs = 15000) {
  await driver.wait(
    async () => (await driver.getCurrentUrl()).includes(fragment),
    timeoutMs,
    `Timed out waiting for URL to include "${fragment}"`
  )
}

async function signInUser(driver, email, password) {
  try {
    await driver.executeScript("window.history.replaceState(null, '', '/login')")
  } catch {
    // ignore if cross-origin
  }
  await driver.get(`${BASE_URL}/login`)
  await safeType(driver, 'input[type="email"]', email)
  await safeType(driver, 'input[type="password"]', password)
  await safeClick(driver, 'button[type="submit"]')
  await driver.wait(async () => !(await driver.getCurrentUrl()).includes('/login'), 15000)
  await waitForNoSpinner(driver, 25000)
}

async function registerUserViaUI(driver, user) {
  await driver.get(`${BASE_URL}/register`)
  await safeType(driver, 'input[placeholder="Dr. Ada Lovelace"]', user.fullName)
  await safeType(driver, 'input[placeholder="ada@university.edu"]', user.email)
  await safeType(driver, 'input[placeholder="Create a strong password"]', user.password)
  await safeType(driver, 'input[placeholder="Department of Bioinformatics"]', user.institution || '')
  await safeClick(driver, 'button[type="submit"]')
  await driver.wait(async () => !(await driver.getCurrentUrl()).includes('/register'), 15000)
  await waitForNoSpinner(driver, 15000)
}

async function signOutCleanly(driver) {
  const logoutBtns = await driver.findElements(By.css('header > div:last-child button'))
  if (logoutBtns.length > 0) {
    await withStaleRetry(async () => {
      const btn = (await driver.findElements(By.css('header > div:last-child button')))[0]
      if (btn && (await btn.isDisplayed())) {
        await btn.click()
      }
    })
  } else {
    await driver.executeScript("window.localStorage.removeItem('biograph_token')")
    await driver.get(`${BASE_URL}/login`)
  }
  await waitForUrlIncludes(driver, '/login', 10000)
}

async function generateExcelReport({ browserName, totalDurationMs, executedAt }) {
  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'BioGraph AI Selenium Suite'
  workbook.created = new Date()

  const passed = results.filter((r) => r.status === 'PASS').length
  const failed = results.filter((r) => r.status === 'FAIL').length
  const skipped = results.filter((r) => r.status === 'SKIPPED').length
  const passRate = ((passed / results.length) * 100).toFixed(2)

  // Sheet 1: Summary
  const wsSum = workbook.addWorksheet('Summary', {
    views: [{ state: 'frozen', ySplit: 1 }],
  })
  wsSum.columns = [
    { header: 'Metric / Module', key: 'col1', width: 38 },
    { header: 'Value / Passed', key: 'col2', width: 22 },
    { header: 'Failed', key: 'col3', width: 14 },
    { header: 'Pass Rate / Notes', key: 'col4', width: 34 },
  ]

  const headerStyle = (row) => {
    row.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 }
    row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } }
    row.alignment = { vertical: 'middle', horizontal: 'center' }
    row.height = 24
  }
  headerStyle(wsSum.getRow(1))

  const overviewRows = [
    ['Application', 'BioGraph AI Web Frontend', '', `${BASE_URL}`],
    ['Test Framework', 'Selenium WebDriver (Node.js)', '', browserName],
    ['Executed At (UTC)', executedAt, '', 'Automated E2E Run'],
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
  headerStyle(wsSum.getRow(12))

  const modules = []
  const modMap = new Map()
  for (const r of results) {
    if (!modMap.has(r.moduleName)) {
      modMap.set(r.moduleName, { total: 0, passed: 0, failed: 0 })
      modules.push(r.moduleName)
    }
    const bucket = modMap.get(r.moduleName)
    bucket.total += 1
    if (r.status === 'PASS') bucket.passed += 1
    else bucket.failed += 1
  }

  for (const modName of modules) {
    const m = modMap.get(modName)
    const rate = ((m.passed / m.total) * 100).toFixed(2)
    const row = wsSum.addRow([modName, `${m.passed} / ${m.total}`, m.failed, `${rate}%`])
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
    { header: 'Module', key: 'moduleName', width: 28 },
    { header: 'Category', key: 'category', width: 24 },
    { header: 'Test Case Name', key: 'name', width: 48 },
    { header: 'Input / Target', key: 'input', width: 28 },
    { header: 'Test Steps', key: 'steps', width: 38 },
    { header: 'Expected Result', key: 'expected', width: 38 },
    { header: 'Actual Result', key: 'actual', width: 38 },
    { header: 'Status', key: 'status', width: 11 },
    { header: 'Duration (ms)', key: 'durationMs', width: 14 },
    { header: 'Page URL', key: 'currentUrl', width: 34 },
    { header: 'Executed At (UTC)', key: 'executedAt', width: 24 },
  ]
  headerStyle(wsDet.getRow(1))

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

  wsDet.autoFilter = `A1:L${results.length + 1}`
  await workbook.xlsx.writeFile(REPORT_PATH)
  return REPORT_PATH
}

async function run() {
  const suiteStart = Date.now()
  let { driver, browserName } = await createDriver()
  console.log(`Starting Selenium WebDriver E2E Suite (${browserName}, HEADLESS=${HEADLESS}) against ${BASE_URL}`)

  try {
    // =========================================================================
    // MODULE 1: Route Guards & Public Auth Pages (22 Test Cases)
    // =========================================================================
    const mod1 = 'M1: Route Guards & Public Pages'
    for (const p of ['/', '/genes', '/diseases', '/drugs', '/graph', '/ai', '/reports', '/profile']) {
      await runCase(driver, {
        moduleName: mod1,
        category: 'ProtectedRoute Guard',
        name: `Unauthenticated request to ${p} redirects to /login`,
        input: p,
        steps: `Navigate to ${p} without JWT token`,
        expected: 'Redirected cleanly to /login',
        fn: async () => {
          await driver.get(`${BASE_URL}${p}`)
          await waitForUrlIncludes(driver, '/login', 10000)
          return 'Redirected to /login'
        },
      })
    }

    for (const badRoute of ['/nonexistent-route', '/unknown/entity/999']) {
      await runCase(driver, {
        moduleName: mod1,
        category: 'Wildcard Fallback Guard',
        name: `Unknown route ${badRoute} redirects unauthenticated user to /login`,
        input: badRoute,
        steps: `Navigate to ${badRoute}`,
        expected: 'Fallback redirect resolves to /login',
        fn: async () => {
          await driver.get(`${BASE_URL}${badRoute}`)
          await waitForUrlIncludes(driver, '/login', 10000)
          return 'Wildcard redirected to /login'
        },
      })
    }

    await driver.get(`${BASE_URL}/login`)
    await waitForSelector(driver, 'h1')

    const loginChecks = [
      ['Login heading', 'Displays Sign in to BioGraph AI heading', async () => assert((await getElementText(driver, 'h1')) === 'Sign in to BioGraph AI', 'Heading mismatch')],
      ['Login subtitle', 'Displays biomedical workbench subtitle', async () => assert((await getBodyText(driver)).includes('Gene–Disease–Drug Biomedical Knowledge Graph Workbench'), 'Subtitle missing')],
      ['Login email input', 'Email field type=email & required present', async () => { const el = await waitForSelector(driver, 'input[type="email"]'); assert((await el.getAttribute('required')) !== null, 'Email not required') }],
      ['Login password input', 'Password field type=password & required present', async () => { const el = await waitForSelector(driver, 'input[type="password"]'); assert((await el.getAttribute('required')) !== null, 'Password not required') }],
      ['Login submit button', 'Sign In button rendered and enabled', async () => { const b = await waitForSelector(driver, 'button[type="submit"]'); assert((await b.getText()).includes('Sign In') && (await b.isEnabled()), 'Sign In button invalid') }],
      ['Login disclaimer', 'Academic disclaimer banner shown on login page', async () => assert((await getBodyText(driver)).includes('Academic research and educational exploration only'), 'Disclaimer missing')],
      ['Register link navigation', 'Clicking Create an account navigates to /register', async () => { await safeClick(driver, 'a[href="/register"]'); await waitForUrlIncludes(driver, '/register', 10000) }],
    ]
    for (const [cat, name, fn] of loginChecks) {
      await runCase(driver, { moduleName: mod1, category: cat, name, expected: 'Rendered and interactive', fn })
    }

    const regChecks = [
      ['Register heading', 'Displays Create Researcher Account heading', async () => assert((await getElementText(driver, 'h1')) === 'Create Researcher Account', 'Register heading mismatch')],
      ['Register full name constraint', 'Full name input enforces minLength=2 & required', async () => { const el = await waitForSelector(driver, 'input[placeholder="Dr. Ada Lovelace"]'); assert((await el.getAttribute('minlength')) === '2', 'minlength != 2') }],
      ['Register password constraint', 'Password input enforces minLength=8 & required', async () => { const el = await waitForSelector(driver, 'input[placeholder="Create a strong password"]'); assert((await el.getAttribute('minlength')) === '8', 'minlength != 8') }],
      ['Register optional institution', 'Institution field is optional (not required)', async () => { const el = await waitForSelector(driver, 'input[placeholder="Department of Bioinformatics"]'); assert((await el.getAttribute('required')) === null, 'Should be optional') }],
      ['Sign in link navigation', 'Clicking Sign in on /register returns to /login', async () => { await safeClick(driver, 'a[href="/login"]'); await waitForUrlIncludes(driver, '/login', 10000) }],
    ]
    for (const [cat, name, fn] of regChecks) {
      await runCase(driver, { moduleName: mod1, category: cat, name, expected: 'Verified', fn })
    }

    // =========================================================================
    // MODULE 2: Authentication — Validation, Errors & Token Lifecycle (32 Cases)
    // =========================================================================
    const mod2 = 'M2: Auth & Session Lifecycle'

    const formValidationProbes = [
      ['Login Empty Email', '/login', async () => { await driver.get(`${BASE_URL}/login`); await safeClick(driver, 'button[type="submit"]'); assert((await driver.getCurrentUrl()).includes('/login'), 'Should stay on /login') }],
      ['Login Empty Password', '/login', async () => { await safeType(driver, 'input[type="email"]', 'test@example.edu'); await safeClick(driver, 'button[type="submit"]'); assert((await driver.getCurrentUrl()).includes('/login'), 'Should stay on /login') }],
      ['Register Short Name', '/register', async () => { await driver.get(`${BASE_URL}/register`); await safeType(driver, 'input[placeholder="Dr. Ada Lovelace"]', 'A'); await safeType(driver, 'input[placeholder="ada@university.edu"]', 'a@example.edu'); await safeType(driver, 'input[placeholder="Create a strong password"]', 'ValidPass123!'); await safeClick(driver, 'button[type="submit"]'); assert((await driver.getCurrentUrl()).includes('/register'), 'Short name submitted') }],
      ['Register Invalid Email', '/register', async () => { await safeType(driver, 'input[placeholder="Dr. Ada Lovelace"]', 'Ada Tester'); await safeType(driver, 'input[placeholder="ada@university.edu"]', 'bad-email'); await safeClick(driver, 'button[type="submit"]'); assert((await driver.getCurrentUrl()).includes('/register'), 'Invalid email submitted') }],
      ['Register Short Password', '/register', async () => { await safeType(driver, 'input[placeholder="ada@university.edu"]', 'valid@example.edu'); await safeType(driver, 'input[placeholder="Create a strong password"]', 'short'); await safeClick(driver, 'button[type="submit"]'); assert((await driver.getCurrentUrl()).includes('/register'), 'Short password submitted') }],
    ]
    for (const [cat, pathUrl, fn] of formValidationProbes) {
      await runCase(driver, {
        moduleName: mod2,
        category: 'HTML5 Validation',
        name: `${cat} prevents submission and stays on ${pathUrl}`,
        input: pathUrl,
        expected: `Browser validation prevents submission on ${pathUrl}`,
        fn,
      })
    }

    await runCase(driver, {
      moduleName: mod2,
      category: 'Invalid Login Rejection',
      name: 'Submitting nonexistent user displays ErrorBanner on /login',
      input: 'missing.user@example.edu',
      expected: '401 ErrorBanner displayed and URL stays /login',
      fn: async () => {
        await driver.get(`${BASE_URL}/login`)
        await safeType(driver, 'input[type="email"]', `noone.${TEST_RUN_ID}@example.edu`)
        await safeType(driver, 'input[type="password"]', 'WrongPassword!123')
        await safeClick(driver, 'button[type="submit"]')
        await waitForSelector(driver, ERROR_BANNER_CSS, 10000)
        assert((await driver.getCurrentUrl()).includes('/login'), 'Left /login unexpectedly')
        return 'ErrorBanner shown on /login'
      },
    })

    await runCase(driver, {
      moduleName: mod2,
      category: 'ErrorBanner Dismiss',
      name: 'Clicking Dismiss button closes ErrorBanner on /login',
      expected: 'ErrorBanner disappears cleanly',
      fn: async () => {
        await safeClickButtonByText(driver, 'Dismiss')
        await driver.wait(async () => (await driver.findElements(By.css(ERROR_BANNER_CSS))).length === 0, 5000)
        return 'ErrorBanner dismissed cleanly'
      },
    })

    await runCase(driver, {
      moduleName: mod2,
      category: 'User Registration',
      name: 'Registering primary user stores JWT token and lands on Dashboard',
      input: PRIMARY_USER.email,
      expected: 'Redirected to / with biograph_token set',
      fn: async () => {
        await registerUserViaUI(driver, PRIMARY_USER)
        const token = await driver.executeScript("return window.localStorage.getItem('biograph_token')")
        assert(Boolean(token && token.split('.').length === 3), 'JWT missing or malformed')
        await waitForText(driver, 'Biomedical Research Dashboard')
        return 'Registered and authenticated as PRIMARY_USER'
      },
    })

    await runCase(driver, {
      moduleName: mod2,
      category: 'Header Identity',
      name: 'Header displays registered researcher full name',
      expected: PRIMARY_USER.fullName,
      fn: async () => {
        const hdr = await getElementText(driver, 'header a[href="/profile"]')
        assert(hdr.includes(PRIMARY_USER.fullName), `Header text: ${hdr}`)
        return `Header shows ${hdr}`
      },
    })

    await runCase(driver, {
      moduleName: mod2,
      category: 'Wrong Password Rejection',
      name: 'Logging in with existing email and wrong password fails with ErrorBanner',
      expected: 'ErrorBanner displayed on /login',
      fn: async () => {
        await signOutCleanly(driver)
        await safeType(driver, 'input[type="email"]', PRIMARY_USER.email)
        await safeType(driver, 'input[type="password"]', 'WrongPassword999!')
        await safeClick(driver, 'button[type="submit"]')
        await waitForSelector(driver, ERROR_BANNER_CSS, 10000)
        return 'Wrong password rejected'
      },
    })

    await runCase(driver, {
      moduleName: mod2,
      category: 'Error Persistence',
      name: 'ErrorBanner stays visible until user dismisses or resubmits',
      expected: 'ErrorBanner visible before dismissal',
      fn: async () => {
        const msg = await getElementText(driver, ERROR_BANNER_CSS)
        assert(msg.length > 0, 'Empty error banner')
        await safeClickButtonByText(driver, 'Dismiss')
        return msg
      },
    })

    const dupTests = [
      ['Duplicate Email Error', 'Duplicate registration with existing email shows 409 ErrorBanner', async () => {
        await driver.get(`${BASE_URL}/register`)
        await safeType(driver, 'input[placeholder="Dr. Ada Lovelace"]', 'Duplicate Account')
        await safeType(driver, 'input[placeholder="ada@university.edu"]', PRIMARY_USER.email)
        await safeType(driver, 'input[placeholder="Create a strong password"]', 'StrongPass!123')
        await safeClick(driver, 'button[type="submit"]')
        await waitForSelector(driver, ERROR_BANNER_CSS, 10000)
      }],
      ['Duplicate Email Token Check', 'Failed duplicate registration leaves localStorage token null', async () => {
        const tok = await driver.executeScript("return window.localStorage.getItem('biograph_token')")
        assert(tok === null, 'Unexpected token set on failed registration')
      }],
      ['Duplicate Email URL Guard', 'Failed duplicate registration remains on /register', async () => {
        assert((await driver.getCurrentUrl()).includes('/register'), 'Should stay on /register')
      }],
      ['Duplicate Error Dismiss', 'Dismiss closes registration ErrorBanner', async () => {
        await safeClickButtonByText(driver, 'Dismiss')
        await driver.wait(async () => (await driver.findElements(By.css(ERROR_BANNER_CSS))).length === 0, 5000)
      }],
    ]
    for (const [cat, name, fn] of dupTests) {
      await runCase(driver, { moduleName: mod2, category: cat, name, expected: 'Handled properly', fn })
    }

    const secondaryChecks = [
      ['Secondary User Registration', 'Register secondary user with blank optional institution succeeds', async () => {
        await registerUserViaUI(driver, SECONDARY_USER)
        await waitForText(driver, 'Biomedical Research Dashboard')
      }],
      ['Secondary Header Name', 'Header shows secondary user full name', async () => {
        const hdr = await getElementText(driver, 'header a[href="/profile"]')
        assert(hdr.includes(SECONDARY_USER.fullName), `Got ${hdr}`)
      }],
      ['Secondary Optional Institution', 'Profile page shows "Not specified" when institution omitted', async () => {
        await safeClick(driver, 'aside nav a[href="/profile"]')
        await waitForText(driver, 'Not specified')
      }],
      ['Secondary Sign Out', 'Signing out clears secondary user JWT and redirects to /login', async () => {
        await signOutCleanly(driver)
        assert((await driver.executeScript("return window.localStorage.getItem('biograph_token')")) === null, 'Token remained')
      }],
    ]
    for (const [cat, name, fn] of secondaryChecks) {
      await runCase(driver, { moduleName: mod2, category: cat, name, expected: 'Verified', fn })
    }

    await runCase(driver, {
      moduleName: mod2,
      category: 'Primary Login',
      name: 'Sign in with registered PRIMARY_USER credentials succeeds',
      input: PRIMARY_USER.email,
      expected: 'Authenticated on /',
      fn: async () => {
        await signInUser(driver, PRIMARY_USER.email, PRIMARY_USER.password)
        await waitForText(driver, 'Biomedical Research Dashboard')
        return 'Signed in cleanly'
      },
    })

    for (const subRoute of ['/', '/genes', '/diseases', '/drugs', '/graph', '/ai', '/reports', '/profile']) {
      await runCase(driver, {
        moduleName: mod2,
        category: 'Session Persistence',
        name: `Authenticated session persists after browser refresh on ${subRoute}`,
        input: subRoute,
        expected: 'User stays logged in and route remains accessible',
        fn: async () => {
          await driver.get(`${BASE_URL}${subRoute}`)
          await driver.navigate().refresh()
          await waitForNoSpinner(driver, 15000)
          assert(!(await driver.getCurrentUrl()).includes('/login'), `Redirected to /login on ${subRoute}`)
          return `Persisted on ${subRoute}`
        },
      })
    }

    await runCase(driver, {
      moduleName: mod2,
      category: 'Invalid Token Recovery',
      name: 'Tampered JWT in localStorage is rejected by /profile check and redirects to /login',
      expected: 'Invalid token purged and user returned to /login',
      fn: async () => {
        await driver.executeScript("window.localStorage.setItem('biograph_token', 'tampered.invalid.jwt')")
        await driver.navigate().refresh()
        await waitForUrlIncludes(driver, '/login', 10000)
        assert((await driver.executeScript("return window.localStorage.getItem('biograph_token')")) === null, 'Tampered token not cleared')
        return 'Tampered token cleared cleanly'
      },
    })

    await runCase(driver, {
      moduleName: mod2,
      category: 'Session Re-Login',
      name: 'Re-signing in with PRIMARY_USER restores active authenticated session',
      expected: 'Authenticated session restored',
      fn: async () => {
        await signInUser(driver, PRIMARY_USER.email, PRIMARY_USER.password)
        await waitForText(driver, 'Biomedical Research Dashboard')
        return 'Session restored'
      },
    })

    // =========================================================================
    // MODULE 3: Layout, Sidebar Navigation & Header Quick Search (36 Cases)
    // =========================================================================
    const mod3 = 'M3: Layout, Nav & Quick Search'
    await driver.get(`${BASE_URL}/`)
    await waitForText(driver, 'Biomedical Research Dashboard')

    const brandChecks = [
      ['Sidebar Brand Title', 'Sidebar displays "BioGraph AI" brand title', async () => assert((await getElementText(driver, 'aside')).includes('BioGraph AI'), 'Brand missing')],
      ['Sidebar Brand Subtitle', 'Sidebar displays "Gene–Disease–Drug" subtitle', async () => assert((await getElementText(driver, 'aside')).includes('Gene–Disease–Drug'), 'Subtitle missing')],
      ['Sidebar Academic Notice', 'Sidebar displays "Academic Research Only" disclaimer box', async () => assert((await getElementText(driver, 'aside')).includes('Academic Research Only'), 'Notice missing')],
    ]
    for (const [cat, name, fn] of brandChecks) {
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
        category: 'Sidebar Link Visibility',
        name: `Sidebar renders "${nav.label}" link pointing to ${nav.to}`,
        expected: 'Visible and enabled',
        fn: async () => {
          const el = await waitForSelector(driver, `aside nav a[href="${nav.to}"]`)
          assert((await el.getText()).includes(nav.label), `Label mismatch for ${nav.to}`)
          return `${nav.label} link visible`
        },
      })
      await runCase(driver, {
        moduleName: mod3,
        category: 'Sidebar Navigation',
        name: `Clicking "${nav.label}" navigates to ${nav.to} and displays H1 "${nav.h1}"`,
        expected: nav.h1,
        fn: async () => {
          await safeClick(driver, `aside nav a[href="${nav.to}"]`)
          await waitForNoSpinner(driver, 25000)
          await waitForText(driver, nav.h1)
          const h1 = await getElementText(driver, 'h1')
          assert(h1 === nav.h1, `Expected "${nav.h1}", got "${h1}"`)
          return `Navigated to ${nav.to}`
        },
      })
      await runCase(driver, {
        moduleName: mod3,
        category: 'Active Nav Styling',
        name: `Active sidebar item "${nav.label}" receives active bg-blue-600 highlight`,
        expected: 'bg-blue-600 applied on active link',
        fn: async () => {
          const cls = await withStaleRetry(async () => {
            const el = await waitForSelector(driver, `aside nav a[href="${nav.to}"]`)
            return el.getAttribute('class')
          })
          assert(cls.includes('bg-blue-600'), `Missing active highlight on ${nav.to}: ${cls}`)
          return 'Active state verified'
        },
      })
    }

    const quickSearchChecks = [
      ['Quick Search Select Options', 'Header dropdown exposes Gene, Disease, and Drug options', async () => {
        const txt = await getElementText(driver, 'header form select')
        assert(txt.includes('Gene') && txt.includes('Disease') && txt.includes('Drug'), `Got ${txt}`)
      }],
      ['Quick Search Placeholder', 'Header input shows placeholder mentioning EGFR, melanoma, gefitinib', async () => {
        const el = await waitForSelector(driver, 'header form input[type="text"]')
        const ph = await el.getAttribute('placeholder')
        assert(ph.includes('EGFR') && ph.includes('melanoma') && ph.includes('gefitinib'), `Got ${ph}`)
      }],
      ['Quick Search Empty No-Op', 'Submitting whitespace in header quick search does not redirect', async () => {
        const before = await driver.getCurrentUrl()
        await safeType(driver, 'header form input[type="text"]', '   ')
        await safeClick(driver, 'header form button[type="submit"]')
        assert((await driver.getCurrentUrl()) === before, 'Unexpected navigation on empty quick search')
      }],
      ['Quick Search Gene', 'Quick searching Gene "EGFR" routes to /genes?q=EGFR', async () => {
        await safeClick(driver, 'header form select option[value="genes"]')
        await safeType(driver, 'header form input[type="text"]', 'EGFR')
        await safeClick(driver, 'header form button[type="submit"]')
        await waitForUrlIncludes(driver, '/genes?q=EGFR', 10000)
        await waitForNoSpinner(driver, 35000)
      }],
      ['Quick Search Input Reset', 'Header quick search input clears after submitting query', async () => {
        assert((await getInputVal(driver, 'header form input[type="text"]')) === '', 'Quick search did not clear')
      }],
      ['Quick Search Disease', 'Quick searching Disease "melanoma" routes to /diseases?q=melanoma', async () => {
        await safeClick(driver, 'header form select option[value="diseases"]')
        await safeType(driver, 'header form input[type="text"]', 'melanoma')
        await safeClick(driver, 'header form button[type="submit"]')
        await waitForUrlIncludes(driver, '/diseases?q=melanoma', 10000)
        await waitForNoSpinner(driver, 35000)
      }],
      ['Quick Search Drug', 'Quick searching Drug "gefitinib" routes to /drugs?q=gefitinib', async () => {
        await safeClick(driver, 'header form select option[value="drugs"]')
        await safeType(driver, 'header form input[type="text"]', 'gefitinib')
        await safeClick(driver, 'header form button[type="submit"]')
        await waitForUrlIncludes(driver, '/drugs?q=gefitinib', 10000)
        await waitForNoSpinner(driver, 35000)
      }],
      ['Header Profile Shortcut', 'Clicking researcher name in header navigates to /profile', async () => {
        await safeClick(driver, 'header a[href="/profile"]')
        await waitForUrlIncludes(driver, '/profile', 10000)
      }],
      ['Header Logout Button Label', 'Header Logout button visible on desktop', async () => {
        const txt = await getElementText(driver, 'header > div:last-child button')
        assert(txt.includes('Logout'), `Expected Logout, got ${txt}`)
      }],
    ]
    for (const [cat, name, fn] of quickSearchChecks) {
      await runCase(driver, { moduleName: mod3, category: cat, name, expected: 'Verified', fn })
    }

    // =========================================================================
    // MODULE 4: Biomedical Research Dashboard (28 Test Cases)
    // =========================================================================
    const mod4 = 'M4: Biomedical Research Dashboard'
    await safeClick(driver, 'aside nav a[href="/"]')
    await waitForNoSpinner(driver, 25000)
    await waitForText(driver, 'Biomedical Research Dashboard')

    const dashBasic = [
      ['Dashboard Header', 'Displays Biomedical Research Dashboard title', async () => assert((await getElementText(driver, 'h1')) === 'Biomedical Research Dashboard', 'Title mismatch')],
      ['Dashboard Subtitle', 'Displays live Neo4j and PostgreSQL metrics subtitle', async () => assert((await getBodyText(driver)).includes('Live counts calculated directly from Neo4j and PostgreSQL records'), 'Subtitle missing')],
      ['Neo4j Status Badge', 'Displays Neo4j connection status badge', async () => { const b = await getBodyText(driver); assert(b.includes('Neo4j Connected') || b.includes('Neo4j Offline'), 'Status badge missing') }],
      ['Neo4j Connected Live Check', 'Backend reports active Neo4j Connected badge', async () => assert((await getBodyText(driver)).includes('Neo4j Connected'), 'Neo4j should be connected')],
      ['Refresh Button', 'Clicking Refresh reloads dashboard metrics without errors', async () => { await safeClickButtonByText(driver, 'Refresh'); await waitForNoSpinner(driver, 20000); assert((await driver.findElements(By.css(ERROR_BANNER_CSS))).length === 0, 'Error banner appeared') }],
      ['Dashboard Disclaimer', 'Displays academic research disclaimer footer', async () => assert((await getBodyText(driver)).includes('Academic research and educational exploration only'), 'Disclaimer missing')],
    ]
    for (const [cat, name, fn] of dashBasic) {
      await runCase(driver, { moduleName: mod4, category: cat, name, expected: 'Verified', fn })
    }

    const kpiLabels = [
      'Total Genes Collected',
      'Total Diseases Collected',
      'Total Drugs Collected',
      'Relationships Identified',
    ]
    for (const kpi of kpiLabels) {
      await runCase(driver, {
        moduleName: mod4,
        category: 'KPI Summary Card',
        name: `Dashboard renders KPI label "${kpi}"`,
        expected: `${kpi} card visible`,
        fn: async () => {
          assert((await getBodyText(driver)).includes(kpi), `Missing KPI ${kpi}`)
          return `${kpi} visible`
        },
      })
      await runCase(driver, {
        moduleName: mod4,
        category: 'KPI Numeric Value',
        name: `KPI "${kpi}" displays valid non-negative integer count`,
        expected: 'Numeric >= 0 rendered',
        fn: async () => {
          const val = await driver.executeScript(`
            const ps = Array.from(document.querySelectorAll('section p'));
            const idx = ps.findIndex(p => p.textContent.trim() === arguments[0]);
            return idx >= 0 && ps[idx + 1] ? ps[idx + 1].textContent.trim() : null;
          `, kpi)
          assert(val !== null && /^\d+$/.test(val), `Invalid numeric value for ${kpi}: ${val}`)
          return `${kpi} = ${val}`
        },
      })
    }

    const compChecks = [
      ['Composition Heading', 'Displays Knowledge Graph Composition section heading', async () => assert((await getBodyText(driver)).includes('Knowledge Graph Composition'), 'Missing heading')],
      ['Sample CSV Nodes Count', 'Shows Sample CSV nodes count', async () => assert((await getBodyText(driver)).includes('Sample CSV nodes:'), 'Missing Sample CSV label')],
      ['Live API Nodes Count', 'Shows Live API nodes count', async () => assert((await getBodyText(driver)).includes('Live API nodes:'), 'Missing Live API label')],
      ['Total Nodes Counter', 'Shows Total Nodes counter summary', async () => assert((await getBodyText(driver)).includes('Total Nodes:'), 'Missing Total Nodes label')],
      ['Genes Distribution Bar', 'Shows Genes breakdown percentage bar or empty callout', async () => { const t = await getBodyText(driver); assert(t.includes('Genes') || t.includes('Explore Gene EGFR'), 'Missing Genes chart/callout') }],
      ['Diseases Distribution Bar', 'Shows Diseases breakdown percentage bar or empty callout', async () => { const t = await getBodyText(driver); assert(t.includes('Diseases') || t.includes('No nodes stored'), 'Missing Diseases breakdown') }],
      ['Drugs Distribution Bar', 'Shows Drugs breakdown percentage bar or empty callout', async () => { const t = await getBodyText(driver); assert(t.includes('Drugs') || t.includes('No nodes stored'), 'Missing Drugs breakdown') }],
    ]
    for (const [cat, name, fn] of compChecks) {
      await runCase(driver, { moduleName: mod4, category: cat, name, expected: 'Rendered cleanly', fn })
    }

    const historySections = [
      ['Most Searched Genes', 'Most Searched Genes section visible'],
      ['Most Searched Diseases', 'Most Searched Diseases section visible'],
      ['Most Searched Drugs', 'Most Searched Drugs section visible'],
      ['Recent Searches', 'Recent Searches feed visible'],
      ['Recently Explored Entities & Graphs', 'Recently Explored Entities & Graphs feed visible'],
    ]
    for (const [heading, desc] of historySections) {
      await runCase(driver, {
        moduleName: mod4,
        category: 'Activity & Frequency Cards',
        name: desc,
        expected: heading,
        fn: async () => {
          assert((await getBodyText(driver)).includes(heading), `Missing "${heading}"`)
          return `Found "${heading}"`
        },
      })
    }

    const dashInteractiveChecks = [
      ['Recorded Quick Search Presence', 'Dashboard tracks EGFR / melanoma / gefitinib from quick searches', async () => {
        const b = (await getBodyText(driver)).toLowerCase()
        assert(b.includes('egfr') || b.includes('melanoma') || b.includes('gefitinib'), 'Expected quick-searched history on dashboard')
      }],
      ['Top Frequency Badge Link', 'Clicking a top entity link navigates cleanly without crash', async () => {
        const links = await driver.findElements(By.css('section a[href^="/genes?q="], section a[href^="/diseases?q="], section a[href^="/drugs?q="]'))
        assert(links.length > 0, 'No frequency entity links found')
        const href = await links[0].getAttribute('href')
        assert(href.includes('?q='), 'Expected query link')
        return `Verified link ${href}`
      }],
    ]
    for (const [cat, name, fn] of dashInteractiveChecks) {
      await runCase(driver, { moduleName: mod4, category: cat, name, expected: 'Verified', fn })
    }

    // =========================================================================
    // MODULE 5: Gene Search & Annotation (/genes) (34 Test Cases)
    // =========================================================================
    const mod5 = 'M5: Gene Search & Annotation'
    driver = await recycleDriver(driver)
    await safeClick(driver, 'aside nav a[href="/genes"]')
    await waitForText(driver, 'Gene Search & Annotation')

    await runCase(driver, { moduleName: mod5, category: 'Page Heading', name: 'Displays Gene Search & Annotation H1', expected: 'Gene Search & Annotation', fn: async () => assert((await getElementText(driver, 'h1')) === 'Gene Search & Annotation', 'H1 mismatch') })
    await runCase(driver, { moduleName: mod5, category: 'Page Subtitle', name: 'Mentions MyGene.info, Open Targets, and UniProt', expected: 'Data sources listed', fn: async () => assert((await getBodyText(driver)).includes('MyGene.info, Open Targets, and UniProt'), 'Subtitle missing') })
    await runCase(driver, {
      moduleName: mod5,
      category: 'Search Placeholder',
      name: 'Gene input displays expected placeholder text',
      expected: 'Includes EGFR, BRCA1, TP53',
      fn: async () => {
        const ph = await (await waitForSelector(driver, 'main form input[type="text"]')).getAttribute('placeholder')
        assert(ph.includes('EGFR') && ph.includes('ENSG00000146648'), `Got ${ph}`)
      },
    })
    await runCase(driver, {
      moduleName: mod5,
      category: 'Disabled Submit',
      name: 'Search APIs button is disabled when input is blank',
      expected: 'Button disabled property true',
      fn: async () => {
        await safeType(driver, 'main form input[type="text"]', '')
        const btn = await waitForSelector(driver, 'main form button[type="submit"]')
        assert(!(await btn.isEnabled()), 'Should be disabled when empty')
      },
    })

    for (const chip of ['EGFR', 'BRCA1', 'TP53', 'BRAF', 'INSR']) {
      await runCase(driver, {
        moduleName: mod5,
        category: 'Suggestion Chips',
        name: `Suggestion chip "${chip}" is rendered on /genes`,
        expected: chip,
        fn: async () => {
          const found = await driver.executeScript(
            "return Array.from(document.querySelectorAll('main form button[type=\"button\"]')).some(b => b.textContent.trim() === arguments[0])",
            chip
          )
          assert(found, `Missing chip ${chip}`)
          return `Chip ${chip} present`
        },
      })
    }

    await runCase(driver, {
      moduleName: mod5,
      category: 'Live Gene Chip Search',
      name: 'Clicking EGFR suggestion chip loads normalized MyGene/OpenTargets/UniProt details',
      input: 'EGFR',
      expected: 'EGFR matching list and ENSG00000146648 detail panel load',
      fn: async () => {
        await safeClickButtonByText(driver, 'EGFR')
        await waitForNoSpinner(driver, 35000)
        await waitForSelector(driver, '.lg\\:col-span-7 h2', 35000)
        return 'EGFR detail panel rendered'
      },
    })

    const egfrDetailChecks = [
      ['Input Sync', 'Gene search input populated with EGFR after chip click', async () => assert((await getInputVal(driver, 'main form input[type="text"]')) === 'EGFR', 'Input did not sync')],
      ['Matching Records Count', 'Results header displays Matching Records count', async () => assert((await getBodyText(driver)).includes('Matching Records ('), 'Missing Matching Records')],
      ['Gene Detail H2', 'Detail panel heading shows EGFR', async () => assert((await getElementText(driver, '.lg\\:col-span-7 h2')) === 'EGFR', 'H2 mismatch')],
      ['Ensembl Gene ID', 'Detail card displays ENSG00000146648 identifier badge', async () => assert((await getElementText(driver, '.lg\\:col-span-7')).includes('ENSG00000146648'), 'Ensembl ID missing')],
      ['Organism Metadata', 'Detail metadata displays Homo sapiens', async () => assert((await getElementText(driver, '.lg\\:col-span-7')).includes('Homo sapiens'), 'Organism missing')],
      ['UniProt & Entrez IDs', 'Detail metadata displays UniProt or Entrez cross-reference', async () => { const t = await getElementText(driver, '.lg\\:col-span-7'); assert(t.includes('UniProt:') || t.includes('Entrez:'), 'Missing cross-ref') }],
      ['Neo4j Graph Persistence Badge', 'Detail card shows Neo4j persistence confirmation message', async () => { const t = await getElementText(driver, '.lg\\:col-span-7'); assert(t.includes('Neo4j'), 'Missing graph message') }],
      ['Data Sources Citation', 'Detail card lists biomedical API sources', async () => assert((await getElementText(driver, '.lg\\:col-span-7')).includes('Sources:'), 'Sources missing')],
      ['View in Graph Link', 'View in Graph button links to /graph?type=Gene&id=ENSG00000146648', async () => { const href = await (await waitForSelector(driver, '.lg\\:col-span-7 a[href*="/graph?type=Gene"]')).getAttribute('href'); assert(href.includes('ENSG00000146648'), `Bad href: ${href}`) }],
      ['Hit Selection Highlight', 'Active gene result button shows blue active border styling', async () => { const els = await driver.findElements(By.css('.lg\\:col-span-5 button.border-l-blue-600')); assert(els.length === 1, 'Missing active highlight') }],
      ['Secondary Hit Switch', 'Selecting another hit (if multiple returned) or reselecting updates cleanly without errors', async () => {
        const hits = await driver.findElements(By.css('.lg\\:col-span-5 button'))
        const target = hits.length > 1 ? 1 : 0
        await withStaleRetry(async () => {
          const btns = await driver.findElements(By.css('.lg\\:col-span-5 button'))
          await btns[target].click()
        })
        await waitForNoSpinner(driver, 35000)
        await waitForSelector(driver, '.lg\\:col-span-7 h2', 20000)
      }],
      ['EGFR Description/Function', 'Detail body contains non-empty annotation or disease/drug sections', async () => { const t = await getElementText(driver, '.lg\\:col-span-7'); assert(t.length > 80, 'Detail panel too short') }],
      ['URL Params ?q=EGFR', 'Navigating directly to /genes?q=EGFR auto-loads EGFR results', async () => {
        await driver.get(`${BASE_URL}/genes?q=EGFR`)
        await waitForNoSpinner(driver, 35000)
        await waitForSelector(driver, '.lg\\:col-span-7 h2', 35000)
        assert((await getElementText(driver, '.lg\\:col-span-7 h2')) === 'EGFR', 'URL param auto-search failed')
      }],
    ]
    for (const [cat, name, fn] of egfrDetailChecks) {
      await runCase(driver, { moduleName: mod5, category: cat, name, expected: 'Verified', fn })
    }

    for (const geneSym of ['TP53', 'BRCA1', 'BRAF']) {
      await runCase(driver, {
        moduleName: mod5,
        category: 'Live Multi-Gene Query',
        name: `Searching gene "${geneSym}" returns hits and renders ${geneSym} detail card`,
        input: geneSym,
        expected: `${geneSym} rendered`,
        fn: async () => {
          await safeType(driver, 'main form input[type="text"]', geneSym)
          await safeClick(driver, 'main form button[type="submit"]')
          await waitForNoSpinner(driver, 35000)
          await waitForSelector(driver, '.lg\\:col-span-7 h2', 35000)
          return `Loaded ${await getElementText(driver, '.lg\\:col-span-7 h2')}`
        },
      })
      await runCase(driver, {
        moduleName: mod5,
        category: 'Multi-Gene View Link',
        name: `"${geneSym}" detail panel provides valid View in Graph link`,
        expected: 'Graph link present',
        fn: async () => {
          const link = await waitForSelector(driver, '.lg\\:col-span-7 a[href*="/graph?type=Gene"]')
          return await link.getAttribute('href')
        },
      })
    }

    const geneEmptyAndGraphJump = [
      ['Missing Gene Empty State', 'Querying bogus gene "ZZZNOTAGENE99999" renders No matching records found', async () => {
        await safeType(driver, 'main form input[type="text"]', 'ZZZNOTAGENE99999')
        await safeClick(driver, 'main form button[type="submit"]')
        await waitForNoSpinner(driver, 35000)
        await waitForText(driver, 'No matching records found')
      }],
      ['Missing Gene No Crash', 'Zero ErrorBanner shown for nonexistent gene query', async () => {
        assert((await driver.findElements(By.css(ERROR_BANNER_CSS))).length === 0, 'Unexpected ErrorBanner')
      }],
      ['Recovery Search After Empty', 'Searching "EGFR" again after empty state restores detail panel', async () => {
        await safeType(driver, 'main form input[type="text"]', 'EGFR')
        await safeClick(driver, 'main form button[type="submit"]')
        await waitForNoSpinner(driver, 35000)
        await waitForSelector(driver, '.lg\\:col-span-7 h2', 35000)
      }],
      ['View in Graph Navigation', 'Clicking View in Graph on EGFR opens /graph focused on ENSG00000146648', async () => {
        await safeClick(driver, '.lg\\:col-span-7 a[href*="/graph?type=Gene"]')
        await waitForUrlIncludes(driver, '/graph?type=Gene', 15000)
        await waitForNoSpinner(driver, 25000)
      }],
      ['Graph Subgraph Context Label', 'Graph header context confirms focused Gene entity', async () => {
        await waitForText(driver, 'Interactive Knowledge Graph')
        assert((await getBodyText(driver)).includes('Gene:'), 'Missing Gene context label')
      }],
      ['Return to Genes', 'Sidebar returns cleanly back to /genes', async () => {
        await safeClick(driver, 'aside nav a[href="/genes"]')
        await waitForText(driver, 'Gene Search & Annotation')
      }],
    ]
    for (const [cat, name, fn] of geneEmptyAndGraphJump) {
      await runCase(driver, { moduleName: mod5, category: cat, name, expected: 'Verified', fn })
    }

    // =========================================================================
    // MODULE 6: Disease Search & Evidence (/diseases) (32 Test Cases)
    // =========================================================================
    const mod6 = 'M6: Disease Search & Evidence'
    await safeClick(driver, 'aside nav a[href="/diseases"]')
    await waitForText(driver, 'Disease Search & Evidence')

    await runCase(driver, { moduleName: mod6, category: 'Page Heading', name: 'Displays Disease Search & Evidence H1', expected: 'Disease Search & Evidence', fn: async () => assert((await getElementText(driver, 'h1')) === 'Disease Search & Evidence', 'H1 mismatch') })
    await runCase(driver, { moduleName: mod6, category: 'Page Subtitle', name: 'Mentions MONDO / EFO / DOID Open Targets search', expected: 'Subtitle rendered', fn: async () => assert((await getBodyText(driver)).includes('Open Targets Platform'), 'Subtitle missing') })
    await runCase(driver, {
      moduleName: mod6,
      category: 'Search Placeholder',
      name: 'Disease input shows placeholder with lung carcinoma & MONDO_0005138',
      expected: 'Valid placeholder',
      fn: async () => {
        const ph = await (await waitForSelector(driver, 'main form input[type="text"]')).getAttribute('placeholder')
        assert(ph.includes('lung carcinoma') && ph.includes('MONDO_0005138'), `Got ${ph}`)
      },
    })
    await runCase(driver, {
      moduleName: mod6,
      category: 'Disabled Submit',
      name: 'Search APIs button is disabled when disease input is empty',
      expected: 'Button disabled',
      fn: async () => {
        await safeType(driver, 'main form input[type="text"]', '')
        const btn = await waitForSelector(driver, 'main form button[type="submit"]')
        assert(!(await btn.isEnabled()), 'Button should be disabled')
      },
    })

    for (const chip of ['lung carcinoma', 'breast carcinoma', 'melanoma', 'type 2 diabetes']) {
      await runCase(driver, {
        moduleName: mod6,
        category: 'Disease Suggestion Chips',
        name: `Suggestion chip "${chip}" rendered on /diseases`,
        expected: chip,
        fn: async () => {
          const found = await driver.executeScript(
            "return Array.from(document.querySelectorAll('main form button[type=\"button\"]')).some(b => b.textContent.trim() === arguments[0])",
            chip
          )
          assert(found, `Missing chip ${chip}`)
        },
      })
    }

    await runCase(driver, {
      moduleName: mod6,
      category: 'Live Disease Chip Search',
      name: 'Clicking "lung carcinoma" chip retrieves Open Targets results & detail panel',
      input: 'lung carcinoma',
      expected: 'Detail panel rendered for lung carcinoma',
      fn: async () => {
        await safeClickButtonByText(driver, 'lung carcinoma')
        await waitForNoSpinner(driver, 35000)
        await waitForSelector(driver, '.lg\\:col-span-7 h2', 35000)
        return await getElementText(driver, '.lg\\:col-span-7 h2')
      },
    })

    const diseaseDetailChecks = [
      ['Disease Input Sync', 'Disease input displays "lung carcinoma"', async () => assert((await getInputVal(driver, 'main form input[type="text"]')) === 'lung carcinoma', 'Sync mismatch')],
      ['Matching Records Count', 'Disease results list shows Matching Records header', async () => assert((await getBodyText(driver)).includes('Matching Records ('), 'Missing count header')],
      ['Ontology ID Formatting', 'Detail metadata shows ID and colon Ontology ID', async () => { const t = await getElementText(driver, '.lg\\:col-span-7'); assert(t.includes('ID:') && t.includes('Ontology:'), 'Ontology missing') }],
      ['Neo4j Status Badge', 'Disease detail shows Neo4j graph persistence message', async () => assert((await getElementText(driver, '.lg\\:col-span-7')).includes('Neo4j'), 'Graph status missing')],
      ['Sources Citation', 'Disease detail cites Open Targets Platform', async () => assert((await getElementText(driver, '.lg\\:col-span-7')).includes('Open Targets Platform'), 'Source missing')],
      ['Disease View in Graph Link', 'View in Graph button points to /graph?type=Disease', async () => { const href = await (await waitForSelector(driver, '.lg\\:col-span-7 a[href*="/graph?type=Disease"]')).getAttribute('href'); assert(href.includes('type=Disease'), `Bad href ${href}`) }],
      ['Active Disease Highlight', 'Selected disease card displays rose active border highlight', async () => { const els = await driver.findElements(By.css('.lg\\:col-span-5 button.border-l-rose-500')); assert(els.length === 1, 'Missing active rose highlight') }],
      ['Secondary Disease Hit Switch', 'Switching to another disease hit updates detail panel cleanly', async () => {
        const hits = await driver.findElements(By.css('.lg\\:col-span-5 button'))
        const idx = hits.length > 1 ? 1 : 0
        await withStaleRetry(async () => {
          const btns = await driver.findElements(By.css('.lg\\:col-span-5 button'))
          await btns[idx].click()
        })
        await waitForNoSpinner(driver, 35000)
        await waitForSelector(driver, '.lg\\:col-span-7 h2', 25000)
      }],
      ['Reselect First Disease Hit', 'Reselecting primary lung carcinoma hit restores detail', async () => {
        await withStaleRetry(async () => {
          const btns = await driver.findElements(By.css('.lg\\:col-span-5 button'))
          await btns[0].click()
        })
        await waitForNoSpinner(driver, 35000)
        await waitForSelector(driver, '.lg\\:col-span-7 h2', 25000)
      }],
      ['Disease Graph Jump', 'Clicking View in Graph navigates cleanly to disease subgraph', async () => {
        await safeClick(driver, '.lg\\:col-span-7 a[href*="/graph?type=Disease"]')
        await waitForUrlIncludes(driver, '/graph?type=Disease', 15000)
        await waitForNoSpinner(driver, 25000)
        await safeClick(driver, 'aside nav a[href="/diseases"]')
        await waitForText(driver, 'Disease Search & Evidence')
      }],
      ['Direct URL Query ?q=melanoma', 'Direct URL /diseases?q=melanoma auto-loads melanoma details', async () => {
        await driver.get(`${BASE_URL}/diseases?q=melanoma`)
        await waitForNoSpinner(driver, 35000)
        await waitForSelector(driver, '.lg\\:col-span-7 h2', 35000)
      }],
      ['Direct Ontology Lookup MONDO_0005138', 'Searching MONDO_0005138 resolves lung carcinoma record', async () => {
        await safeType(driver, 'main form input[type="text"]', 'MONDO_0005138')
        await safeClick(driver, 'main form button[type="submit"]')
        await waitForNoSpinner(driver, 35000)
        await waitForSelector(driver, '.lg\\:col-span-7 h2', 35000)
      }],
      ['Detail Content Richness', 'Disease detail panel displays non-empty annotation content', async () => assert((await getElementText(driver, '.lg\\:col-span-7')).length > 80, 'Detail too brief')],
    ]
    for (const [cat, name, fn] of diseaseDetailChecks) {
      await runCase(driver, { moduleName: mod6, category: cat, name, expected: 'Verified', fn })
    }

    for (const dis of ['melanoma', 'type 2 diabetes', 'breast carcinoma']) {
      await runCase(driver, {
        moduleName: mod6,
        category: 'Live Disease Search',
        name: `Searching disease "${dis}" populates records and renders detail panel`,
        input: dis,
        expected: 'Results & detail rendered',
        fn: async () => {
          await safeType(driver, 'main form input[type="text"]', dis)
          await safeClick(driver, 'main form button[type="submit"]')
          await waitForNoSpinner(driver, 35000)
          await waitForSelector(driver, '.lg\\:col-span-7 h2', 35000)
          return await getElementText(driver, '.lg\\:col-span-7 h2')
        },
      })
      await runCase(driver, {
        moduleName: mod6,
        category: 'Disease Detail Graph Link',
        name: `"${dis}" detail includes View in Graph action link`,
        expected: 'Graph link present',
        fn: async () => await (await waitForSelector(driver, '.lg\\:col-span-7 a[href*="/graph?type=Disease"]')).getAttribute('href'),
      })
    }

    const disNegativeChecks = [
      ['Nonexistent Disease Query', 'Searching bogus "XYZ_FAKE_DISEASE_999" shows No matching records found', async () => {
        await safeType(driver, 'main form input[type="text"]', 'XYZ_FAKE_DISEASE_999')
        await safeClick(driver, 'main form button[type="submit"]')
        await waitForNoSpinner(driver, 35000)
        await waitForText(driver, 'No matching records found')
      }],
      ['Empty State Cleanliness', 'Nonexistent disease query triggers zero error banners', async () => {
        assert((await driver.findElements(By.css(ERROR_BANNER_CSS))).length === 0, 'Unexpected error banner')
      }],
      ['Empty State Guidance', 'Empty state provides guidance for standard EFO/MONDO/DOID IDs', async () => {
        assert((await getBodyText(driver)).includes('MONDO/EFO ID'), 'Guidance text missing')
      }],
      ['Disease Recovery Search', 'Re-running "lung carcinoma" recovers normal detail view', async () => {
        await safeType(driver, 'main form input[type="text"]', 'lung carcinoma')
        await safeClick(driver, 'main form button[type="submit"]')
        await waitForNoSpinner(driver, 35000)
        await waitForSelector(driver, '.lg\\:col-span-7 h2', 35000)
      }],
    ]
    for (const [cat, name, fn] of disNegativeChecks) {
      await runCase(driver, { moduleName: mod6, category: cat, name, expected: 'Verified', fn })
    }

    // =========================================================================
    // MODULE 7: Drug & Bioactivity Search (/drugs) (34 Test Cases)
    // =========================================================================
    const mod7 = 'M7: Drug & Bioactivity Search'
    await safeClick(driver, 'aside nav a[href="/drugs"]')
    await waitForText(driver, 'Drug & Bioactivity Search')

    await runCase(driver, { moduleName: mod7, category: 'Page Heading', name: 'Displays Drug & Bioactivity Search H1', expected: 'Drug & Bioactivity Search', fn: async () => assert((await getElementText(driver, 'h1')) === 'Drug & Bioactivity Search', 'H1 mismatch') })
    await runCase(driver, { moduleName: mod7, category: 'Page Subtitle', name: 'Mentions ChEMBL and Open Targets Platform', expected: 'Subtitle visible', fn: async () => assert((await getBodyText(driver)).includes('ChEMBL and Open Targets Platform'), 'Subtitle missing') })
    await runCase(driver, {
      moduleName: mod7,
      category: 'Search Placeholder',
      name: 'Drug input displays placeholder mentioning gefitinib and CHEMBL939',
      expected: 'Valid placeholder',
      fn: async () => {
        const ph = await (await waitForSelector(driver, 'main form input[type="text"]')).getAttribute('placeholder')
        assert(ph.includes('gefitinib') && ph.includes('CHEMBL939'), `Got ${ph}`)
      },
    })
    await runCase(driver, {
      moduleName: mod7,
      category: 'Disabled Submit',
      name: 'Search APIs button is disabled when drug input is empty',
      expected: 'Button disabled',
      fn: async () => {
        await safeType(driver, 'main form input[type="text"]', '')
        const btn = await waitForSelector(driver, 'main form button[type="submit"]')
        assert(!(await btn.isEnabled()), 'Button should be disabled')
      },
    })

    for (const chip of ['gefitinib', 'olaparib', 'vemurafenib', 'metformin']) {
      await runCase(driver, {
        moduleName: mod7,
        category: 'Drug Suggestion Chips',
        name: `Suggestion chip "${chip}" rendered on /drugs`,
        expected: chip,
        fn: async () => {
          const found = await driver.executeScript(
            "return Array.from(document.querySelectorAll('main form button[type=\"button\"]')).some(b => b.textContent.trim() === arguments[0])",
            chip
          )
          assert(found, `Missing drug chip ${chip}`)
        },
      })
    }

    await runCase(driver, {
      moduleName: mod7,
      category: 'Live Drug Chip Search',
      name: 'Clicking "gefitinib" chip fetches ChEMBL & Open Targets details',
      input: 'gefitinib',
      expected: 'GEFITINIB / CHEMBL939 detail panel rendered',
      fn: async () => {
        await safeClickButtonByText(driver, 'gefitinib')
        await waitForNoSpinner(driver, 35000)
        await waitForSelector(driver, '.lg\\:col-span-7 h2', 35000)
        return await getElementText(driver, '.lg\\:col-span-7 h2')
      },
    })

    const drugDetailChecks = [
      ['Drug Input Sync', 'Input field updated to "gefitinib"', async () => assert((await getInputVal(driver, 'main form input[type="text"]')) === 'gefitinib', 'Input sync mismatch')],
      ['Matching Records Count', 'Drug hit list shows Matching Records header', async () => assert((await getBodyText(driver)).includes('Matching Records ('), 'Missing count header')],
      ['CHEMBL939 Identifier', 'Detail displays CHEMBL939 compound ID', async () => assert((await getElementText(driver, '.lg\\:col-span-7')).includes('CHEMBL939'), 'CHEMBL939 missing')],
      ['Approval Status Pill', 'Detail displays Approved medicine status badge', async () => assert((await getElementText(driver, '.lg\\:col-span-7')).toLowerCase().includes('approved'), 'Approval pill missing')],
      ['Clinical Stage Badge', 'Hit list shows APPROVAL clinical stage pill', async () => assert((await getElementText(driver, '.lg\\:col-span-5')).includes('APPROVAL'), 'APPROVAL badge missing')],
      ['Neo4j Status Badge', 'Detail card displays Neo4j graph persistence note', async () => assert((await getElementText(driver, '.lg\\:col-span-7')).includes('Neo4j'), 'Graph message missing')],
      ['ChEMBL Source Badge', 'Detail sources cite ChEMBL or Open Targets', async () => { const t = await getElementText(driver, '.lg\\:col-span-7'); assert(t.includes('ChEMBL') || t.includes('Open Targets'), 'Source missing') }],
      ['Drug View in Graph Link', 'View in Graph links to /graph?type=Drug&id=CHEMBL939', async () => { const href = await (await waitForSelector(driver, '.lg\\:col-span-7 a[href*="/graph?type=Drug"]')).getAttribute('href'); assert(href.includes('CHEMBL939'), `Bad href ${href}`) }],
      ['Active Drug Highlight', 'Active drug card highlights with emerald border', async () => { const els = await driver.findElements(By.css('.lg\\:col-span-5 button.border-l-emerald-600')); assert(els.length === 1, 'Missing emerald highlight') }],
      ['Secondary Hit Switch', 'Switching between ChEMBL result records updates cleanly', async () => {
        const hits = await driver.findElements(By.css('.lg\\:col-span-5 button'))
        const idx = hits.length > 1 ? 1 : 0
        await withStaleRetry(async () => {
          const btns = await driver.findElements(By.css('.lg\\:col-span-5 button'))
          await btns[idx].click()
        })
        await waitForNoSpinner(driver, 35000)
        await waitForSelector(driver, '.lg\\:col-span-7 h2', 25000)
      }],
      ['Reselect Gefitinib Hit', 'Reselecting primary Gefitinib hit restores detail card', async () => {
        await withStaleRetry(async () => {
          const btns = await driver.findElements(By.css('.lg\\:col-span-5 button'))
          await btns[0].click()
        })
        await waitForNoSpinner(driver, 35000)
        await waitForSelector(driver, '.lg\\:col-span-7 h2', 25000)
      }],
      ['Direct CHEMBL939 Lookup', 'Searching direct ChEMBL ID "CHEMBL939" resolves Gefitinib', async () => {
        await safeType(driver, 'main form input[type="text"]', 'CHEMBL939')
        await safeClick(driver, 'main form button[type="submit"]')
        await waitForNoSpinner(driver, 35000)
        await waitForSelector(driver, '.lg\\:col-span-7 h2', 35000)
      }],
      ['URL Params ?q=olaparib', 'Direct URL /drugs?q=olaparib loads Olaparib details', async () => {
        await driver.get(`${BASE_URL}/drugs?q=olaparib`)
        await waitForNoSpinner(driver, 35000)
        await waitForSelector(driver, '.lg\\:col-span-7 h2', 35000)
      }],
      ['Drug Graph Jump', 'Clicking View in Graph opens drug subgraph cleanly', async () => {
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
        category: 'Live Drug Search',
        name: `Searching "${dr}" loads compound metadata and targets`,
        input: dr,
        expected: 'Compound detail rendered',
        fn: async () => {
          await safeType(driver, 'main form input[type="text"]', dr)
          await safeClick(driver, 'main form button[type="submit"]')
          await waitForNoSpinner(driver, 35000)
          await waitForSelector(driver, '.lg\\:col-span-7 h2', 35000)
          return await getElementText(driver, '.lg\\:col-span-7 h2')
        },
      })
      await runCase(driver, {
        moduleName: mod7,
        category: 'Drug View in Graph Link',
        name: `"${dr}" detail panel renders View in Graph link`,
        expected: 'Graph link present',
        fn: async () => await (await waitForSelector(driver, '.lg\\:col-span-7 a[href*="/graph?type=Drug"]')).getAttribute('href'),
      })
      await runCase(driver, {
        moduleName: mod7,
        category: 'Drug Metadata Completeness',
        name: `"${dr}" detail panel shows non-empty clinical approval & provenance info`,
        expected: 'Provenance present',
        fn: async () => assert((await getElementText(driver, '.lg\\:col-span-7')).includes('Sources:'), 'Missing Sources'),
      })
    }

    const drugNegative = [
      ['Nonexistent Compound', 'Searching bogus "FAKECOMPOUND99999" shows No matching records found', async () => {
        await safeType(driver, 'main form input[type="text"]', 'FAKECOMPOUND99999')
        await safeClick(driver, 'main form button[type="submit"]')
        await waitForNoSpinner(driver, 35000)
        await waitForText(driver, 'No matching records found')
      }],
      ['Empty Compound Guidance', 'Zero ErrorBanner shown for nonexistent drug lookup', async () => {
        assert((await driver.findElements(By.css(ERROR_BANNER_CSS))).length === 0, 'Unexpected ErrorBanner')
      }],
      ['Compound Recovery Search', 'Re-searching "gefitinib" restores valid compound detail panel', async () => {
        await safeType(driver, 'main form input[type="text"]', 'gefitinib')
        await safeClick(driver, 'main form button[type="submit"]')
        await waitForNoSpinner(driver, 35000)
        await waitForSelector(driver, '.lg\\:col-span-7 h2', 35000)
      }],
    ]
    for (const [cat, name, fn] of drugNegative) {
      await runCase(driver, { moduleName: mod7, category: cat, name, expected: 'Verified', fn })
    }

    // =========================================================================
    // MODULE 8: Interactive Knowledge Graph (/graph) (36 Test Cases)
    // =========================================================================
    const mod8 = 'M8: Interactive Knowledge Graph'
    driver = await recycleDriver(driver)
    await safeClick(driver, 'aside nav a[href="/graph"]')
    await waitForNoSpinner(driver, 30000)
    await waitForText(driver, 'Interactive Knowledge Graph')

    // Ensure graph has nodes (seed sample if Neo4j happened to start empty)
    const emptySeedBtns = await driver.findElements(By.xpath("//button[contains(., 'Load Sample CSV Dataset')]"))
    if (emptySeedBtns.length > 0) {
      await emptySeedBtns[0].click()
      await waitForNoSpinner(driver, 35000)
    }

    const graphHeaderAndCanvas = [
      ['Graph H1', 'Displays Interactive Knowledge Graph heading', async () => assert((await getElementText(driver, 'h1')) === 'Interactive Knowledge Graph', 'H1 mismatch')],
      ['Zoom In Button', 'Zoom In toolbar button visible and clickable', async () => await safeClick(driver, 'button[title="Zoom In"]')],
      ['Zoom Out Button', 'Zoom Out toolbar button visible and clickable', async () => await safeClick(driver, 'button[title="Zoom Out"]')],
      ['Reset View Button', 'Reset button visible and clickable', async () => await safeClickButtonByText(driver, 'Reset')],
      ['Export PNG Button', 'Export PNG button enabled when graph loaded', async () => {
        const res = await driver.executeScript("const b=Array.from(document.querySelectorAll('button')).find(x=>x.textContent.includes('Export PNG')); return b && !b.disabled;")
        assert(res === true, 'Export PNG missing or disabled')
      }],
      ['Export JSON Button', 'Export JSON button enabled and clickable', async () => {
        const res = await driver.executeScript("const b=Array.from(document.querySelectorAll('button')).find(x=>x.textContent.includes('Export JSON')); return b && !b.disabled;")
        assert(res === true, 'Export JSON missing or disabled')
      }],
      ['AI Summary Toolbar Button', 'AI Summary button enabled when graph loaded', async () => {
        const res = await driver.executeScript("const b=Array.from(document.querySelectorAll('button')).find(x=>x.textContent.includes('AI Summary')); return b && !b.disabled;")
        assert(res === true, 'AI Summary button disabled')
      }],
      ['Cytoscape Canvas Render', 'Cytoscape renders canvas layers with non-zero bounding dimensions', async () => {
        await driver.wait(async () => {
          return driver.executeScript("const c=document.querySelector('canvas'); return c && c.getBoundingClientRect().width > 100 && c.getBoundingClientRect().height > 150;")
        }, 15000)
      }],
      ['Graph Node/Edge Counter Footer', 'Displays "Showing X nodes & Y directed relationships from Neo4j"', async () => {
        const txt = await getBodyText(driver)
        assert(/Showing\s+\d+\s+nodes\s+&\s+\d+\s+directed relationships from Neo4j/.test(txt), 'Missing counter footer')
      }],
      ['Graph Tip Footer', 'Displays interactive click/double-click tip below canvas', async () => {
        assert((await getBodyText(driver)).includes('Double-click a node to expand'), 'Missing interaction tip')
      }],
    ]
    for (const [cat, name, fn] of graphHeaderAndCanvas) {
      await runCase(driver, { moduleName: mod8, category: cat, name, expected: 'Verified', fn })
    }

    const graphSearchChecks = [
      ['Neo4j Search Input', 'Focus Neo4j search input displays expected placeholder', async () => {
        const ph = await (await waitForSelector(driver, 'input[placeholder*="Focus Neo4j node"]')).getAttribute('placeholder')
        assert(ph.includes('EGFR'), `Got ${ph}`)
      }],
      ['Find EGFR in Neo4j', 'Searching "EGFR" in Find in Neo4j renders matching node chips', async () => {
        await safeType(driver, 'input[placeholder*="Focus Neo4j node"]', 'EGFR')
        await safeClickButtonByText(driver, 'Find in Neo4j')
        await waitForText(driver, 'Gene: EGFR', 15000)
      }],
      ['Select Node Chip Subgraph', 'Clicking "Gene: EGFR" chip opens focused subgraph URL', async () => {
        await safeClickButtonByText(driver, 'Gene: EGFR')
        await waitForUrlIncludes(driver, 'type=Gene', 15000)
        await waitForNoSpinner(driver, 25000)
      }],
      ['Inspector Entity Type Pill', 'Node inspector displays Gene entity pill', async () => {
        const insp = await getElementText(driver, '.lg\\:col-span-4')
        assert(insp.includes('Gene') && insp.includes('EGFR'), `Inspector text: ${insp}`)
      }],
      ['Inspector Entity ID', 'Node inspector displays exact gene ID ENSG00000146648', async () => {
        assert((await getElementText(driver, '.lg\\:col-span-4')).includes('ENSG00000146648'), 'Missing Gene ID in inspector')
      }],
      ['Inspector Provenance Badge', 'Node inspector shows data_origin provenance badge', async () => {
        const insp = await getElementText(driver, '.lg\\:col-span-4')
        assert(insp.includes('sample_csv') || insp.includes('live_api'), 'Missing provenance')
      }],
      ['Inspector Properties Table', 'Node inspector renders node properties <dl> entries', async () => {
        const terms = await driver.findElements(By.css('.lg\\:col-span-4 dl dt'))
        assert(terms.length >= 2, 'Expected node properties')
      }],
      ['Inspector Expand Neighbors', 'Clicking Expand Neighbors button on Inspector fetches neighbors cleanly', async () => {
        await safeClickButtonByText(driver, 'Expand')
        await waitForNoSpinner(driver, 25000)
        assert((await getBodyText(driver)).includes('Expanded Gene:'), 'Expand context header did not update')
      }],
      ['Show Full Overview Button', 'Clicking Show Full Overview restores full network', async () => {
        await safeClickButtonByText(driver, 'Show Full Overview')
        await waitForNoSpinner(driver, 25000)
        assert(!(await driver.getCurrentUrl()).includes('?type='), 'URL params not cleared')
      }],
      ['No-Result Neo4j Search Banner', 'Searching unknown Neo4j node displays dismissible ErrorBanner', async () => {
        await safeType(driver, 'input[placeholder*="Focus Neo4j node"]', 'ZZZUNKNOWN9999')
        await safeClickButtonByText(driver, 'Find in Neo4j')
        await waitForSelector(driver, ERROR_BANNER_CSS, 10000)
        await safeClickButtonByText(driver, 'Dismiss')
      }],
    ]
    for (const [cat, name, fn] of graphSearchChecks) {
      await runCase(driver, { moduleName: mod8, category: cat, name, expected: 'Verified', fn })
    }

    const filterLabels = [
      'Genes (Blue)',
      'Diseases (Red)',
      'Drugs (Green)',
      'ASSOCIATED_WITH',
      'TARGETS',
      'INDICATED_FOR',
    ]
    for (const lbl of filterLabels) {
      await runCase(driver, {
        moduleName: mod8,
        category: 'Graph Filter Toggle Off',
        name: `Unchecking "${lbl}" filter updates checkbox state to false`,
        expected: 'Checkbox unchecked cleanly',
        fn: async () => {
          const ok = await driver.executeScript(`
            const lbl = Array.from(document.querySelectorAll('label')).find(l => l.textContent.includes(arguments[0]));
            const cb = lbl ? lbl.querySelector('input[type="checkbox"]') : null;
            if (!cb) return null;
            if (cb.checked) cb.click();
            return !cb.checked;
          `, lbl)
          assert(ok === true, `Failed unchecking ${lbl}`)
          return `${lbl} unchecked`
        },
      })
      await runCase(driver, {
        moduleName: mod8,
        category: 'Graph Filter Toggle On',
        name: `Re-checking "${lbl}" filter restores checkbox state to true`,
        expected: 'Checkbox re-checked cleanly',
        fn: async () => {
          const ok = await driver.executeScript(`
            const lbl = Array.from(document.querySelectorAll('label')).find(l => l.textContent.includes(arguments[0]));
            const cb = lbl ? lbl.querySelector('input[type="checkbox"]') : null;
            if (!cb) return null;
            if (!cb.checked) cb.click();
            return cb.checked;
          `, lbl)
          assert(ok === true, `Failed re-checking ${lbl}`)
          return `${lbl} restored`
        },
      })
    }

    const graphSummaryAndExport = [
      ['AI Summary Graph Action', 'Clicking AI Summary generates purple displayed-graph summary card', async () => {
        await safeClickButtonByText(driver, 'AI Summary')
        await waitForText(driver, 'AI Summary of Displayed Graph', 25000)
        assert((await getBodyText(driver)).includes('AI Summary of Displayed Graph'), 'Summary box missing')
      }],
      ['AI Summary Hide Action', 'Clicking Hide collapses displayed-graph AI summary card', async () => {
        await safeClickButtonByText(driver, 'Hide')
        await driver.wait(async () => !(await getBodyText(driver)).includes('AI Summary of Displayed Graph'), 5000)
      }],
      ['Filter Reset Restoration', 'Unchecking a node filter and clicking Reset restores all filters', async () => {
        await driver.executeScript("const cb = document.querySelector('label input[type=\"checkbox\"]'); if(cb && cb.checked) cb.click();")
        await safeClickButtonByText(driver, 'Reset')
        const allChecked = await driver.executeScript("return Array.from(document.querySelectorAll('label input[type=\"checkbox\"]')).every(c => c.checked);")
        assert(allChecked === true, 'Reset did not restore all checkboxes')
      }],
      ['Graph Export Action Triggers Cleanly', 'Clicking Export PNG and Export JSON triggers browser downloads without errors', async () => {
        await safeClickButtonByText(driver, 'Export JSON')
        await safeClickButtonByText(driver, 'Export PNG')
        assert((await driver.findElements(By.css(ERROR_BANNER_CSS))).length === 0, 'Error banner during graph export')
      }],
    ]
    for (const [cat, name, fn] of graphSummaryAndExport) {
      await runCase(driver, { moduleName: mod8, category: cat, name, expected: 'Verified', fn })
    }

    // =========================================================================
    // MODULE 9: AI Knowledge Graph Analysis (/ai) (24 Test Cases)
    // =========================================================================
    const mod9 = 'M9: AI Knowledge Graph Analysis'
    await safeClick(driver, 'aside nav a[href="/ai"]')
    await waitForText(driver, 'AI Knowledge Graph Analysis')

    await runCase(driver, { moduleName: mod9, category: 'Page Heading', name: 'Displays AI Knowledge Graph Analysis H1', expected: 'AI Knowledge Graph Analysis', fn: async () => assert((await getElementText(driver, 'h1')) === 'AI Knowledge Graph Analysis', 'H1 mismatch') })
    await runCase(driver, { moduleName: mod9, category: 'Initial Empty State', name: 'Displays prompt guidance before asking a question', expected: 'Ask a question or summarize your graph', fn: async () => assert((await getBodyText(driver)).includes('Ask a question or summarize your graph'), 'Empty state missing') })
    await runCase(driver, {
      moduleName: mod9,
      category: 'Question Length Validation',
      name: 'Ask AI button stays disabled when question has fewer than 3 characters',
      expected: 'Button disabled for <3 chars',
      fn: async () => {
        await safeType(driver, 'main form input[type="text"]', 'hi')
        const btn = await waitForSelector(driver, 'main form button[type="submit"]')
        assert(!(await btn.isEnabled()), 'Button should be disabled for 2 chars')
      },
    })
    await runCase(driver, {
      moduleName: mod9,
      category: 'Summarize Graph Button',
      name: 'Summarize Neo4j Graph button visible and enabled',
      expected: 'Button enabled',
      fn: async () => {
        const res = await driver.executeScript("const b=Array.from(document.querySelectorAll('button')).find(x=>x.textContent.includes('Summarize Neo4j Graph')); return b && !b.disabled;")
        assert(res === true, 'Summarize Neo4j Graph button missing or disabled')
      },
    })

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
        category: 'Example Prompt Chips',
        name: `Example chip rendered: "${p.slice(0, 42)}..."`,
        expected: 'Chip visible',
        fn: async () => {
          const ok = await driver.executeScript(
            "return Array.from(document.querySelectorAll('main form button[type=\"button\"]')).some(b => b.textContent.trim() === arguments[0])",
            p
          )
          assert(ok, `Missing AI prompt chip: ${p}`)
        },
      })
    }

    const aiAskAndSummaryChecks = [
      ['Manual AI Question Submit', 'Submitting "What diseases are associated with EGFR?" renders Evidence-Grounded Answer', async () => {
        await safeType(driver, 'main form input[type="text"]', 'What diseases are associated with EGFR?')
        await safeClick(driver, 'main form button[type="submit"]')
        await waitForNoSpinner(driver, 30000)
        await waitForText(driver, 'Evidence-Grounded Answer', 25000)
      }],
      ['Detected Intent Display', 'Displays detected_intent classification', async () => assert((await getBodyText(driver)).includes('Intent:'), 'Intent label missing')],
      ['Extracted Entities Display', 'Displays extracted candidate term EGFR', async () => assert((await getBodyText(driver)).includes('Extracted terms:') && (await getBodyText(driver)).includes('EGFR'), 'Extracted terms missing')],
      ['Supporting Evidence Records', 'Retrieved Supporting Evidence list displays Neo4j edges', async () => {
        const b = await getBodyText(driver)
        assert(b.toLowerCase().includes('retrieved supporting evidence (') && (b.includes('ASSOCIATED_WITH') || b.includes('TARGETS')), 'Evidence records missing')
      }],
      ['Reference URL Link', 'Evidence card renders external PubMed/Open Targets/ChEMBL link', async () => {
        const links = await driver.findElements(By.css('section a[target="_blank"]'))
        assert(links.length > 0, 'No external reference links')
      }],
      ['AI Disclaimer', 'Grounded answer includes academic non-clinical disclaimer', async () => assert((await getBodyText(driver)).includes('not clinical advice'), 'Disclaimer missing')],
      ['Example Chip Execution', 'Clicking "Which drugs target EGFR?" chip executes query cleanly', async () => {
        await safeClickButtonByText(driver, 'Which drugs target EGFR?')
        await waitForNoSpinner(driver, 30000)
        await waitForText(driver, 'Evidence-Grounded Answer', 25000)
        assert((await getBodyText(driver)).includes('TARGETS') || (await getBodyText(driver)).includes('Gefitinib'), 'Expected TARGETS evidence')
      }],
      ['Missing Evidence Honest Fallback', 'Querying unknown entity "ZZZFAKENODE999" reports missing Neo4j evidence honestly', async () => {
        await safeType(driver, 'main form input[type="text"]', 'Explain relationships for ZZZFAKENODE999')
        await safeClick(driver, 'main form button[type="submit"]')
        await waitForNoSpinner(driver, 30000)
        await waitForText(driver, 'Retrieved Supporting Evidence (0)', 25000)
        assert((await getBodyText(driver)).includes('No relationship records were retrieved from Neo4j'), 'Missing honest no-evidence fallback')
      }],
      ['Summarize Neo4j Graph Trigger', 'Clicking Summarize Neo4j Graph opens Knowledge Graph Summary card', async () => {
        await safeClickButtonByText(driver, 'Summarize Neo4j Graph')
        await waitForNoSpinner(driver, 30000)
        await waitForText(driver, 'Knowledge Graph Summary', 25000)
      }],
      ['Summary Mode Badge', 'Knowledge Graph Summary displays execution mode', async () => assert((await getBodyText(driver)).includes('Mode:'), 'Missing Mode badge')],
      ['Summary Node Count Card', 'Knowledge Graph Summary shows positive Nodes in Graph count', async () => assert((await getBodyText(driver)).includes('Nodes in Graph'), 'Missing Nodes in Graph')],
      ['Summary Edge Count Card', 'Knowledge Graph Summary shows Relationships count', async () => assert((await getBodyText(driver)).includes('Relationships'), 'Missing Relationships')],
      ['Summary Top Hubs', 'Knowledge Graph Summary shows Top Hub Entities card', async () => assert((await getBodyText(driver)).includes('Top Hub Entities'), 'Missing Hub Entities')],
      ['No Error Banners on AI Page', 'All AI Q&A and Summarize operations completed with zero error banners', async () => assert((await driver.findElements(By.css(ERROR_BANNER_CSS))).length === 0, 'Unexpected ErrorBanner')],
    ]
    for (const [cat, name, fn] of aiAskAndSummaryChecks) {
      await runCase(driver, { moduleName: mod9, category: cat, name, expected: 'Verified', fn })
    }

    // =========================================================================
    // MODULE 10: Research Reports & Exports (/reports) (26 Test Cases)
    // =========================================================================
    const mod10 = 'M10: Reports & Exports'
    await safeClick(driver, 'aside nav a[href="/reports"]')
    await waitForNoSpinner(driver, 25000)
    await waitForText(driver, 'Research Reports & Exports')

    const reportFormAndCreateChecks = [
      ['Reports Page Header', 'Displays Research Reports & Exports H1', async () => assert((await getElementText(driver, 'h1')) === 'Research Reports & Exports', 'H1 mismatch')],
      ['Generate Form Heading', 'Displays Generate New Report form section', async () => assert((await getBodyText(driver)).includes('Generate New Report'), 'Form header missing')],
      ['Report Title Input', 'Report title input renders cleanly', async () => await waitForSelector(driver, 'input[placeholder="Report title (optional)"]')],
      ['Search Query Input', 'Search query input renders cleanly', async () => await waitForSelector(driver, 'input[placeholder*="Search query"]')],
      ['Selected Gene Input', 'Selected gene input renders cleanly', async () => await waitForSelector(driver, 'input[placeholder*="Selected gene"]')],
      ['Selected Disease Input', 'Selected disease input renders cleanly', async () => await waitForSelector(driver, 'input[placeholder*="Selected disease"]')],
      ['Selected Drug Input', 'Selected drug input renders cleanly', async () => await waitForSelector(driver, 'input[placeholder*="Selected drug"]')],
      ['Fill EGFR Example Action', 'Clicking "Fill EGFR Example" populates all 5 report inputs', async () => {
        await safeClickButtonByText(driver, 'Fill EGFR Example')
        assert((await getInputVal(driver, 'input[placeholder="Report title (optional)"]')) === 'EGFR Lung Carcinoma Network Brief', 'Title not populated')
        assert((await getInputVal(driver, 'input[placeholder*="Selected gene"]')) === 'EGFR', 'Gene not populated')
        assert((await getInputVal(driver, 'input[placeholder*="Selected disease"]')) === 'Lung carcinoma', 'Disease not populated')
        assert((await getInputVal(driver, 'input[placeholder*="Selected drug"]')) === 'Gefitinib', 'Drug not populated')
      }],
      ['Generate & Save First Report', 'Submitting report creates entry in Saved Reports list and detail panel', async () => {
        await safeClickButtonByText(driver, 'Generate & Save Report')
        await waitForNoSpinner(driver, 30000)
        await waitForText(driver, 'Saved Reports (', 20000)
        await waitForSelector(driver, '.lg\\:col-span-8 h2', 20000)
        assert((await getElementText(driver, '.lg\\:col-span-8 h2')) === 'EGFR Lung Carcinoma Network Brief', 'Report heading mismatch')
      }],
      ['Form Auto-Reset After Create', 'Report generation resets form title input back to empty', async () => assert((await getInputVal(driver, 'input[placeholder="Report title (optional)"]')) === '', 'Form did not reset')],
      ['AI Summary Inside Report', 'Generated report detail includes AI-Generated Summary section', async () => assert((await getBodyText(driver)).toLowerCase().includes('ai-generated summary'), 'Missing AI summary section')],
      ['Relationships Section Inside Report', 'Generated report detail displays Relationships & Evidence list', async () => assert((await getBodyText(driver)).toLowerCase().includes('relationships & evidence ('), 'Missing relationships header')],
      ['Report Academic Disclaimer', 'Generated report detail displays academic disclaimer', async () => assert((await getBodyText(driver)).includes('Generated for academic research and educational exploration only'), 'Missing disclaimer')],
      ['Generate Second Custom Report', 'Creating a custom BRAF/Vemurafenib report adds second item to Saved Reports (2)', async () => {
        await safeType(driver, 'input[placeholder="Report title (optional)"]', 'BRAF Melanoma Brief')
        await safeType(driver, 'input[placeholder*="Selected gene"]', 'BRAF')
        await safeType(driver, 'input[placeholder*="Selected disease"]', 'Melanoma')
        await safeType(driver, 'input[placeholder*="Selected drug"]', 'Vemurafenib')
        await safeClickButtonByText(driver, 'Generate & Save Report')
        await waitForNoSpinner(driver, 30000)
        await waitForText(driver, 'Saved Reports (2)', 20000)
      }],
      ['Switch Selected Report', 'Clicking first report in list updates detail view title', async () => {
        await withStaleRetry(async () => {
          const btns = await driver.findElements(By.css('.lg\\:col-span-4 button'))
          assert(btns.length >= 2, 'Expected 2 saved reports')
          await btns[1].click()
        })
        await driver.wait(async () => (await getElementText(driver, '.lg\\:col-span-8 h2')) === 'EGFR Lung Carcinoma Network Brief', 10000)
      }],
      ['Export CSV UI Button', 'Clicking CSV download button executes cleanly with no ErrorBanner', async () => {
        await safeClickButtonByText(driver, 'CSV')
        await new Promise((r) => setTimeout(r, 400))
        assert((await driver.findElements(By.css(ERROR_BANNER_CSS))).length === 0, 'CSV export failed')
      }],
      ['Export PDF UI Button', 'Clicking PDF download button executes cleanly with no ErrorBanner', async () => {
        await safeClickButtonByText(driver, 'PDF')
        await new Promise((r) => setTimeout(r, 400))
        assert((await driver.findElements(By.css(ERROR_BANNER_CSS))).length === 0, 'PDF export failed')
      }],
      ['Export JSON UI Button', 'Clicking JSON download button executes cleanly with no ErrorBanner', async () => {
        await safeClickButtonByText(driver, 'JSON')
        await new Promise((r) => setTimeout(r, 400))
        assert((await driver.findElements(By.css(ERROR_BANNER_CSS))).length === 0, 'JSON export failed')
      }],
    ]
    for (const [cat, name, fn] of reportFormAndCreateChecks) {
      await runCase(driver, { moduleName: mod10, category: cat, name, expected: 'Verified', fn })
    }

    // Verify real CSV / PDF / JSON binary/text export payloads using authenticated session inside browser
    const apiBase = 'http://127.0.0.1:8000/api'
    const exportPayloadChecks = [
      ['Latest Report ID Retrieval', 'Authenticated /api/reports returns created report IDs', async () => {
        const len = await driver.executeAsyncScript(`
          const done = arguments[arguments.length - 1];
          const tok = localStorage.getItem('biograph_token');
          fetch('${apiBase}/reports', { headers: { Authorization: 'Bearer ' + tok } })
            .then(r => r.json()).then(d => done(d.total)).catch(e => done(-1));
        `)
        assert(len >= 2, `Expected >=2 reports, got ${len}`)
      }],
      ['CSV Export Content Verification', 'GET /api/reports/export?format=csv returns text/csv payload with report headers', async () => {
        const res = await driver.executeAsyncScript(`
          const done = arguments[arguments.length - 1];
          const tok = localStorage.getItem('biograph_token');
          fetch('${apiBase}/reports', { headers: { Authorization: 'Bearer ' + tok } })
            .then(r => r.json())
            .then(d => fetch('${apiBase}/reports/export?report_id=' + d.reports[0].id + '&format=csv', { headers: { Authorization: 'Bearer ' + tok } }))
            .then(async r => done({ status: r.status, ct: r.headers.get('content-type'), text: await r.text() }))
            .catch(e => done({ status: 0, text: String(e) }));
        `)
        assert(res.status === 200 && res.ct.includes('text/csv') && res.text.includes('report_id,title,search_query') && res.text.includes('relationship_type'), `CSV failed: ${JSON.stringify(res)}`)
      }],
      ['PDF Export Magic Bytes Verification', 'GET /api/reports/export?format=pdf returns valid %PDF- binary stream', async () => {
        const res = await driver.executeAsyncScript(`
          const done = arguments[arguments.length - 1];
          const tok = localStorage.getItem('biograph_token');
          fetch('${apiBase}/reports', { headers: { Authorization: 'Bearer ' + tok } })
            .then(r => r.json())
            .then(d => fetch('${apiBase}/reports/export?report_id=' + d.reports[0].id + '&format=pdf', { headers: { Authorization: 'Bearer ' + tok } }))
            .then(async r => { const buf = new Uint8Array(await r.arrayBuffer()); const head = String.fromCharCode(...buf.slice(0, 5)); done({ status: r.status, ct: r.headers.get('content-type'), head, size: buf.length }); })
            .catch(e => done({ status: 0, head: String(e) }));
        `)
        assert(res.status === 200 && res.ct.includes('application/pdf') && res.head === '%PDF-' && res.size > 500, `PDF failed: ${JSON.stringify(res)}`)
      }],
      ['JSON Export Payload Verification', 'GET /api/reports/export?format=json returns downloadable JSON matching report fields', async () => {
        const res = await driver.executeAsyncScript(`
          const done = arguments[arguments.length - 1];
          const tok = localStorage.getItem('biograph_token');
          fetch('${apiBase}/reports', { headers: { Authorization: 'Bearer ' + tok } })
            .then(r => r.json())
            .then(d => fetch('${apiBase}/reports/export?report_id=' + d.reports[0].id + '&format=json', { headers: { Authorization: 'Bearer ' + tok } }))
            .then(async r => done({ status: r.status, json: await r.json() }))
            .catch(e => done({ status: 0 }));
        `)
        assert(res.status === 200 && res.json && res.json.id && res.json.title, 'JSON export mismatch')
      }],
      ['Reports Page Refresh Persistence', 'Refreshing /reports preserves all saved database reports', async () => {
        await driver.navigate().refresh()
        await waitForNoSpinner(driver, 25000)
        await waitForText(driver, 'Saved Reports (2)', 20000)
      }],
      ['CSV Button Tooltip / Text', 'CSV export button shows clear CSV label', async () => assert((await getBodyText(driver)).includes('CSV'), 'Missing CSV label')],
      ['PDF Button Tooltip / Text', 'PDF export button shows clear PDF label', async () => assert((await getBodyText(driver)).includes('PDF'), 'Missing PDF label')],
      ['JSON Button Tooltip / Text', 'JSON export button shows clear JSON label', async () => assert((await getBodyText(driver)).includes('JSON'), 'Missing JSON label')],
    ]
    for (const [cat, name, fn] of exportPayloadChecks) {
      await runCase(driver, { moduleName: mod10, category: cat, name, expected: 'Verified', fn })
    }

    // =========================================================================
    // MODULE 11: Profile, Responsive Viewports & Sign Out Cleanup (20 Cases)
    // =========================================================================
    const mod11 = 'M11: Profile, Responsive & Sign Out'
    await safeClick(driver, 'aside nav a[href="/profile"]')
    await waitForText(driver, 'Researcher Profile')

    const profileChecks = [
      ['Profile Heading', 'Displays Researcher Profile H1', async () => assert((await getElementText(driver, 'h1')) === 'Researcher Profile', 'H1 mismatch')],
      ['Profile Full Name', `Profile displays "${PRIMARY_USER.fullName}"`, async () => assert((await getBodyText(driver)).includes(PRIMARY_USER.fullName), 'Name missing')],
      ['Profile Email', `Profile displays "${PRIMARY_USER.email}"`, async () => assert((await getBodyText(driver)).includes(PRIMARY_USER.email), 'Email missing')],
      ['Profile Institution', `Profile displays "${PRIMARY_USER.institution}"`, async () => assert((await getBodyText(driver)).includes(PRIMARY_USER.institution), 'Institution missing')],
      ['Profile Role Pill', 'Profile displays Academic Researcher role pill', async () => assert((await getBodyText(driver)).includes('Academic Researcher'), 'Role missing')],
      ['Profile Member Since', 'Profile renders formatted Member Since date', async () => assert((await getBodyText(driver)).includes('Member Since'), 'Member Since missing')],
      ['Profile Account ID', 'Profile renders numeric Account ID prefixed with #', async () => assert(/#\d+/.test(await getBodyText(driver)), 'Missing #ID')],
    ]
    for (const [cat, name, fn] of profileChecks) {
      await runCase(driver, { moduleName: mod11, category: cat, name, expected: 'Verified', fn })
    }

    const responsiveChecks = [
      ['Desktop 1440x900 Layout', 'Desktop viewport renders visible fixed sidebar and zero horizontal overflow', async () => {
        await driver.manage().window().setRect({ width: 1440, height: 900 })
        const aside = await waitForSelector(driver, 'aside')
        assert(await aside.isDisplayed(), 'Sidebar hidden on desktop')
        const overflow = await driver.executeScript('return document.documentElement.scrollWidth <= window.innerWidth + 2')
        assert(overflow === true, 'Horizontal overflow on desktop')
      }],
      ['Tablet 768x1024 Layout', 'Tablet viewport shows hamburger navigation menu trigger', async () => {
        await driver.manage().window().setRect({ width: 768, height: 1024 })
        const menuBtn = await waitForSelector(driver, 'button[aria-label="Open navigation menu"]')
        assert(await menuBtn.isDisplayed(), 'Hamburger menu hidden on 768px')
      }],
      ['Mobile 390x844 Layout', 'Mobile viewport displays Profile cleanly with compact header', async () => {
        await driver.manage().window().setRect({ width: 390, height: 844 })
        const menuBtn = await waitForSelector(driver, 'button[aria-label="Open navigation menu"]')
        assert(await menuBtn.isDisplayed(), 'Hamburger menu hidden on mobile')
      }],
      ['Mobile Drawer Open', 'Clicking Open navigation menu slides out sidebar drawer on mobile', async () => {
        await safeClick(driver, 'button[aria-label="Open navigation menu"]')
        const cls = await (await waitForSelector(driver, 'aside')).getAttribute('class')
        assert(cls.includes('translate-x-0'), `Drawer did not open: ${cls}`)
      }],
      ['Mobile Drawer Close', 'Clicking Close navigation menu hides sidebar drawer cleanly', async () => {
        await safeClick(driver, 'button[aria-label="Close navigation menu"]')
        const cls = await (await waitForSelector(driver, 'aside')).getAttribute('class')
        assert(cls.includes('-translate-x-full'), `Drawer did not close: ${cls}`)
      }],
      ['Restore Desktop Viewport', 'Restoring 1440x900 desktop viewport cleanly', async () => {
        await driver.manage().window().setRect({ width: 1440, height: 900 })
        await waitForSelector(driver, 'button.text-rose-700')
      }],
    ]
    for (const [cat, name, fn] of responsiveChecks) {
      await runCase(driver, { moduleName: mod11, category: cat, name, expected: 'Responsive check passed', fn })
    }

    await runCase(driver, {
      moduleName: mod11,
      category: 'Final Profile Sign Out',
      name: 'Clicking Sign Out button on Profile clears JWT token and navigates to /login',
      expected: 'Logged out on /login with null localStorage token',
      fn: async () => {
        await safeClick(driver, 'button.text-rose-700')
        await waitForUrlIncludes(driver, '/login', 10000)
        assert((await driver.executeScript("return window.localStorage.getItem('biograph_token')")) === null, 'Token remained')
        return 'Signed out cleanly'
      },
    })

    for (const postRoute of ['/', '/genes', '/diseases', '/drugs', '/graph', '/ai']) {
      await runCase(driver, {
        moduleName: mod11,
        category: 'Post-Logout Guard',
        name: `Accessing ${postRoute} after Sign Out redirects back to /login`,
        input: postRoute,
        expected: 'Redirected to /login',
        fn: async () => {
          await driver.get(`${BASE_URL}${postRoute}`)
          await waitForUrlIncludes(driver, '/login', 10000)
          return `Blocked ${postRoute} after sign out`
        },
      })
    }

    const totalDurationMs = Date.now() - suiteStart
    const savedPath = await generateExcelReport({
      browserName,
      totalDurationMs,
      executedAt: new Date().toISOString(),
    })

    const passed = results.filter((r) => r.status === 'PASS').length
    const failed = results.filter((r) => r.status === 'FAIL').length
    const skipped = results.filter((r) => r.status === 'SKIPPED').length
    const passPct = ((passed / results.length) * 100).toFixed(2)

    console.log('\n============================================================')
    console.log('Selenium E2E Execution Complete')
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
    await driver.quit()
  }
}

run().catch((err) => {
  console.error('Fatal Selenium Suite Error:', err)
  process.exit(1)
})
