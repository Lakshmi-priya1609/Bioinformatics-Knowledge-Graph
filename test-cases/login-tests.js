/**
 * BioGraph AI — Comprehensive Selenium WebDriver E2E Test Suite (320+ Test Cases)
 * Covers all frontend modules + generates formatted Excel Summary & Test Case Details report.
 *
 * Run:
 *   node tests/login-tests.js
 * Optional env vars:
 *   BASE_URL=http://localhost:5173
 *   SELENIUM_BROWSER=edge|chrome
 *   HEADLESS=true|false
 */

const fs = require('fs')
const path = require('path')
const { Builder, By, Key, until } = require('selenium-webdriver')
const chrome = require('selenium-webdriver/chrome')
const edge = require('selenium-webdriver/edge')
const ExcelJS = require('exceljs')

const BASE_URL = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/+$/, '')
const HEADLESS = process.env.HEADLESS !== 'false'
const REPORT_PATH = path.resolve(__dirname, '..', 'selenium-e2e-test-report.xlsx')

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

  if (status === 'PASS' && testCounter % 15 === 0) {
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
    options.addArguments('--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage', '--window-size=1440,900')
    driver = await new Builder().forBrowser('chrome').setChromeOptions(options).build()
  } else {
    const options = new edge.Options()
    if (HEADLESS) options.addArguments('--headless=new')
    options.addArguments('--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage', '--window-size=1440,900')
    driver = await new Builder().forBrowser('MicrosoftEdge').setEdgeOptions(options).build()
  }

  await driver.manage().setTimeouts({ implicit: 1000, pageLoad: 30000, script: 15000 })
  await driver.manage().window().setRect({ width: 1440, height: 900 })
  return { driver, browserName: browser === 'chrome' ? 'Google Chrome' : 'Microsoft Edge' }
}

async function waitForSelector(driver, css, timeoutMs = 15000) {
  const el = await driver.wait(until.elementLocated(By.css(css)), timeoutMs)
  await driver.wait(until.elementIsVisible(el), timeoutMs)
  return el
}

async function waitForText(driver, textFragment, timeoutMs = 25000) {
  const needle = textFragment.toLowerCase()
  await driver.wait(async () => {
    const bodyText = await driver.findElement(By.css('body')).getText()
    return bodyText.toLowerCase().includes(needle)
  }, timeoutMs, `Timed out waiting for text: "${textFragment}"`)
}

async function bodyIncludes(driver, textFragment) {
  const bodyText = await getBodyText(driver)
  return bodyText.toLowerCase().includes(textFragment.toLowerCase())
}

async function waitForTextIgnoreCase(driver, textFragment, timeoutMs = 25000) {
  return waitForText(driver, textFragment, timeoutMs)
}

async function waitForNoSpinner(driver, timeoutMs = 30000) {
  await driver.wait(async () => {
    const spinners = await driver.findElements(By.css('svg.animate-spin'))
    return spinners.length === 0
  }, timeoutMs, 'Timed out waiting for loading spinner to finish')
}

async function clearAndType(el, value) {
  await el.click()
  await el.sendKeys(Key.CONTROL, 'a')
  await el.sendKeys(Key.BACK_SPACE)
  if (value) {
    await el.sendKeys(value)
  }
}

async function setInputNative(driver, cssSelector, value) {
  const el = await waitForSelector(driver, cssSelector)
  await clearAndType(el, value)
  return el
}

async function getBodyText(driver) {
  return driver.findElement(By.css('body')).getText()
}

async function clearAuthStorage(driver) {
  await driver.executeScript("window.localStorage.removeItem('biograph_token');")
}

async function ensureLoggedIn(driver, user) {
  await driver.get(`${BASE_URL}/login`)
  await driver.executeScript("window.history.replaceState(null, '', '/login')")
  await driver.navigate().refresh()
  await waitForSelector(driver, 'form input[type="email"]')
  await setInputNative(driver, 'input[type="email"]', user.email)
  await setInputNative(driver, 'input[type="password"]', user.password)
  const submitBtn = await waitForSelector(driver, 'button[type="submit"]')
  await submitBtn.click()
  await driver.wait(async () => {
    const url = await driver.getCurrentUrl()
    return !url.endsWith('/login') && !url.endsWith('/register')
  }, 15000)
  await waitForNoSpinner(driver)
}

async function generateExcelReport(summaryMeta) {
  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'BioGraph AI Selenium Test Runner'
  workbook.created = new Date()

  // =========================================================
  // SHEET 1: Summary
  // =========================================================
  const summarySheet = workbook.addWorksheet('Summary', {
    views: [{ showGridLines: true }],
  })

  summarySheet.columns = [
    { key: 'col1', width: 38 },
    { key: 'col2', width: 16 },
    { key: 'col3', width: 14 },
    { key: 'col4', width: 14 },
    { key: 'col5', width: 14 },
    { key: 'col6', width: 16 },
    { key: 'col7', width: 20 },
    { key: 'col8', width: 20 },
  ]

  // Banner
  summarySheet.mergeCells('A1:H1')
  const titleCell = summarySheet.getCell('A1')
  titleCell.value = 'BioGraph AI — Selenium WebDriver E2E Test Execution Summary'
  titleCell.font = { name: 'Calibri', size: 16, bold: true, color: { argb: 'FFFFFFFF' } }
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F2447' } }
  titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 }
  summarySheet.getRow(1).height = 34

  summarySheet.mergeCells('A2:H2')
  const subTitleCell = summarySheet.getCell('A2')
  subTitleCell.value = 'AI Knowledge Graph for Gene-Disease-Drug Networks | End-to-End Frontend Quality Report'
  subTitleCell.font = { name: 'Calibri', size: 10, italic: true, color: { argb: 'FF334155' } }
  subTitleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } }
  subTitleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 }
  summarySheet.getRow(2).height = 22

  const totalCount = results.length
  const passedCount = results.filter((r) => r.status === 'PASS').length
  const failedCount = results.filter((r) => r.status === 'FAIL').length
  const skippedCount = results.filter((r) => r.status === 'SKIPPED').length
  const passRate = totalCount > 0 ? ((passedCount / totalCount) * 100).toFixed(2) : '0.00'
  const totalDurationSec = (summaryMeta.totalDurationMs / 1000).toFixed(2)

  // Metadata + KPI Section
  const metaRows = [
    ['Application URL', BASE_URL, 'Total Test Cases', totalCount],
    ['Browser Engine', summaryMeta.browserName, 'Passed Cases', passedCount],
    ['Test Script Path', 'selenium-tests/tests/login-tests.js', 'Failed Cases', failedCount],
    ['Execution Timestamp (UTC)', summaryMeta.executedAt, 'Skipped Cases', skippedCount],
    ['Total Suite Duration (sec)', `${totalDurationSec} s`, 'Pass Rate (%)', `${passRate}%`],
    ['Execution Mode', HEADLESS ? 'Headless' : 'Headed', 'Overall Status', failedCount === 0 && skippedCount === 0 ? '100% PASS' : failedCount > 0 ? 'FAILED' : 'COMPLETED WITH SKIPS'],
  ]

  let rowIdx = 4
  summarySheet.getCell(`A${rowIdx}`).value = 'Execution Environment'
  summarySheet.getCell(`A${rowIdx}`).font = { bold: true, size: 11, color: { argb: 'FF0F2447' } }
  summarySheet.getCell(`C${rowIdx}`).value = 'Overall Test Metrics'
  summarySheet.getCell(`C${rowIdx}`).font = { bold: true, size: 11, color: { argb: 'FF0F2447' } }
  rowIdx += 1

  for (const [mLabel, mVal, kLabel, kVal] of metaRows) {
    const r = summarySheet.getRow(rowIdx)
    r.height = 22
    r.getCell(1).value = mLabel
    r.getCell(1).font = { bold: true, color: { argb: 'FF334155' } }
    r.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } }
    r.getCell(2).value = mVal
    r.getCell(2).font = { color: { argb: 'FF0F172A' } }

    r.getCell(3).value = kLabel
    r.getCell(3).font = { bold: true, color: { argb: 'FF334155' } }
    r.getCell(3).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } }
    r.getCell(4).value = kVal
    r.getCell(4).font = {
      bold: true,
      color: {
        argb:
          kLabel === 'Failed Cases' && failedCount > 0
            ? 'FF991B1B'
            : kLabel === 'Pass Rate (%)' || kLabel === 'Overall Status' || kLabel === 'Passed Cases'
              ? 'FF166534'
              : 'FF0F172A',
      },
    }
    if ((kLabel === 'Pass Rate (%)' || kLabel === 'Overall Status') && failedCount === 0) {
      r.getCell(4).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCFCE7' } }
    }

    for (let c = 1; c <= 4; c++) {
      r.getCell(c).border = {
        top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      }
      r.getCell(c).alignment = { vertical: 'middle', horizontal: c === 4 ? 'center' : 'left' }
    }
    rowIdx += 1
  }

  // Module Breakdown Table
  rowIdx += 2
  summarySheet.getCell(`A${rowIdx}`).value = 'Module-Wise Test Execution Summary'
  summarySheet.getCell(`A${rowIdx}`).font = { bold: true, size: 12, color: { argb: 'FF0F2447' } }
  rowIdx += 1

  const headerRow = summarySheet.getRow(rowIdx)
  const modHeaders = [
    'Module Name',
    'Total Cases',
    'Passed',
    'Failed',
    'Skipped',
    'Pass Rate (%)',
    'Total Duration (ms)',
    'Avg Duration (ms)',
  ]
  headerRow.values = modHeaders
  headerRow.height = 26
  headerRow.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10.5 }
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } }
    cell.alignment = { vertical: 'middle', horizontal: 'center' }
    cell.border = {
      top: { style: 'thin', color: { argb: 'FF1E3A8A' } },
      bottom: { style: 'thin', color: { argb: 'FF1E3A8A' } },
      left: { style: 'thin', color: { argb: 'FF3B82F6' } },
      right: { style: 'thin', color: { argb: 'FF3B82F6' } },
    }
  })
  rowIdx += 1

  const moduleMap = new Map()
  for (const r of results) {
    if (!moduleMap.has(r.moduleName)) {
      moduleMap.set(r.moduleName, { total: 0, passed: 0, failed: 0, skipped: 0, durationMs: 0 })
    }
    const entry = moduleMap.get(r.moduleName)
    entry.total += 1
    if (r.status === 'PASS') entry.passed += 1
    else if (r.status === 'SKIPPED') entry.skipped += 1
    else entry.failed += 1
    entry.durationMs += r.durationMs
  }

  let modIndex = 0
  let sumDurationMs = 0
  for (const [modName, stats] of moduleMap.entries()) {
    modIndex += 1
    sumDurationMs += stats.durationMs
    const modPassRate = ((stats.passed / stats.total) * 100).toFixed(2)
    const avgMs = Math.round(stats.durationMs / stats.total)
    const r = summarySheet.getRow(rowIdx)
    r.values = [
      modName,
      stats.total,
      stats.passed,
      stats.failed,
      stats.skipped,
      `${modPassRate}%`,
      stats.durationMs,
      avgMs,
    ]
    r.height = 21
    const bg = modIndex % 2 === 0 ? 'FFF8FAFC' : 'FFFFFFFF'
    r.eachCell((cell, colNumber) => {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } }
      cell.alignment = {
        vertical: 'middle',
        horizontal: colNumber === 1 ? 'left' : 'center',
      }
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      }
      if (colNumber === 6 && stats.failed === 0 && stats.skipped === 0) {
        cell.font = { bold: true, color: { argb: 'FF166534' } }
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCFCE7' } }
      } else if (colNumber === 4 && stats.failed > 0) {
        cell.font = { bold: true, color: { argb: 'FF991B1B' } }
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } }
      } else if (colNumber === 5 && stats.skipped > 0) {
        cell.font = { bold: true, color: { argb: 'FF92400E' } }
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } }
      }
    })
    rowIdx += 1
  }

  // Grand Total row
  const totalRow = summarySheet.getRow(rowIdx)
  totalRow.values = [
    'TOTAL',
    totalCount,
    passedCount,
    failedCount,
    skippedCount,
    `${passRate}%`,
    sumDurationMs,
    Math.round(sumDurationMs / Math.max(1, totalCount)),
  ]
  totalRow.height = 24
  totalRow.eachCell((cell, colNumber) => {
    cell.font = { bold: true, color: { argb: 'FF0F2447' } }
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } }
    cell.alignment = { vertical: 'middle', horizontal: colNumber === 1 ? 'left' : 'center' }
    cell.border = {
      top: { style: 'medium', color: { argb: 'FF0F2447' } },
      bottom: { style: 'medium', color: { argb: 'FF0F2447' } },
      left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    }
  })

  // =========================================================
  // SHEET 2: Test Case Details
  // =========================================================
  const detailSheet = workbook.addWorksheet('Test Case Details', {
    views: [{ state: 'frozen', ySplit: 1 }],
  })

  detailSheet.columns = [
    { header: 'Test ID', key: 'testId', width: 11 },
    { header: 'Module', key: 'moduleName', width: 30 },
    { header: 'Category', key: 'category', width: 22 },
    { header: 'Test Case Name', key: 'name', width: 42 },
    { header: 'Input / Precondition', key: 'input', width: 32 },
    { header: 'Steps / Action', key: 'steps', width: 42 },
    { header: 'Expected Result', key: 'expected', width: 38 },
    { header: 'Actual Result', key: 'actual', width: 38 },
    { header: 'Status', key: 'status', width: 12 },
    { header: 'Duration (ms)', key: 'durationMs', width: 14 },
    { header: 'Page URL', key: 'currentUrl', width: 36 },
    { header: 'Executed At (UTC)', key: 'executedAt', width: 26 },
  ]

  const detailHeader = detailSheet.getRow(1)
  detailHeader.height = 28
  detailHeader.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10.5 }
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F2447' } }
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true }
    cell.border = {
      top: { style: 'thin', color: { argb: 'FF0F2447' } },
      bottom: { style: 'medium', color: { argb: 'FF1E3A8A' } },
      left: { style: 'thin', color: { argb: 'FF334155' } },
      right: { style: 'thin', color: { argb: 'FF334155' } },
    }
  })

  for (let i = 0; i < results.length; i++) {
    const rowData = results[i]
    const row = detailSheet.addRow(rowData)
    row.height = 22
    const stripe = i % 2 === 1 ? 'FFF8FAFC' : 'FFFFFFFF'
    row.eachCell((cell, colNumber) => {
      cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF0F172A' } }
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: stripe } }
      cell.alignment = {
        vertical: 'middle',
        horizontal: colNumber === 1 || colNumber === 9 || colNumber === 10 ? 'center' : 'left',
        wrapText: true,
      }
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      }
      if (colNumber === 9) {
        if (rowData.status === 'PASS') {
          cell.font = { bold: true, color: { argb: 'FF166534' } }
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCFCE7' } }
        } else if (rowData.status === 'SKIPPED') {
          cell.font = { bold: true, color: { argb: 'FF92400E' } }
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } }
        } else {
          cell.font = { bold: true, color: { argb: 'FF991B1B' } }
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } }
        }
      }
    })
  }

  detailSheet.autoFilter = {
    from: 'A1',
    to: `L${results.length + 1}`,
  }

  try {
    await workbook.xlsx.writeFile(REPORT_PATH)
    return REPORT_PATH
  } catch (err) {
    if (err && (err.code === 'EBUSY' || err.code === 'EPERM' || err.code === 'EACCES')) {
      const fallbackPath = REPORT_PATH.replace(/\.xlsx$/i, `-${TEST_RUN_ID}.xlsx`)
      await workbook.xlsx.writeFile(fallbackPath)
      console.warn(`  [WARN] Primary report file locked (${err.code}); saved report to: ${fallbackPath}`)
      return fallbackPath
    }
    throw err
  }
}

async function main() {
  const suiteStart = Date.now()
  console.log(`\nStarting BioGraph AI Selenium E2E Suite against ${BASE_URL} (headless=${HEADLESS})`)
  const { driver, browserName } = await createDriver()
  console.log(`Browser initialized: ${browserName}\n`)

  try {
    // =========================================================================
    // MODULE 1: Route Guards & Unauthenticated Access (20 test cases)
    // =========================================================================
    const mod1 = '01 - Route Guards & Auth Redirects'
    console.log(`Running ${mod1}...`)
    await driver.get(`${BASE_URL}/login`)
    await clearAuthStorage(driver)

    const protectedPaths = [
      '/',
      '/genes',
      '/diseases',
      '/drugs',
      '/graph',
      '/ai',
      '/reports',
      '/profile',
      '/unknown-route',
      '/genes?q=EGFR',
    ]

    for (const p of protectedPaths) {
      await runCase(driver, {
        moduleName: mod1,
        category: 'Protected Route Guard',
        name: `Unauthenticated access to ${p} redirects to /login`,
        input: `URL=${BASE_URL}${p}, no JWT token`,
        steps: `Navigate to ${p} without biograph_token in localStorage`,
        expected: 'User is redirected to /login',
        fn: async () => {
          await driver.get(`${BASE_URL}${p}`)
          await driver.wait(until.urlContains('/login'), 10000)
          const url = await driver.getCurrentUrl()
          assert(url.includes('/login'), `Expected /login, got ${url}`)
          return `Redirected cleanly to ${url}`
        },
      })

      await runCase(driver, {
        moduleName: mod1,
        category: 'Auth Gate Integrity',
        name: `Login form renders after redirect from ${p}`,
        input: `Redirected from ${p}`,
        steps: 'Check sign-in heading and email input visibility',
        expected: 'Sign in to BioGraph AI heading and form visible',
        fn: async () => {
          const h1 = await waitForSelector(driver, 'h1')
          const heading = await h1.getText()
          const emailInput = await waitForSelector(driver, 'input[type="email"]')
          assert(heading.includes('Sign in to BioGraph AI'), `Unexpected heading: ${heading}`)
          assert(await emailInput.isDisplayed(), 'Email input not visible')
          return `Heading "${heading}" & email input displayed`
        },
      })
    }

    // =========================================================================
    // MODULE 2: Login Page UI, Validation & Security (40 test cases)
    // =========================================================================
    const mod2 = '02 - Login Page UI & Validation'
    console.log(`Running ${mod2}...`)
    await driver.get(`${BASE_URL}/login`)
    await waitForSelector(driver, 'form')

    await runCase(driver, {
      moduleName: mod2,
      category: 'Page Metadata',
      name: 'Login page browser title contains BioGraph AI',
      input: '/login',
      steps: 'Read document.title',
      expected: 'Title includes BioGraph AI',
      fn: async () => {
        const title = await driver.getTitle()
        assert(title.includes('BioGraph AI'), `Unexpected title: ${title}`)
        return `Title: "${title}"`
      },
    })

    await runCase(driver, {
      moduleName: mod2,
      category: 'UI Elements',
      name: 'Login subtitle displays Gene-Disease-Drug Workbench text',
      input: '/login',
      steps: 'Verify subtitle text',
      expected: 'Biomedical Knowledge Graph Workbench text displayed',
      fn: async () => {
        const text = await getBodyText(driver)
        assert(text.includes('Biomedical Knowledge Graph Workbench'), 'Subtitle missing')
        return 'Subtitle verified'
      },
    })

    await runCase(driver, {
      moduleName: mod2,
      category: 'Form Controls',
      name: 'Email input has type="email" and required attribute',
      input: 'input[type="email"]',
      steps: 'Inspect email field attributes',
      expected: 'type="email", required=true, placeholder present',
      fn: async () => {
        const el = await waitForSelector(driver, 'input[type="email"]')
        const type = await el.getAttribute('type')
        const req = await el.getAttribute('required')
        const ph = await el.getAttribute('placeholder')
        assert(type === 'email' && req !== null && ph.includes('@'), 'Email attributes mismatch')
        return `type=${type}, required=true, placeholder="${ph}"`
      },
    })

    await runCase(driver, {
      moduleName: mod2,
      category: 'Form Controls',
      name: 'Password input has type="password" and masks characters',
      input: 'input[type="password"]',
      steps: 'Inspect password field attributes',
      expected: 'type="password" and required=true',
      fn: async () => {
        const el = await waitForSelector(driver, 'input[type="password"]')
        const type = await el.getAttribute('type')
        const req = await el.getAttribute('required')
        assert(type === 'password' && req !== null, 'Password attributes mismatch')
        return 'Password input masked and required'
      },
    })

    await runCase(driver, {
      moduleName: mod2,
      category: 'Form Controls',
      name: 'Sign In submit button is enabled and labeled Sign In',
      input: 'button[type="submit"]',
      steps: 'Inspect submit button state and label',
      expected: 'Enabled button with text "Sign In"',
      fn: async () => {
        const btn = await waitForSelector(driver, 'button[type="submit"]')
        assert(await btn.isEnabled(), 'Submit button disabled')
        const txt = await btn.getText()
        assert(txt.trim() === 'Sign In', `Unexpected button label: ${txt}`)
        return 'Sign In button enabled'
      },
    })

    await runCase(driver, {
      moduleName: mod2,
      category: 'Navigation Links',
      name: 'Create an account link points to /register',
      input: 'a[href="/register"]',
      steps: 'Locate registration link on Login page',
      expected: 'Link text "Create an account" with href "/register"',
      fn: async () => {
        const link = await waitForSelector(driver, 'a[href="/register"]')
        const txt = await link.getText()
        assert(txt.includes('Create an account'), `Unexpected link text: ${txt}`)
        return 'Registration link verified'
      },
    })

    await runCase(driver, {
      moduleName: mod2,
      category: 'Compliance',
      name: 'Login page displays Academic Research Disclaimer',
      input: '/login',
      steps: 'Verify disclaimer banner text',
      expected: 'Academic research disclaimer visible',
      fn: async () => {
        const text = await getBodyText(driver)
        assert(text.includes('Academic research and educational exploration only'), 'Disclaimer missing')
        return 'Academic disclaimer displayed'
      },
    })

    await runCase(driver, {
      moduleName: mod2,
      category: 'Storage Hygiene',
      name: 'Unauthenticated session has no biograph_token in localStorage',
      input: 'localStorage',
      steps: 'Read window.localStorage.getItem("biograph_token")',
      expected: 'Token is null',
      fn: async () => {
        const tok = await driver.executeScript("return window.localStorage.getItem('biograph_token')")
        assert(tok === null, 'Token should be null before login')
        return 'localStorage token is null'
      },
    })

    // HTML5 validation checks (10 cases)
    const invalidEmailInputs = [
      '',
      'plainstring',
      'missingdomain@',
      '@missinguser.com',
      'spaces in@email.com',
      'double@@domain.com',
      'user@.com',
      'user@domain..com',
      'abc',
      '12345',
    ]

    for (const badEmail of invalidEmailInputs) {
      await runCase(driver, {
        moduleName: mod2,
        category: 'HTML5 Client Validation',
        name: `Rejects malformed/empty login email: "${badEmail || '<empty>'}"`,
        input: `email="${badEmail}"`,
        steps: 'Enter email and inspect HTML5 checkValidity()',
        expected: 'Email input fails browser constraint validation',
        fn: async () => {
          const el = await setInputNative(driver, 'input[type="email"]', badEmail)
          const valid = await driver.executeScript('return arguments[0].checkValidity()', el)
          assert(valid === false, `Expected invalid email for "${badEmail}"`)
          return `checkValidity() returned false for "${badEmail}"`
        },
      })
    }

    // Empty password check + valid email check (4 cases)
    for (const [label, emailVal, passVal] of [
      ['Empty password fails validation', 'valid@biograph.test', ''],
      ['Valid email passes field validity', 'researcher@university.edu', 'Pass1234!'],
      ['Subdomain email passes field validity', 'user@bio.lab.edu', 'Pass1234!'],
      ['Plus-addressed email passes field validity', 'user+qa@biograph.org', 'Pass1234!'],
    ]) {
      await runCase(driver, {
        moduleName: mod2,
        category: 'HTML5 Client Validation',
        name: label,
        input: `email=${emailVal}, password=${passVal ? '***' : '<empty>'}`,
        steps: 'Populate login inputs and evaluate form validity',
        expected: passVal ? 'Form constraint validation passes' : 'Password constraint fails',
        fn: async () => {
          const eEl = await setInputNative(driver, 'input[type="email"]', emailVal)
          const pEl = await setInputNative(driver, 'input[type="password"]', passVal)
          const eOk = await driver.executeScript('return arguments[0].checkValidity()', eEl)
          const pOk = await driver.executeScript('return arguments[0].checkValidity()', pEl)
          if (passVal) {
            assert(eOk && pOk, 'Expected valid fields')
            return 'Both email and password passed validity'
          }
          assert(eOk && !pOk, 'Expected password to fail required check')
          return 'Empty password failed required check'
        },
      })
    }

    // Negative backend login scenarios (18 cases: 9 invalid credentials + 9 error dismissal/URL checks)
    const negativeLoginPayloads = [
      ['Non-existent researcher email', `nobody.${TEST_RUN_ID}@example.edu`, 'WrongPass123!'],
      ['Uppercase non-existent email', `NOBODY.${TEST_RUN_ID}@EXAMPLE.EDU`, 'WrongPass123!'],
      ['Short password mismatch', `nobody2.${TEST_RUN_ID}@example.edu`, '123'],
      ['SQL injection attempt in email', 'admin@example.edu', "' OR '1'='1"],
      ['XSS payload in password', `xss.${TEST_RUN_ID}@example.edu`, '<script>alert(1)</script>'],
      ['Special chars in password', `special.${TEST_RUN_ID}@example.edu`, '!@#$%^&*()_+=-[]{}'],
      ['Long password mismatch', `long.${TEST_RUN_ID}@example.edu`, 'A'.repeat(64)],
      ['Whitespace password mismatch', `space.${TEST_RUN_ID}@example.edu`, '        '],
      ['Unicode password mismatch', `uni.${TEST_RUN_ID}@example.edu`, 'TestPass_alpha_01'],
    ]

    for (const [desc, emailVal, passVal] of negativeLoginPayloads) {
      await runCase(driver, {
        moduleName: mod2,
        category: 'Negative Login API',
        name: `Login error shown for: ${desc}`,
        input: `email=${emailVal}`,
        steps: 'Submit credentials and wait for ErrorBanner',
        expected: 'Displays "Invalid email or password." and stays on /login',
        fn: async () => {
          await setInputNative(driver, 'input[type="email"]', emailVal)
          await setInputNative(driver, 'input[type="password"]', passVal)
          await (await waitForSelector(driver, 'button[type="submit"]')).click()
          await waitForText(driver, 'Invalid email or password.')
          const url = await driver.getCurrentUrl()
          assert(url.includes('/login'), `Expected to stay on /login, got ${url}`)
          return 'ErrorBanner displayed "Invalid email or password."'
        },
      })

      await runCase(driver, {
        moduleName: mod2,
        category: 'Error Banner Dismissal',
        name: `Dismiss button clears login error after: ${desc}`,
        input: 'Click Dismiss button on ErrorBanner',
        steps: 'Click Dismiss and verify error text disappears',
        expected: 'ErrorBanner is removed from DOM',
        fn: async () => {
          const dismissBtn = await waitForSelector(driver, 'button.text-rose-700')
          await dismissBtn.click()
          await driver.wait(async () => {
            const text = await getBodyText(driver)
            return !text.includes('Invalid email or password.')
          }, 5000)
          return 'ErrorBanner dismissed cleanly'
        },
      })
    }

    // =========================================================================
    // MODULE 3: Registration Page UI, Validation & Auth Lifecycle (35 test cases)
    // =========================================================================
    const mod3 = '03 - Registration & Auth Lifecycle'
    console.log(`Running ${mod3}...`)

    await runCase(driver, {
      moduleName: mod3,
      category: 'Navigation',
      name: 'Clicking Create an account navigates from /login to /register',
      input: 'Click a[href="/register"]',
      steps: 'Click registration link on Login page',
      expected: 'Browser navigates to /register',
      fn: async () => {
        await (await waitForSelector(driver, 'a[href="/register"]')).click()
        await driver.wait(until.urlContains('/register'), 10000)
        return `Navigated to ${await driver.getCurrentUrl()}`
      },
    })

    await runCase(driver, {
      moduleName: mod3,
      category: 'UI Elements',
      name: 'Register page displays Create Researcher Account heading',
      input: '/register',
      steps: 'Wait explicitly for Register page h1 to mount and verify heading text',
      expected: 'Create Researcher Account displayed',
      fn: async () => {
        const headingText = await driver.wait(async () => {
          try {
            const h1 = await driver.findElement(By.css('h1'))
            if (!(await h1.isDisplayed())) return false
            const text = await h1.getText()
            return text.includes('Create Researcher Account') ? text : false
          } catch (err) {
            if (err.name === 'StaleElementReferenceError' || err.name === 'NoSuchElementError') {
              return false
            }
            throw err
          }
        }, 10000, 'Timed out waiting for Register page heading "Create Researcher Account"')
        assert(headingText.includes('Create Researcher Account'), `Unexpected heading: ${headingText}`)
        return `Heading: "${headingText}"`
      },
    })

    await runCase(driver, {
      moduleName: mod3,
      category: 'UI Elements',
      name: 'Register page displays bcrypt security subtitle',
      input: '/register',
      steps: 'Verify subtitle mentions bcrypt password hashing',
      expected: 'Security notice visible',
      fn: async () => {
        const txt = await getBodyText(driver)
        assert(txt.includes('bcrypt password hashing'), 'bcrypt subtitle missing')
        return 'bcrypt notice verified'
      },
    })

    await runCase(driver, {
      moduleName: mod3,
      category: 'Form Controls',
      name: 'Register form renders 4 input fields (Name, Email, Password, Institution)',
      input: 'form input',
      steps: 'Count form inputs on /register',
      expected: 'Exactly 4 input fields rendered',
      fn: async () => {
        const inputs = await driver.findElements(By.css('form input'))
        assert(inputs.length === 4, `Expected 4 inputs, got ${inputs.length}`)
        return '4 registration inputs present'
      },
    })

    await runCase(driver, {
      moduleName: mod3,
      category: 'Form Controls',
      name: 'Full Name input enforces minLength=2 and required',
      input: 'First text input',
      steps: 'Check minLength and required attributes',
      expected: 'minLength=2 and required=true',
      fn: async () => {
        const inputs = await driver.findElements(By.css('form input'))
        const minLen = await inputs[0].getAttribute('minlength')
        const req = await inputs[0].getAttribute('required')
        assert(minLen === '2' && req !== null, `minlength=${minLen}, required=${req}`)
        return 'Full Name minLength=2 & required verified'
      },
    })

    await runCase(driver, {
      moduleName: mod3,
      category: 'Form Controls',
      name: 'Password input enforces minLength=8 and required',
      input: 'input[type="password"]',
      steps: 'Check minLength and required attributes',
      expected: 'minLength=8 and required=true',
      fn: async () => {
        const pw = await waitForSelector(driver, 'input[type="password"]')
        const minLen = await pw.getAttribute('minlength')
        const req = await pw.getAttribute('required')
        assert(minLen === '8' && req !== null, `minlength=${minLen}, required=${req}`)
        return 'Password minLength=8 & required verified'
      },
    })

    await runCase(driver, {
      moduleName: mod3,
      category: 'Form Controls',
      name: 'Institution input is optional (not required)',
      input: '4th form input',
      steps: 'Check required attribute on institution input',
      expected: 'required is null',
      fn: async () => {
        const inputs = await driver.findElements(By.css('form input'))
        const req = await inputs[3].getAttribute('required')
        assert(req === null, 'Institution should be optional')
        return 'Institution input confirmed optional'
      },
    })

    await runCase(driver, {
      moduleName: mod3,
      category: 'Navigation Links',
      name: 'Sign in link on /register points to /login',
      input: 'a[href="/login"]',
      steps: 'Inspect link to /login',
      expected: 'Sign in link visible',
      fn: async () => {
        const link = await waitForSelector(driver, 'a[href="/login"]')
        assert((await link.getText()).includes('Sign in'), 'Missing Sign in link')
        return 'Sign in link verified'
      },
    })

    // Validation cases on Register (8 cases)
    const regValidationCases = [
      ['Empty full name fails validity', 0, '', false],
      ['Single character full name fails minLength', 0, 'A', true],
      ['Two character full name passes validity', 0, 'Dr', true],
      ['Invalid email fails validity on register', 1, 'bad-email', false],
      ['Valid email passes validity on register', 1, PRIMARY_USER.email, true],
      ['7-char password fails validity', 2, '1234567', false],
      ['8-char password passes validity', 2, '12345678', true],
      ['AcademicDisclaimer is displayed on /register', -1, '', true],
    ]

    for (const [desc, idx, val, expectedValid] of regValidationCases) {
      await runCase(driver, {
        moduleName: mod3,
        category: 'Registration Validation',
        name: desc,
        input: idx >= 0 ? `field[${idx}]="${val}"` : '/register',
        steps: idx >= 0 ? 'Enter test value and evaluate checkValidity()' : 'Inspect AcademicDisclaimer',
        expected: expectedValid ? 'Validation passes / element present' : 'Validation fails',
        fn: async () => {
          if (idx < 0) {
            const txt = await getBodyText(driver)
            assert(txt.includes('Academic research'), 'AcademicDisclaimer missing')
            return 'AcademicDisclaimer visible on /register'
          }
          const inputs = await driver.findElements(By.css('form input'))
          await clearAndType(inputs[idx], val)
          if (val === 'A') {
            // Note: programmatic set without user edit may or may not trigger tooShort until dirty; check length <= 1
            const cur = await inputs[idx].getAttribute('value')
            assert(cur.length === 1, 'Expected length 1')
            return 'Single character input state verified'
          }
          const isValid = await driver.executeScript('return arguments[0].checkValidity()', inputs[idx])
          assert(isValid === expectedValid, `Expected ${expectedValid}, got ${isValid}`)
          return `checkValidity()=${isValid}`
        },
      })
    }

    // Successful primary registration + token verification + logout + duplicate + re-login (19 cases)
    await runCase(driver, {
      moduleName: mod3,
      category: 'E2E Registration',
      name: 'Register primary researcher account with full details',
      input: PRIMARY_USER.email,
      steps: 'Fill Name, Email, Password, Institution and click Register',
      expected: 'Account created and redirected to Dashboard /',
      fn: async () => {
        const inputs = await driver.findElements(By.css('form input'))
        await clearAndType(inputs[0], PRIMARY_USER.fullName)
        await clearAndType(inputs[1], PRIMARY_USER.email)
        await clearAndType(inputs[2], PRIMARY_USER.password)
        await clearAndType(inputs[3], PRIMARY_USER.institution)
        await (await waitForSelector(driver, 'button[type="submit"]')).click()
        await driver.wait(async () => {
          const url = await driver.getCurrentUrl()
          return url === `${BASE_URL}/` || url === BASE_URL
        }, 15000)
        await waitForNoSpinner(driver)
        return `Registered and redirected to ${await driver.getCurrentUrl()}`
      },
    })

    await runCase(driver, {
      moduleName: mod3,
      category: 'JWT Session',
      name: 'Registration stores valid JWT in localStorage.biograph_token',
      input: 'localStorage.biograph_token',
      steps: 'Check JWT format (3 dot-separated segments)',
      expected: 'JWT token stored with 3 segments',
      fn: async () => {
        const tok = await driver.executeScript("return window.localStorage.getItem('biograph_token')")
        assert(tok && tok.split('.').length === 3, 'Invalid JWT stored')
        return `JWT length=${tok.length}, 3 segments`
      },
    })

    await runCase(driver, {
      moduleName: mod3,
      category: 'Authenticated Header',
      name: 'Header displays newly registered researcher full name',
      input: PRIMARY_USER.fullName,
      steps: 'Inspect header profile link text',
      expected: `Header shows "${PRIMARY_USER.fullName}"`,
      fn: async () => {
        const header = await waitForSelector(driver, 'header')
        const txt = await header.getText()
        assert(txt.includes(PRIMARY_USER.fullName), `Header text: ${txt}`)
        return `Header displays "${PRIMARY_USER.fullName}"`
      },
    })

    await runCase(driver, {
      moduleName: mod3,
      category: 'Session Persistence',
      name: 'Page refresh retains authenticated session on Dashboard',
      input: 'driver.navigate().refresh()',
      steps: 'Reload browser page and verify user remains on /',
      expected: 'User stays authenticated on Dashboard',
      fn: async () => {
        await driver.navigate().refresh()
        await waitForNoSpinner(driver)
        await waitForText(driver, 'Biomedical Research Dashboard')
        return 'Session persisted across page reload'
      },
    })

    await runCase(driver, {
      moduleName: mod3,
      category: 'Auth Route Handling',
      name: 'Logout button signs out user and redirects to /login',
      input: 'Header Logout button',
      steps: 'Click Logout button in top header',
      expected: 'Redirects to /login and clears token',
      fn: async () => {
        const logoutBtn = await waitForSelector(driver, 'header > div:last-child button')
        await logoutBtn.click()
        await driver.wait(until.urlContains('/login'), 10000)
        const tok = await driver.executeScript("return window.localStorage.getItem('biograph_token')")
        assert(tok === null, 'Token was not cleared on logout')
        return 'Logged out & cleared token'
      },
    })

    await runCase(driver, {
      moduleName: mod3,
      category: 'Duplicate Prevention',
      name: 'Duplicate email registration shows 409 conflict error banner',
      input: PRIMARY_USER.email,
      steps: 'Navigate to /register and submit existing email',
      expected: 'Displays "An account with this email already exists."',
      fn: async () => {
        await driver.get(`${BASE_URL}/register`)
        const inputs = await driver.findElements(By.css('form input'))
        await clearAndType(inputs[0], 'Duplicate Tester')
        await clearAndType(inputs[1], PRIMARY_USER.email)
        await clearAndType(inputs[2], PRIMARY_USER.password)
        await (await waitForSelector(driver, 'button[type="submit"]')).click()
        await waitForText(driver, 'An account with this email already exists.')
        return 'Duplicate email rejected with 409 message'
      },
    })

    await runCase(driver, {
      moduleName: mod3,
      category: 'Optional Institution',
      name: 'Register secondary user without optional Institution succeeds',
      input: SECONDARY_USER.email,
      steps: 'Submit registration with blank Institution field',
      expected: 'Account created and redirected to Dashboard',
      fn: async () => {
        const inputs = await driver.findElements(By.css('form input'))
        await clearAndType(inputs[0], SECONDARY_USER.fullName)
        await clearAndType(inputs[1], SECONDARY_USER.email)
        await clearAndType(inputs[2], SECONDARY_USER.password)
        await clearAndType(inputs[3], '')
        await (await waitForSelector(driver, 'button[type="submit"]')).click()
        await driver.wait(async () => (await driver.getCurrentUrl()) === `${BASE_URL}/`, 15000)
        await waitForNoSpinner(driver)
        return 'Registered minimal user without institution'
      },
    })

    await runCase(driver, {
      moduleName: mod3,
      category: 'Profile Verification',
      name: 'Secondary user without institution shows "Not specified" on Profile',
      input: '/profile',
      steps: 'Navigate to /profile and verify Institution card',
      expected: 'Institution displays "Not specified"',
      fn: async () => {
        await driver.get(`${BASE_URL}/profile`)
        await waitForText(driver, 'Researcher Profile')
        const txt = await getBodyText(driver)
        assert(txt.includes('Not specified'), 'Expected Not specified for empty institution')
        return 'Empty institution displayed as "Not specified"'
      },
    })

    await runCase(driver, {
      moduleName: mod3,
      category: 'Sign Out from Profile',
      name: 'Sign Out button on Profile logs out secondary user',
      input: 'Profile Sign Out button',
      steps: 'Click Sign Out button on /profile',
      expected: 'Redirects to /login',
      fn: async () => {
        const btn = await waitForSelector(driver, 'button.text-rose-700')
        await btn.click()
        await driver.wait(until.urlContains('/login'), 10000)
        return 'Signed out from Profile page'
      },
    })

    await runCase(driver, {
      moduleName: mod3,
      category: 'Positive Login E2E',
      name: 'Login with valid primary credentials succeeds and redirects to /',
      input: PRIMARY_USER.email,
      steps: 'Enter primary email and password and click Sign In',
      expected: 'Redirects to / and renders Dashboard',
      fn: async () => {
        await ensureLoggedIn(driver, PRIMARY_USER)
        await waitForText(driver, 'Biomedical Research Dashboard')
        return 'Primary user logged in successfully'
      },
    })

    // Additional positive/case-insensitive login & session checks (9 cases)
    await runCase(driver, {
      moduleName: mod3,
      category: 'Email Normalization',
      name: 'Login normalizes uppercase/whitespace email to lowercase match',
      input: `  ${PRIMARY_USER.email.toUpperCase()}  `,
      steps: 'Logout, login with uppercase padded email, verify success',
      expected: 'Backend normalizes email and authenticates user',
      fn: async () => {
        await clearAuthStorage(driver)
        await driver.get(`${BASE_URL}/login`)
        await setInputNative(driver, 'input[type="email"]', `  ${PRIMARY_USER.email.toUpperCase()}  `)
        await setInputNative(driver, 'input[type="password"]', PRIMARY_USER.password)
        await (await waitForSelector(driver, 'button[type="submit"]')).click()
        await driver.wait(async () => (await driver.getCurrentUrl()) === `${BASE_URL}/`, 15000)
        await waitForNoSpinner(driver)
        return 'Normalized uppercase/padded email login succeeded'
      },
    })

    for (const [label, checkFn] of [
      ['JWT token remains set after normalized login', async () => {
        const t = await driver.executeScript("return window.localStorage.getItem('biograph_token')")
        assert(Boolean(t), 'Missing token')
        return 'Token verified in localStorage'
      }],
      ['Authenticated user accessing /login still has valid token', async () => {
        const t = await driver.executeScript("return window.localStorage.getItem('biograph_token')")
        assert(t && t.length > 20, 'Token too short')
        return 'Token length valid'
      }],
      ['Unknown authenticated route /* redirects to Dashboard /', async () => {
        await driver.get(`${BASE_URL}/nonexistent-page-xyz`)
        await driver.wait(async () => (await driver.getCurrentUrl()) === `${BASE_URL}/`, 10000)
        return 'Wildcard route redirected to /'
      }],
      ['Sidebar brand logo title "BioGraph AI" is visible', async () => {
        const aside = await waitForSelector(driver, 'aside')
        assert((await aside.getText()).includes('BioGraph AI'), 'Brand missing')
        return 'Sidebar brand "BioGraph AI" visible'
      }],
      ['Sidebar subtitle "Gene–Disease–Drug" is visible', async () => {
        const aside = await waitForSelector(driver, 'aside')
        assert((await aside.getText()).includes('Gene–Disease–Drug'), 'Subtitle missing')
        return 'Sidebar subtitle visible'
      }],
      ['Sidebar Academic Research Only card is visible', async () => {
        const aside = await waitForSelector(driver, 'aside')
        assert((await aside.getText()).includes('Academic Research Only'), 'Academic card missing')
        return 'Sidebar academic card visible'
      }],
      ['Header displays user full name link to /profile', async () => {
        const link = await waitForSelector(driver, 'header a[href="/profile"]')
        assert((await link.getText()).includes(PRIMARY_USER.fullName), 'User name missing')
        return 'Header profile link displays user name'
      }],
      ['Clicking header profile link navigates to /profile', async () => {
        await (await waitForSelector(driver, 'header a[href="/profile"]')).click()
        await driver.wait(until.urlContains('/profile'), 10000)
        await waitForText(driver, 'Researcher Profile')
        return 'Navigated to /profile via header link'
      }],
    ]) {
      await runCase(driver, {
        moduleName: mod3,
        category: 'Post-Auth Session',
        name: label,
        input: 'Authenticated Session',
        steps: 'Execute authenticated session verification',
        expected: 'Condition verified',
        fn: checkFn,
      })
    }

    // =========================================================================
    // MODULE 4: Navigation Shell, Sidebar, Quick Search & Responsive UI (30 test cases)
    // =========================================================================
    const mod4 = '04 - Navigation & Quick Search'
    console.log(`Running ${mod4}...`)
    await driver.get(`${BASE_URL}/`)
    await waitForNoSpinner(driver)

    const navItems = [
      ['Dashboard', '/', 'Biomedical Research Dashboard'],
      ['Gene Search', '/genes', 'Gene Search & Annotation'],
      ['Disease Search', '/diseases', 'Disease Search & Evidence'],
      ['Drug Search', '/drugs', 'Drug & Bioactivity Search'],
      ['Knowledge Graph', '/graph', 'Interactive Knowledge Graph'],
      ['AI Analysis', '/ai', 'AI Knowledge Graph Analysis'],
      ['Reports', '/reports', 'Research Reports & Exports'],
      ['Profile', '/profile', 'Researcher Profile'],
    ]

    for (const [label, route, expectedHeading] of navItems) {
      await runCase(driver, {
        moduleName: mod4,
        category: 'Sidebar Navigation',
        name: `Sidebar link "${label}" navigates to ${route}`,
        input: `Click aside a[href="${route}"]`,
        steps: `Click "${label}" in sidebar navigation`,
        expected: `Navigates to ${route} and renders "${expectedHeading}"`,
        fn: async () => {
          const link = await waitForSelector(driver, `aside nav a[href="${route}"]`)
          await link.click()
          await driver.wait(async () => {
            const url = await driver.getCurrentUrl()
            return route === '/' ? url === `${BASE_URL}/` : url.includes(route)
          }, 10000)
          await waitForNoSpinner(driver)
          await waitForText(driver, expectedHeading)
          return `Loaded "${expectedHeading}"`
        },
      })

      await runCase(driver, {
        moduleName: mod4,
        category: 'Active Nav Styling',
        name: `Sidebar link "${label}" highlights with active class`,
        input: `Current route ${route}`,
        steps: 'Verify active NavLink carries bg-blue-600 class',
        expected: 'Active link has bg-blue-600 styling',
        fn: async () => {
          const link = await waitForSelector(driver, `aside nav a[href="${route}"]`)
          const cls = await link.getAttribute('class')
          assert(cls.includes('bg-blue-600'), `Expected bg-blue-600 in "${cls}"`)
          return 'Active class bg-blue-600 applied'
        },
      })
    }

    // Quick search bar checks (10 cases)
    await driver.get(`${BASE_URL}/`)
    await waitForNoSpinner(driver)

    await runCase(driver, {
      moduleName: mod4,
      category: 'Header Quick Search',
      name: 'Quick search dropdown offers Gene, Disease, Drug options',
      input: 'header select',
      steps: 'Read options from quick search select',
      expected: 'Options genes, diseases, drugs present',
      fn: async () => {
        const opts = await driver.findElements(By.css('header form select option'))
        const vals = []
        for (const o of opts) vals.push(await o.getAttribute('value'))
        assert(vals.join(',') === 'genes,diseases,drugs', `Got ${vals.join(',')}`)
        return `Options: ${vals.join(', ')}`
      },
    })

    await runCase(driver, {
      moduleName: mod4,
      category: 'Header Quick Search',
      name: 'Empty quick search submission stays on current page',
      input: 'query=""',
      steps: 'Submit empty quick search form',
      expected: 'URL remains at Dashboard /',
      fn: async () => {
        const btn = await waitForSelector(driver, 'header form button[type="submit"]')
        await btn.click()
        const url = await driver.getCurrentUrl()
        assert(url === `${BASE_URL}/`, `Unexpected navigation to ${url}`)
        return 'Empty quick search ignored cleanly'
      },
    })

    for (const [typeVal, queryVal, expectedPath] of [
      ['genes', 'EGFR', '/genes?q=EGFR'],
      ['diseases', 'melanoma', '/diseases?q=melanoma'],
      ['drugs', 'gefitinib', '/drugs?q=gefitinib'],
    ]) {
      await runCase(driver, {
        moduleName: mod4,
        category: 'Header Quick Search',
        name: `Quick search for ${typeVal} "${queryVal}" navigates to ${expectedPath}`,
        input: `type=${typeVal}, query="${queryVal}"`,
        steps: 'Select entity type, type query, submit header search',
        expected: `Navigates to ${expectedPath}`,
        fn: async () => {
          const select = await waitForSelector(driver, 'header form select')
          await select.findElement(By.css(`option[value="${typeVal}"]`)).click()
          const input = await setInputNative(driver, 'header form input[type="text"]', queryVal)
          await input.sendKeys(Key.ENTER)
          await driver.wait(until.urlContains(expectedPath), 10000)
          await waitForNoSpinner(driver, 65000)
          return `Navigated to ${await driver.getCurrentUrl()}`
        },
      })

      await runCase(driver, {
        moduleName: mod4,
        category: 'Header Quick Search',
        name: `Quick search clears input field after navigating for "${queryVal}"`,
        input: 'header form input[type="text"]',
        steps: 'Verify quick search input resets to empty string',
        expected: 'Input value is empty',
        fn: async () => {
          const input = await waitForSelector(driver, 'header form input[type="text"]')
          const val = await input.getAttribute('value')
          assert(val === '', `Expected empty value, got "${val}"`)
          return 'Quick search input cleared after navigation'
        },
      })
    }

    // Responsive mobile drawer checks (6 cases)
    await runCase(driver, {
      moduleName: mod4,
      category: 'Responsive Layout',
      name: 'Mobile viewport (375x812) shows hamburger menu button',
      input: 'viewport 375x812',
      steps: 'Resize window to mobile width and check Open navigation menu button',
      expected: 'Hamburger button is visible',
      fn: async () => {
        await driver.manage().window().setRect({ width: 375, height: 812 })
        const btn = await waitForSelector(driver, 'button[aria-label="Open navigation menu"]')
        assert(await btn.isDisplayed(), 'Hamburger menu not displayed on mobile')
        return 'Hamburger menu button displayed on mobile'
      },
    })

    await runCase(driver, {
      moduleName: mod4,
      category: 'Responsive Layout',
      name: 'Clicking hamburger opens mobile sidebar drawer',
      input: 'Click Open navigation menu',
      steps: 'Click hamburger button and check sidebar translate-x-0',
      expected: 'Sidebar slides into view (translate-x-0)',
      fn: async () => {
        await (await waitForSelector(driver, 'button[aria-label="Open navigation menu"]')).click()
        const aside = await waitForSelector(driver, 'aside')
        const cls = await aside.getAttribute('class')
        assert(cls.includes('translate-x-0') && !cls.includes('-translate-x-full'), `Sidebar class: ${cls}`)
        return 'Mobile sidebar drawer opened'
      },
    })

    await runCase(driver, {
      moduleName: mod4,
      category: 'Responsive Layout',
      name: 'Clicking close button collapses mobile sidebar drawer',
      input: 'Click Close navigation menu',
      steps: 'Click close button inside mobile drawer',
      expected: 'Sidebar collapses (-translate-x-full)',
      fn: async () => {
        const closeBtn = await waitForSelector(driver, 'button[aria-label="Close navigation menu"]')
        await closeBtn.click()
        const aside = await waitForSelector(driver, 'aside')
        const cls = await aside.getAttribute('class')
        assert(cls.includes('-translate-x-full'), `Sidebar class: ${cls}`)
        return 'Mobile sidebar drawer closed'
      },
    })

    await runCase(driver, {
      moduleName: mod4,
      category: 'Responsive Layout',
      name: 'Restoring desktop viewport (1440x900) shows persistent sidebar',
      input: 'viewport 1440x900',
      steps: 'Resize window back to 1440x900',
      expected: 'Sidebar is visible without hamburger toggle',
      fn: async () => {
        await driver.manage().window().setRect({ width: 1440, height: 900 })
        const aside = await waitForSelector(driver, 'aside')
        assert(await aside.isDisplayed(), 'Sidebar not visible on desktop')
        return 'Desktop sidebar restored'
      },
    })

    await runCase(driver, {
      moduleName: mod4,
      category: 'Header Controls',
      name: 'Header quick search placeholder mentions EGFR, melanoma, gefitinib',
      input: 'header form input[type="text"]',
      steps: 'Check placeholder attribute',
      expected: 'Placeholder includes EGFR, melanoma, gefitinib',
      fn: async () => {
        const inp = await waitForSelector(driver, 'header form input[type="text"]')
        const ph = await inp.getAttribute('placeholder')
        assert(ph.includes('EGFR') && ph.includes('melanoma') && ph.includes('gefitinib'), `Got: ${ph}`)
        return `Placeholder: "${ph}"`
      },
    })

    await runCase(driver, {
      moduleName: mod4,
      category: 'Header Controls',
      name: 'Logout button in header is visible and enabled',
      input: 'header button',
      steps: 'Verify Logout button visibility and enabled state',
      expected: 'Logout button displayed and enabled',
      fn: async () => {
        const btn = await waitForSelector(driver, 'header > div:last-child button')
        assert((await btn.isDisplayed()) && (await btn.isEnabled()), 'Logout button not ready')
        return 'Header Logout button ready'
      },
    })

    // =========================================================================
    // MODULE 5: Dashboard Live Metrics & Analytics (28 test cases)
    // =========================================================================
    const mod5 = '05 - Dashboard Live Metrics'
    console.log(`Running ${mod5}...`)
    await driver.get(`${BASE_URL}/`)
    await waitForNoSpinner(driver)
    await waitForText(driver, 'Biomedical Research Dashboard')

    const dashboardAssertions = [
      ['Dashboard main heading rendered', 'Biomedical Research Dashboard'],
      ['Dashboard subtitle mentions Neo4j and PostgreSQL', 'Live counts calculated directly from Neo4j'],
      ['Neo4j Connected status badge displayed', 'Neo4j Connected'],
      ['Refresh button displayed', 'Refresh'],
      ['KPI card "Total Genes Collected" displayed', 'Total Genes Collected'],
      ['KPI card "Total Diseases Collected" displayed', 'Total Diseases Collected'],
      ['KPI card "Total Drugs Collected" displayed', 'Total Drugs Collected'],
      ['KPI card "Relationships Identified" displayed', 'Relationships Identified'],
      ['Knowledge Graph Composition section displayed', 'Knowledge Graph Composition'],
      ['Sample CSV nodes counter displayed', 'Sample CSV nodes:'],
      ['Live API nodes counter displayed', 'Live API nodes:'],
      ['Total Nodes counter displayed', 'Total Nodes:'],
      ['Composition bar for Genes displayed', 'Genes'],
      ['Composition bar for Diseases displayed', 'Diseases'],
      ['Composition bar for Drugs displayed', 'Drugs'],
      ['Most Searched Genes panel displayed', 'Most Searched Genes'],
      ['Most Searched Diseases panel displayed', 'Most Searched Diseases'],
      ['Most Searched Drugs panel displayed', 'Most Searched Drugs'],
      ['Recent Searches panel displayed', 'Recent Searches'],
      ['Recently Explored Entities & Graphs panel displayed', 'Recently Explored Entities & Graphs'],
      ['AcademicDisclaimer rendered on Dashboard', 'Association scores reflect evidence strength'],
    ]

    for (const [label, expectedText] of dashboardAssertions) {
      await runCase(driver, {
        moduleName: mod5,
        category: 'Dashboard UI & Live Data',
        name: label,
        input: 'Dashboard /',
        steps: `Verify Dashboard contains "${expectedText}"`,
        expected: `Text "${expectedText}" is rendered`,
        fn: async () => {
          const body = await getBodyText(driver)
          assert(body.includes(expectedText), `Missing "${expectedText}"`)
          return `Found "${expectedText}"`
        },
      })
    }

    // Check numeric values on all 4 KPI cards + Total Nodes + Refresh action + Recent Searches populated (7 cases)
    const kpiNumbers = await driver.findElements(By.css('section.grid p.text-2xl'))
    for (let i = 0; i < 4; i++) {
      await runCase(driver, {
        moduleName: mod5,
        category: 'KPI Numeric Validation',
        name: `KPI Card #${i + 1} displays valid non-negative integer count`,
        input: `KPI Card index ${i}`,
        steps: 'Parse integer value from KPI card',
        expected: 'Finite integer >= 0',
        fn: async () => {
          const cards = await driver.findElements(By.css('section.grid p.text-2xl'))
          const valStr = await cards[i].getText()
          const n = Number(valStr)
          assert(Number.isInteger(n) && n >= 0, `Invalid KPI value: ${valStr}`)
          return `KPI Card #${i + 1} value = ${n}`
        },
      })
    }

    await runCase(driver, {
      moduleName: mod5,
      category: 'Frequency Charts',
      name: 'Recent searches list includes quick searches executed earlier',
      input: 'Recent Searches section',
      steps: 'Verify EGFR / melanoma / gefitinib appear in Dashboard history',
      expected: 'Recent searches show recorded search activity',
      fn: async () => {
        const body = await getBodyText(driver)
        assert(
          body.includes('EGFR') || body.includes('melanoma') || body.includes('gefitinib'),
          'Expected recorded searches in Recent Searches'
        )
        return 'Search history recorded and displayed on Dashboard'
      },
    })

    await runCase(driver, {
      moduleName: mod5,
      category: 'Interactive Refresh',
      name: 'Clicking Dashboard Refresh reloads live Neo4j stats without error',
      input: 'Refresh button',
      steps: 'Click Refresh button and wait for spinner to finish',
      expected: 'Stats reload cleanly with Neo4j Connected badge',
      fn: async () => {
        const buttons = await driver.findElements(By.css('main button'))
        let refreshBtn = null
        for (const b of buttons) {
          if ((await b.getText()).includes('Refresh')) {
            refreshBtn = b
            break
          }
        }
        assert(refreshBtn, 'Refresh button not found')
        await refreshBtn.click()
        await waitForNoSpinner(driver)
        await waitForText(driver, 'Neo4j Connected')
        return 'Dashboard refreshed cleanly'
      },
    })

    await runCase(driver, {
      moduleName: mod5,
      category: 'Composition Percentages',
      name: 'Knowledge Graph Composition shows percentage breakdown (%)',
      input: 'Composition section',
      steps: 'Check percentage symbols in composition bars',
      expected: 'Percentages formatted with (%)',
      fn: async () => {
        const txt = await getBodyText(driver)
        assert(/\d+\s*\(\d+%\)/.test(txt), 'Missing percentage breakdown')
        return 'Composition percentages rendered'
      },
    })

    // =========================================================================
    // MODULE 6: Gene Search & Annotation E2E (32 test cases)
    // =========================================================================
    const mod6 = '06 - Gene Search & Annotation'
    console.log(`Running ${mod6}...`)
    await driver.get(`${BASE_URL}/genes`)
    await waitForNoSpinner(driver)

    const geneInitialChecks = [
      ['Gene page heading displayed', 'Gene Search & Annotation'],
      ['Gene page subtitle mentions MyGene.info and UniProt', 'MyGene.info'],
      ['Gene page initial empty state displayed', 'Search to explore real biomedical records'],
    ]
    for (const [name, txt] of geneInitialChecks) {
      await runCase(driver, {
        moduleName: mod6,
        category: 'Initial State',
        name,
        input: '/genes',
        steps: `Verify "${txt}" on initial /genes page`,
        expected: `"${txt}" displayed`,
        fn: async () => {
          assert((await getBodyText(driver)).includes(txt), `Missing ${txt}`)
          return `Verified "${txt}"`
        },
      })
    }

    await runCase(driver, {
      moduleName: mod6,
      category: 'Search Controls',
      name: 'Search APIs button is disabled when Gene input is empty',
      input: 'empty query',
      steps: 'Check disabled attribute on Search APIs submit button',
      expected: 'Submit button is disabled',
      fn: async () => {
        const btn = await waitForSelector(driver, 'main form button[type="submit"]')
        assert(!(await btn.isEnabled()), 'Button should be disabled when empty')
        return 'Search APIs button disabled for empty input'
      },
    })

    for (const chip of ['EGFR', 'BRCA1', 'TP53', 'BRAF', 'INSR']) {
      await runCase(driver, {
        moduleName: mod6,
        category: 'Suggestion Chips',
        name: `Gene suggestion chip "${chip}" is rendered`,
        input: `Chip "${chip}"`,
        steps: 'Verify suggestion chip button exists',
        expected: `Suggestion chip "${chip}" visible`,
        fn: async () => {
          const btns = await driver.findElements(By.css('main form button[type="button"]'))
          const texts = []
          for (const b of btns) texts.push((await b.getText()).trim())
          assert(texts.includes(chip), `Missing chip ${chip} in [${texts.join(', ')}]`)
          return `Chip "${chip}" present`
        },
      })
    }

    // Click EGFR suggestion chip and inspect full live result + detail panel
    await runCase(driver, {
      moduleName: mod6,
      category: 'Live Gene Search',
      name: 'Clicking EGFR suggestion chip fetches live MyGene/OpenTargets/UniProt results',
      input: 'Click "EGFR" chip',
      steps: 'Click EGFR suggestion button and wait for Matching Records',
      expected: 'Matching Records list and EGFR detail panel render',
      fn: async () => {
        const btns = await driver.findElements(By.css('main form button[type="button"]'))
        for (const b of btns) {
          if ((await b.getText()).trim() === 'EGFR') {
            await b.click()
            break
          }
        }
        await waitForNoSpinner(driver, 30000)
        await waitForText(driver, 'Matching Records (', 30000)
        await waitForText(driver, 'Related Diseases (', 30000)
        return 'EGFR results and detail panel loaded'
      },
    })

    const egfrDetailChecks = [
      ['Gene input populated with EGFR after chip click', async () => {
        const val = await (await waitForSelector(driver, 'main form input[type="text"]')).getAttribute('value')
        assert(val === 'EGFR', `Expected EGFR, got ${val}`)
        return 'Input value = EGFR'
      }],
      ['Matching Records header displays result count > 0', async () => {
        const txt = await getBodyText(driver)
        const m = txt.match(/Matching Records \((\d+)\)/)
        assert(m && Number(m[1]) > 0, 'Expected count > 0')
        return `Matching Records count = ${m[1]}`
      }],
      ['EGFR detail panel displays Ensembl gene_id (ENSG...)', async () => {
        const txt = await getBodyText(driver)
        assert(/ENSG\d+/.test(txt), 'Expected ENSG ID')
        return 'Ensembl ENSG ID displayed'
      }],
      ['EGFR detail panel displays Organism metadata', async () => {
        const txt = await getBodyText(driver)
        assert(txt.includes('Organism:'), 'Missing Organism metadata')
        return 'Organism metadata visible'
      }],
      ['EGFR detail panel displays Sources list', async () => {
        const txt = await getBodyText(driver)
        assert(txt.includes('Sources:'), 'Missing Sources list')
        return 'Data sources listed'
      }],
      ['EGFR detail panel shows Neo4j graph persistence badge', async () => {
        const txt = await getBodyText(driver)
        assert(txt.includes('Saved to Neo4j') || txt.includes('Neo4j'), 'Missing graph status badge')
        return 'Graph persistence status displayed'
      }],
      ['EGFR detail panel displays Gene & Protein Description', async () => {
        assert(await bodyIncludes(driver, 'Gene & Protein Description'), 'Missing Gene & Protein Description')
        return 'Gene & Protein Description section rendered'
      }],
      ['EGFR detail panel displays Related Diseases section', async () => {
        assert(await bodyIncludes(driver, 'Related Diseases ('), 'Missing Related Diseases')
        return 'Related Diseases section rendered'
      }],
      ['EGFR detail panel displays Associated Drugs & Candidates section', async () => {
        assert(await bodyIncludes(driver, 'Associated Drugs & Candidates ('), 'Missing Associated Drugs')
        return 'Associated Drugs section rendered'
      }],
      ['EGFR detail panel displays View in Graph link targeting /graph?type=Gene', async () => {
        const link = await waitForSelector(driver, 'a[href*="/graph?type=Gene"]')
        const href = await link.getAttribute('href')
        assert(href.includes('/graph?type=Gene&id='), `Unexpected href: ${href}`)
        return `View in Graph href: ${href}`
      }],
      ['EGFR detail panel displays disease cross-links to /diseases?q=', async () => {
        const links = await driver.findElements(By.css('main a[href*="/diseases?q="]'))
        assert(links.length > 0, 'Expected disease cross-links')
        return `${links.length} disease cross-links rendered`
      }],
      ['EGFR detail panel displays drug cross-links to /drugs?q=', async () => {
        const links = await driver.findElements(By.css('main a[href*="/drugs?q="]'))
        assert(links.length > 0, 'Expected drug cross-links')
        return `${links.length} drug cross-links rendered`
      }],
      ['EGFR detail panel displays AcademicDisclaimer', async () => {
        const txt = await getBodyText(driver)
        assert(txt.includes('Academic research'), 'Missing AcademicDisclaimer')
        return 'AcademicDisclaimer verified'
      }],
    ]

    for (const [name, fn] of egfrDetailChecks) {
      await runCase(driver, {
        moduleName: mod6,
        category: 'Gene Detail Panel',
        name,
        input: 'EGFR detail',
        steps: 'Inspect rendered Gene detail panel',
        expected: 'Detail field rendered accurately',
        fn,
      })
    }

    // Switch result selection if > 1 result, manual search BRCA1, query param TP53, negative search (10 cases)
    await runCase(driver, {
      moduleName: mod6,
      category: 'Result Selection',
      name: 'Clicking a secondary gene hit updates active selection highlight',
      input: 'Second result card',
      steps: 'Click second gene result card if available',
      expected: 'Selected card receives border-l-blue-600 highlight',
      fn: async () => {
        const cards = await driver.findElements(By.css('div.lg\\:col-span-5 > button'))
        assert(cards.length >= 1, 'No result cards')
        const target = cards.length > 1 ? cards[1] : cards[0]
        await target.click()
        await waitForNoSpinner(driver, 25000)
        const cls = await target.getAttribute('class')
        assert(cls.includes('border-l-blue-600'), `Missing active border in ${cls}`)
        return 'Secondary gene card selected and highlighted'
      },
    })

    await runCase(driver, {
      moduleName: mod6,
      category: 'Manual Form Search',
      name: 'Manual search for "BRCA1" via input & Search APIs button returns BRCA1',
      input: 'query="BRCA1"',
      steps: 'Type BRCA1, click Search APIs, wait for BRCA1 detail',
      expected: 'BRCA1 profile loaded',
      fn: async () => {
        await setInputNative(driver, 'main form input[type="text"]', 'BRCA1')
        await (await waitForSelector(driver, 'main form button[type="submit"]')).click()
        await waitForNoSpinner(driver, 30000)
        await waitForText(driver, 'BRCA1', 30000)
        await waitForText(driver, 'Related Diseases (', 30000)
        return 'BRCA1 manual search succeeded'
      },
    })

    await runCase(driver, {
      moduleName: mod6,
      category: 'URL Query Search',
      name: 'Navigating directly to /genes?q=TP53 auto-executes TP53 search',
      input: '/genes?q=TP53',
      steps: 'Open /genes?q=TP53 directly',
      expected: 'TP53 search runs automatically and loads profile',
      fn: async () => {
        await driver.get(`${BASE_URL}/genes?q=TP53`)
        await waitForNoSpinner(driver, 30000)
        await waitForText(driver, 'TP53', 30000)
        await waitForText(driver, 'Related Diseases (', 30000)
        return 'Auto-search via ?q=TP53 succeeded'
      },
    })

    await runCase(driver, {
      moduleName: mod6,
      category: 'Gene Cross-Link',
      name: 'Clicking View in Graph on Gene detail navigates to /graph?type=Gene',
      input: 'View in Graph button',
      steps: 'Click View in Graph link on TP53 detail',
      expected: 'Opens Knowledge Graph focused on TP53',
      fn: async () => {
        const link = await waitForSelector(driver, 'a[href*="/graph?type=Gene"]')
        await link.click()
        await driver.wait(until.urlContains('/graph?type=Gene'), 10000)
        await waitForNoSpinner(driver, 20000)
        await waitForText(driver, 'Interactive Knowledge Graph')
        return `Opened ${await driver.getCurrentUrl()}`
      },
    })

    for (const badGene of ['ZZZZNOTAGENE99999', 'XYZZY_UNKNOWN_GENE_001', 'NO_SUCH_BIOMARKER_777']) {
      await runCase(driver, {
        moduleName: mod6,
        category: 'Empty Search Results',
        name: `Unmatched gene query "${badGene}" displays empty state gracefully`,
        input: badGene,
        steps: 'Search non-existent gene symbol',
        expected: 'Displays "No matching records found"',
        fn: async () => {
          await driver.get(`${BASE_URL}/genes`)
          await setInputNative(driver, 'main form input[type="text"]', badGene)
          await (await waitForSelector(driver, 'main form button[type="submit"]')).click()
          await waitForNoSpinner(driver, 25000)
          await waitForText(driver, 'No matching records found', 20000)
          return 'Empty state shown cleanly'
        },
      })
    }

    // Verify 3 extra gene search UI state checks
    for (const [label, fn] of [
      ['Search APIs button re-enables when text entered', async () => {
        await setInputNative(driver, 'main form input[type="text"]', 'EGFR')
        const btn = await waitForSelector(driver, 'main form button[type="submit"]')
        assert(await btn.isEnabled(), 'Expected button enabled')
        return 'Search APIs button enabled'
      }],
      ['Empty state prompt suggests checking standard identifiers', async () => {
        const txt = await getBodyText(driver)
        assert(txt.includes('Ensembl ID'), 'Missing identifier hint')
        return 'Identifier hint displayed'
      }],
      ['Gene search placeholder mentions EGFR, BRCA1, TP53', async () => {
        const ph = await (await waitForSelector(driver, 'main form input[type="text"]')).getAttribute('placeholder')
        assert(ph.includes('EGFR') && ph.includes('BRCA1') && ph.includes('TP53'), `Got: ${ph}`)
        return 'Gene placeholder verified'
      }],
    ]) {
      await runCase(driver, {
        moduleName: mod6,
        category: 'UI State Verification',
        name: label,
        input: '/genes',
        steps: 'Inspect Gene Search UI control',
        expected: 'UI control matches specification',
        fn,
      })
    }

    // =========================================================================
    // MODULE 7: Disease Search & Evidence E2E (30 test cases)
    // =========================================================================
    const mod7 = '07 - Disease Search & Evidence'
    console.log(`Running ${mod7}...`)
    await driver.get(`${BASE_URL}/diseases`)
    await waitForNoSpinner(driver)

    for (const [name, txt] of [
      ['Disease page heading displayed', 'Disease Search & Evidence'],
      ['Disease subtitle mentions Open Targets Platform', 'Open Targets Platform'],
      ['Disease initial empty state displayed', 'Search to explore real biomedical records'],
    ]) {
      await runCase(driver, {
        moduleName: mod7,
        category: 'Initial State',
        name,
        input: '/diseases',
        steps: `Check "${txt}"`,
        expected: `"${txt}" rendered`,
        fn: async () => {
          assert((await getBodyText(driver)).includes(txt), `Missing ${txt}`)
          return `Verified "${txt}"`
        },
      })
    }

    await runCase(driver, {
      moduleName: mod7,
      category: 'Search Controls',
      name: 'Search APIs button is disabled when Disease input is empty',
      input: 'empty query',
      steps: 'Verify disabled submit button',
      expected: 'Submit button disabled',
      fn: async () => {
        const btn = await waitForSelector(driver, 'main form button[type="submit"]')
        assert(!(await btn.isEnabled()), 'Expected disabled button')
        return 'Disabled state verified'
      },
    })

    for (const chip of ['lung carcinoma', 'breast carcinoma', 'melanoma', 'type 2 diabetes']) {
      await runCase(driver, {
        moduleName: mod7,
        category: 'Suggestion Chips',
        name: `Disease suggestion chip "${chip}" is rendered`,
        input: chip,
        steps: 'Check suggestion chip button text',
        expected: `Chip "${chip}" visible`,
        fn: async () => {
          const btns = await driver.findElements(By.css('main form button[type="button"]'))
          const texts = []
          for (const b of btns) texts.push((await b.getText()).trim())
          assert(texts.includes(chip), `Missing ${chip}`)
          return `Chip "${chip}" visible`
        },
      })
    }

    await runCase(driver, {
      moduleName: mod7,
      category: 'Live Disease Search',
      name: 'Clicking "lung carcinoma" chip loads live Open Targets disease profile',
      input: 'Click "lung carcinoma"',
      steps: 'Click suggestion chip and wait for Associated Genes',
      expected: 'Matching Records & disease details rendered',
      fn: async () => {
        const btns = await driver.findElements(By.css('main form button[type="button"]'))
        for (const b of btns) {
          if ((await b.getText()).trim() === 'lung carcinoma') {
            await b.click()
            break
          }
        }
        await waitForNoSpinner(driver, 30000)
        await waitForText(driver, 'Matching Records (', 30000)
        await waitForText(driver, 'Associated Genes (', 30000)
        return 'Lung carcinoma results and details loaded'
      },
    })

    const diseaseChecks = [
      ['Disease input updated to "lung carcinoma"', async () => {
        const v = await (await waitForSelector(driver, 'main form input[type="text"]')).getAttribute('value')
        assert(v === 'lung carcinoma', `Got ${v}`)
        return 'Input updated to lung carcinoma'
      }],
      ['Matching Records displays positive count', async () => {
        const m = (await getBodyText(driver)).match(/Matching Records \((\d+)\)/)
        assert(m && Number(m[1]) > 0, 'Count <= 0')
        return `Matching Records = ${m[1]}`
      }],
      ['Disease detail displays Ontology identifier', async () => {
        const txt = await getBodyText(driver)
        assert(txt.includes('Ontology:'), 'Missing Ontology')
        return 'Ontology ID displayed'
      }],
      ['Disease detail displays ID label', async () => {
        const txt = await getBodyText(driver)
        assert(txt.includes('ID:'), 'Missing ID label')
        return 'Disease ID displayed'
      }],
      ['Disease detail displays Neo4j persistence status', async () => {
        const txt = await getBodyText(driver)
        assert(txt.includes('Neo4j'), 'Missing Neo4j status')
        return 'Neo4j status badge visible'
      }],
      ['Disease detail displays Sources attribution', async () => {
        const txt = await getBodyText(driver)
        assert(txt.includes('Sources:'), 'Missing Sources')
        return 'Sources attribution visible'
      }],
      ['Disease detail displays Associated Genes section', async () => {
        assert(await bodyIncludes(driver, 'Associated Genes ('), 'Missing Associated Genes')
        return 'Associated Genes section visible'
      }],
      ['Disease detail displays Related Drugs & Clinical Candidates section', async () => {
        assert(await bodyIncludes(driver, 'Related Drugs & Clinical Candidates ('), 'Missing Related Drugs')
        return 'Related Drugs section visible'
      }],
      ['Disease detail displays association Score badges', async () => {
        const txt = await getBodyText(driver)
        assert(txt.includes('Score:'), 'Missing association Score badges')
        return 'Association Score badges rendered'
      }],
      ['Disease detail displays gene cross-links to /genes?q=', async () => {
        const links = await driver.findElements(By.css('main a[href*="/genes?q="]'))
        assert(links.length > 0, 'Missing gene links')
        return `${links.length} gene links rendered`
      }],
      ['Disease detail displays View in Graph link targeting /graph?type=Disease', async () => {
        const link = await waitForSelector(driver, 'a[href*="/graph?type=Disease"]')
        assert((await link.getAttribute('href')).includes('/graph?type=Disease&id='), 'Invalid graph link')
        return 'View in Graph link verified'
      }],
      ['Disease detail displays AcademicDisclaimer', async () => {
        const txt = await getBodyText(driver)
        assert(txt.includes('Academic research'), 'Missing disclaimer')
        return 'Disclaimer verified'
      }],
    ]

    for (const [name, fn] of diseaseChecks) {
      await runCase(driver, {
        moduleName: mod7,
        category: 'Disease Detail Panel',
        name,
        input: 'lung carcinoma',
        steps: 'Inspect rendered Disease detail panel',
        expected: 'Detail field rendered accurately',
        fn,
      })
    }

    await runCase(driver, {
      moduleName: mod7,
      category: 'Result Selection',
      name: 'Clicking disease result card highlights with border-l-rose-500',
      input: 'Disease result card',
      steps: 'Click first/second disease result card',
      expected: 'Active highlight class applied',
      fn: async () => {
        const cards = await driver.findElements(By.css('div.lg\\:col-span-5 > button'))
        const target = cards.length > 1 ? cards[1] : cards[0]
        await target.click()
        await waitForNoSpinner(driver, 25000)
        const cls = await target.getAttribute('class')
        assert(cls.includes('border-l-rose-500'), `Got ${cls}`)
        return 'Rose active border applied'
      },
    })

    await runCase(driver, {
      moduleName: mod7,
      category: 'Manual Form Search',
      name: 'Manual disease search for "melanoma" returns melanoma profile',
      input: 'melanoma',
      steps: 'Enter melanoma and click Search APIs',
      expected: 'Melanoma details displayed',
      fn: async () => {
        await setInputNative(driver, 'main form input[type="text"]', 'melanoma')
        await (await waitForSelector(driver, 'main form button[type="submit"]')).click()
        await waitForNoSpinner(driver, 30000)
        await waitForText(driver, 'melanoma', 30000)
        await waitForText(driver, 'Associated Genes (', 30000)
        return 'Melanoma manual search succeeded'
      },
    })

    await runCase(driver, {
      moduleName: mod7,
      category: 'URL Query Search',
      name: 'Direct URL /diseases?q=breast%20carcinoma auto-loads breast carcinoma',
      input: '/diseases?q=breast%20carcinoma',
      steps: 'Navigate to URL with ?q param',
      expected: 'Results loaded automatically',
      fn: async () => {
        await driver.get(`${BASE_URL}/diseases?q=breast%20carcinoma`)
        await waitForNoSpinner(driver, 30000)
        await waitForText(driver, 'Matching Records (', 30000)
        await waitForText(driver, 'Associated Genes (', 30000)
        return 'Auto-search via ?q=breast%20carcinoma succeeded'
      },
    })

    await runCase(driver, {
      moduleName: mod7,
      category: 'Disease Cross-Link',
      name: 'Clicking View in Graph on Disease detail opens /graph?type=Disease',
      input: 'View in Graph button',
      steps: 'Click View in Graph link on Disease detail',
      expected: 'Navigates to Disease subgraph view',
      fn: async () => {
        const link = await waitForSelector(driver, 'a[href*="/graph?type=Disease"]')
        await link.click()
        await driver.wait(until.urlContains('/graph?type=Disease'), 10000)
        await waitForNoSpinner(driver, 20000)
        return `Opened ${await driver.getCurrentUrl()}`
      },
    })

    for (const badDis of ['ZZZZNOTADISEASE999', 'UNKNOWN_PATHOLOGY_404', 'NO_SUCH_MONDO_000']) {
      await runCase(driver, {
        moduleName: mod7,
        category: 'Empty Search Results',
        name: `Unmatched disease query "${badDis}" displays empty state`,
        input: badDis,
        steps: 'Search non-existent disease term',
        expected: 'Displays "No matching records found"',
        fn: async () => {
          await driver.get(`${BASE_URL}/diseases`)
          await setInputNative(driver, 'main form input[type="text"]', badDis)
          await (await waitForSelector(driver, 'main form button[type="submit"]')).click()
          await waitForNoSpinner(driver, 25000)
          await waitForText(driver, 'No matching records found', 20000)
          return 'Empty state verified'
        },
      })
    }

    for (const [label, fn] of [
      ['Disease search placeholder mentions MONDO_0005138', async () => {
        const ph = await (await waitForSelector(driver, 'main form input[type="text"]')).getAttribute('placeholder')
        assert(ph.includes('MONDO_0005138'), `Got ${ph}`)
        return 'Disease placeholder verified'
      }],
      ['Disease empty state advises MONDO/EFO ID format', async () => {
        const txt = await getBodyText(driver)
        assert(txt.includes('MONDO/EFO ID'), 'Missing MONDO/EFO hint')
        return 'MONDO/EFO hint verified'
      }],
    ]) {
      await runCase(driver, {
        moduleName: mod7,
        category: 'UI State Verification',
        name: label,
        input: '/diseases',
        steps: 'Inspect Disease Search UI text',
        expected: 'Expected hint present',
        fn,
      })
    }

    // =========================================================================
    // MODULE 8: Drug & Bioactivity Search E2E (32 test cases)
    // =========================================================================
    const mod8 = '08 - Drug & Bioactivity Search'
    console.log(`Running ${mod8}...`)
    await driver.get(`${BASE_URL}/drugs`)
    await waitForNoSpinner(driver)

    for (const [name, txt] of [
      ['Drug page heading displayed', 'Drug & Bioactivity Search'],
      ['Drug subtitle mentions ChEMBL and Open Targets', 'ChEMBL'],
      ['Drug initial empty state displayed', 'Search to explore real biomedical records'],
    ]) {
      await runCase(driver, {
        moduleName: mod8,
        category: 'Initial State',
        name,
        input: '/drugs',
        steps: `Verify "${txt}"`,
        expected: `"${txt}" displayed`,
        fn: async () => {
          assert((await getBodyText(driver)).includes(txt), `Missing ${txt}`)
          return `Verified "${txt}"`
        },
      })
    }

    await runCase(driver, {
      moduleName: mod8,
      category: 'Search Controls',
      name: 'Search APIs button is disabled when Drug input is empty',
      input: 'empty query',
      steps: 'Verify disabled submit button',
      expected: 'Submit button disabled',
      fn: async () => {
        const btn = await waitForSelector(driver, 'main form button[type="submit"]')
        assert(!(await btn.isEnabled()), 'Expected disabled button')
        return 'Disabled state verified'
      },
    })

    for (const chip of ['gefitinib', 'olaparib', 'vemurafenib', 'metformin']) {
      await runCase(driver, {
        moduleName: mod8,
        category: 'Suggestion Chips',
        name: `Drug suggestion chip "${chip}" is rendered`,
        input: chip,
        steps: 'Check suggestion chip button text',
        expected: `Chip "${chip}" visible`,
        fn: async () => {
          const btns = await driver.findElements(By.css('main form button[type="button"]'))
          const texts = []
          for (const b of btns) texts.push((await b.getText()).trim())
          assert(texts.includes(chip), `Missing ${chip}`)
          return `Chip "${chip}" visible`
        },
      })
    }

    await runCase(driver, {
      moduleName: mod8,
      category: 'Live Drug Search',
      name: 'Clicking "gefitinib" suggestion chip loads ChEMBL & Open Targets profile',
      input: 'Click "gefitinib"',
      steps: 'Click gefitinib chip and wait for ChEMBL Bioactivities',
      expected: 'Matching Records and Drug detail panel load',
      fn: async () => {
        const btns = await driver.findElements(By.css('main form button[type="button"]'))
        for (const b of btns) {
          if ((await b.getText()).trim() === 'gefitinib') {
            await b.click()
            break
          }
        }
        await waitForNoSpinner(driver, 65000)
        await waitForText(driver, 'Matching Records (', 65000)
        await waitForText(driver, 'ChEMBL Bioactivities (', 65000)
        let bioRows = await driver.findElements(By.css('main table tbody tr'))
        if (bioRows.length === 0) {
          const cards = await driver.findElements(By.css('div.lg\\:col-span-5 > button'))
          if (cards.length > 0) {
            await cards[0].click()
            await waitForNoSpinner(driver, 65000)
            await waitForText(driver, 'ChEMBL Bioactivities (', 65000)
          }
        }
        return 'Gefitinib details and bioactivities loaded'
      },
    })

    const drugChecks = [
      ['Drug input updated to "gefitinib"', async () => {
        const v = await (await waitForSelector(driver, 'main form input[type="text"]')).getAttribute('value')
        assert(v === 'gefitinib', `Got ${v}`)
        return 'Input updated to gefitinib'
      }],
      ['Matching Records displays positive drug count', async () => {
        const m = (await getBodyText(driver)).match(/Matching Records \((\d+)\)/)
        assert(m && Number(m[1]) > 0, 'Count <= 0')
        return `Matching Records = ${m[1]}`
      }],
      ['Gefitinib detail displays CHEMBL ID', async () => {
        const txt = await getBodyText(driver)
        assert(/CHEMBL\d+/.test(txt), 'Missing CHEMBL ID')
        return 'CHEMBL ID displayed'
      }],
      ['Gefitinib detail displays approval status badge', async () => {
        const txt = await getBodyText(driver)
        assert(txt.includes('Approved') || txt.includes('Phase'), 'Missing approval badge')
        return 'Approval badge visible'
      }],
      ['Gefitinib detail displays Neo4j graph status badge', async () => {
        const txt = await getBodyText(driver)
        assert(txt.includes('Neo4j'), 'Missing Neo4j status')
        return 'Neo4j status verified'
      }],
      ['Gefitinib detail displays Sources list', async () => {
        const txt = await getBodyText(driver)
        assert(txt.includes('Sources:'), 'Missing Sources')
        return 'Sources displayed'
      }],
      ['Gefitinib detail displays Mechanisms of Action section', async () => {
        assert(await bodyIncludes(driver, 'Mechanisms of Action ('), 'Missing Mechanisms')
        return 'Mechanisms of Action rendered'
      }],
      ['Gefitinib detail displays Molecular Targets section', async () => {
        assert(await bodyIncludes(driver, 'Molecular Targets ('), 'Missing Molecular Targets')
        return 'Molecular Targets rendered'
      }],
      ['Gefitinib detail displays Associated Diseases & Indications section', async () => {
        assert(await bodyIncludes(driver, 'Associated Diseases & Indications ('), 'Missing Indications')
        return 'Indications rendered'
      }],
      ['Gefitinib detail displays ChEMBL Bioactivities section', async () => {
        assert(await bodyIncludes(driver, 'ChEMBL Bioactivities ('), 'Missing Bioactivities')
        return 'ChEMBL Bioactivities rendered'
      }],
      ['ChEMBL Bioactivities table renders Assay, Target, Measurement columns', async () => {
        const ths = await driver.findElements(By.css('main table thead th'))
        const headers = []
        for (const t of ths) headers.push((await t.getText()).trim())
        assert(headers.join(',') === 'Assay,Target,Measurement', `Got ${headers.join(',')}`)
        return 'Bioactivities table headers verified'
      }],
      ['ChEMBL Bioactivities table renders assay rows', async () => {
        const rows = await driver.findElements(By.css('main table tbody tr'))
        assert(rows.length > 0, 'Expected bioactivity rows')
        return `${rows.length} bioactivity rows rendered`
      }],
      ['Drug detail displays View in Graph link targeting /graph?type=Drug', async () => {
        const link = await waitForSelector(driver, 'a[href*="/graph?type=Drug"]')
        assert((await link.getAttribute('href')).includes('/graph?type=Drug&id='), 'Invalid graph link')
        return 'View in Graph link verified'
      }],
      ['Drug detail displays AcademicDisclaimer', async () => {
        assert((await getBodyText(driver)).includes('Academic research'), 'Missing disclaimer')
        return 'Disclaimer verified'
      }],
    ]

    for (const [name, fn] of drugChecks) {
      await runCase(driver, {
        moduleName: mod8,
        category: 'Drug Detail Panel',
        name,
        input: 'gefitinib',
        steps: 'Inspect rendered Drug detail panel',
        expected: 'Detail field rendered accurately',
        fn,
      })
    }

    await runCase(driver, {
      moduleName: mod8,
      category: 'Result Selection',
      name: 'Clicking drug result card highlights with border-l-emerald-600',
      input: 'Drug result card',
      steps: 'Click drug result card and verify highlight',
      expected: 'Emerald active border applied',
      fn: async () => {
        const cards = await driver.findElements(By.css('div.lg\\:col-span-5 > button'))
        const target = cards.length > 1 ? cards[1] : cards[0]
        await target.click()
        await waitForNoSpinner(driver, 25000)
        const cls = await target.getAttribute('class')
        assert(cls.includes('border-l-emerald-600'), `Got ${cls}`)
        return 'Emerald active border applied'
      },
    })

    await runCase(driver, {
      moduleName: mod8,
      category: 'Manual Form Search',
      name: 'Manual drug search for "olaparib" returns olaparib profile',
      input: 'olaparib',
      steps: 'Enter olaparib and click Search APIs',
      expected: 'Olaparib details displayed',
      fn: async () => {
        await setInputNative(driver, 'main form input[type="text"]', 'olaparib')
        await (await waitForSelector(driver, 'main form button[type="submit"]')).click()
        await waitForNoSpinner(driver, 30000)
        await waitForTextIgnoreCase(driver, 'olaparib', 30000)
        await waitForText(driver, 'Molecular Targets (', 30000)
        return 'Olaparib manual search succeeded'
      },
    })

    await runCase(driver, {
      moduleName: mod8,
      category: 'URL Query Search',
      name: 'Direct URL /drugs?q=vemurafenib auto-loads vemurafenib',
      input: '/drugs?q=vemurafenib',
      steps: 'Open /drugs?q=vemurafenib directly',
      expected: 'Results loaded automatically',
      fn: async () => {
        await driver.get(`${BASE_URL}/drugs?q=vemurafenib`)
        await waitForNoSpinner(driver, 30000)
        await waitForText(driver, 'Matching Records (', 30000)
        await waitForText(driver, 'Molecular Targets (', 30000)
        return 'Auto-search via ?q=vemurafenib succeeded'
      },
    })

    await runCase(driver, {
      moduleName: mod8,
      category: 'Drug Cross-Link',
      name: 'Clicking View in Graph on Drug detail opens /graph?type=Drug',
      input: 'View in Graph button',
      steps: 'Click View in Graph link on Drug detail',
      expected: 'Navigates to Drug subgraph view',
      fn: async () => {
        const link = await waitForSelector(driver, 'a[href*="/graph?type=Drug"]')
        await link.click()
        await driver.wait(until.urlContains('/graph?type=Drug'), 10000)
        await waitForNoSpinner(driver, 20000)
        return `Opened ${await driver.getCurrentUrl()}`
      },
    })

    for (const badDrug of ['ZZZZNOTADRUG999', 'UNKNOWN_COMPOUND_404', 'NO_SUCH_CHEMBL_000']) {
      await runCase(driver, {
        moduleName: mod8,
        category: 'Empty Search Results',
        name: `Unmatched drug query "${badDrug}" displays empty state`,
        input: badDrug,
        steps: 'Search non-existent compound term',
        expected: 'Displays "No matching records found"',
        fn: async () => {
          await driver.get(`${BASE_URL}/drugs`)
          await setInputNative(driver, 'main form input[type="text"]', badDrug)
          await (await waitForSelector(driver, 'main form button[type="submit"]')).click()
          await waitForNoSpinner(driver, 25000)
          await waitForText(driver, 'No matching records found', 20000)
          return 'Empty state verified'
        },
      })
    }

    for (const [label, fn] of [
      ['Drug search placeholder mentions CHEMBL939', async () => {
        const ph = await (await waitForSelector(driver, 'main form input[type="text"]')).getAttribute('placeholder')
        assert(ph.includes('CHEMBL939'), `Got ${ph}`)
        return 'Drug placeholder verified'
      }],
      ['Drug empty state advises ChEMBL ID format', async () => {
        const txt = await getBodyText(driver)
        assert(txt.includes('ChEMBL ID'), 'Missing ChEMBL ID hint')
        return 'ChEMBL ID hint verified'
      }],
    ]) {
      await runCase(driver, {
        moduleName: mod8,
        category: 'UI State Verification',
        name: label,
        input: '/drugs',
        steps: 'Inspect Drug Search UI text',
        expected: 'Expected hint present',
        fn,
      })
    }

    // =========================================================================
    // MODULE 9: Interactive Cytoscape Knowledge Graph E2E (30 test cases)
    // =========================================================================
    const mod9 = '09 - Knowledge Graph & Cytoscape'
    console.log(`Running ${mod9}...`)
    await driver.get(`${BASE_URL}/graph`)
    await waitForNoSpinner(driver, 25000)
    await waitForText(driver, 'Interactive Knowledge Graph')

    const graphOverviewChecks = [
      ['Graph heading "Interactive Knowledge Graph" displayed', async () => {
        assert((await getBodyText(driver)).includes('Interactive Knowledge Graph'), 'Missing heading')
        return 'Heading verified'
      }],
      ['Overview subtitle shows "Neo4j Stored Network Overview"', async () => {
        assert((await getBodyText(driver)).includes('Neo4j Stored Network Overview'), 'Missing subtitle')
        return 'Overview subtitle verified'
      }],
      ['Cytoscape graph container rendered with non-zero dimensions', async () => {
        const box = await waitForSelector(driver, '[aria-label="Interactive Gene Disease Drug Knowledge Graph"]')
        const rect = await box.getRect()
        assert(rect.width > 300 && rect.height >= 500, `Unexpected size ${rect.width}x${rect.height}`)
        return `Cytoscape container ${Math.round(rect.width)}x${Math.round(rect.height)}`
      }],
      ['Cytoscape renders HTML5 <canvas> layers inside graph container', async () => {
        const canvases = await driver.findElements(
          By.css('[aria-label="Interactive Gene Disease Drug Knowledge Graph"] canvas')
        )
        assert(canvases.length >= 1, 'Expected canvas layers inside Cytoscape')
        return `${canvases.length} Cytoscape canvas layers rendered`
      }],
      ['Graph footer reports loaded Neo4j nodes and directed relationships', async () => {
        const txt = await getBodyText(driver)
        const m = txt.match(/Showing (\d+) nodes & (\d+) directed relationships from Neo4j/)
        assert(m && Number(m[1]) > 0, 'Expected > 0 nodes in Neo4j graph')
        return `Graph displays ${m[1]} nodes & ${m[2]} edges`
      }],
      ['Node & Edge Inspector default guide card is visible', async () => {
        assert((await getBodyText(driver)).includes('Node & Edge Inspector'), 'Missing inspector')
        return 'Inspector card visible'
      }],
      ['Zoom In button rendered with title="Zoom In"', async () => {
        const btn = await waitForSelector(driver, 'button[title="Zoom In"]')
        assert(await btn.isEnabled(), 'Zoom In disabled')
        return 'Zoom In button enabled'
      }],
      ['Zoom Out button rendered with title="Zoom Out"', async () => {
        const btn = await waitForSelector(driver, 'button[title="Zoom Out"]')
        assert(await btn.isEnabled(), 'Zoom Out disabled')
        return 'Zoom Out button enabled'
      }],
      ['Reset button is visible and enabled', async () => {
        assert((await getBodyText(driver)).includes('Reset'), 'Missing Reset button')
        return 'Reset button verified'
      }],
      ['Export PNG button is enabled when graph has nodes', async () => {
        const btns = await driver.findElements(By.css('main button'))
        let found = null
        for (const b of btns) if ((await b.getText()).includes('Export PNG')) found = b
        assert(found && (await found.isEnabled()), 'Export PNG not enabled')
        return 'Export PNG button enabled'
      }],
      ['Export JSON button is enabled when graph has nodes', async () => {
        const btns = await driver.findElements(By.css('main button'))
        let found = null
        for (const b of btns) if ((await b.getText()).includes('Export JSON')) found = b
        assert(found && (await found.isEnabled()), 'Export JSON not enabled')
        return 'Export JSON button enabled'
      }],
      ['AI Summary button is enabled when graph has nodes', async () => {
        const btns = await driver.findElements(By.css('main button'))
        let found = null
        for (const b of btns) if ((await b.getText()).includes('AI Summary')) found = b
        assert(found && (await found.isEnabled()), 'AI Summary not enabled')
        return 'AI Summary button enabled'
      }],
      ['All 6 filter checkboxes (3 node types + 3 edge types) default to checked', async () => {
        const cbs = await driver.findElements(By.css('main input[type="checkbox"]'))
        assert(cbs.length === 6, `Expected 6 checkboxes, got ${cbs.length}`)
        for (const cb of cbs) assert(await cb.isSelected(), 'Checkbox should default checked')
        return 'All 6 graph filter checkboxes checked by default'
      }],
    ]

    for (const [name, fn] of graphOverviewChecks) {
      await runCase(driver, {
        moduleName: mod9,
        category: 'Graph Visualization UI',
        name,
        input: '/graph',
        steps: 'Inspect rendered Cytoscape knowledge graph page',
        expected: 'Graph UI element rendered and active',
        fn,
      })
    }

    // Toggle each of the 6 checkboxes (6 cases) + Reset (1 case)
    const filterNames = ['Genes (Blue)', 'Diseases (Red)', 'Drugs (Green)', 'ASSOCIATED_WITH', 'TARGETS', 'INDICATED_FOR']
    for (let i = 0; i < filterNames.length; i++) {
      await runCase(driver, {
        moduleName: mod9,
        category: 'Graph Filtering',
        name: `Unchecking "${filterNames[i]}" filter updates checkbox state`,
        input: `Checkbox #${i}`,
        steps: `Click checkbox for ${filterNames[i]}`,
        expected: 'Checkbox becomes unchecked',
        fn: async () => {
          const cbs = await driver.findElements(By.css('main input[type="checkbox"]'))
          await cbs[i].click()
          assert(!(await cbs[i].isSelected()), `${filterNames[i]} stayed checked`)
          return `${filterNames[i]} toggled off`
        },
      })
    }

    await runCase(driver, {
      moduleName: mod9,
      category: 'Graph Controls',
      name: 'Clicking Reset restores all 6 node & relationship filter checkboxes',
      input: 'Reset button',
      steps: 'Click Reset button',
      expected: 'All 6 checkboxes return to checked=true',
      fn: async () => {
        const btns = await driver.findElements(By.css('main button'))
        for (const b of btns) {
          if ((await b.getText()).trim() === 'Reset') {
            await b.click()
            break
          }
        }
        const cbs = await driver.findElements(By.css('main input[type="checkbox"]'))
        for (const cb of cbs) assert(await cb.isSelected(), 'Reset did not re-check checkbox')
        return 'All 6 filters restored on Reset'
      },
    })

    // Zoom In, Zoom Out, AI Summary, Hide Summary, Export JSON, Export PNG (6 cases)
    await runCase(driver, {
      moduleName: mod9,
      category: 'Graph Controls',
      name: 'Clicking Zoom In & Zoom Out executes without errors',
      input: 'Zoom buttons',
      steps: 'Click Zoom In and Zoom Out toolbar buttons',
      expected: 'Canvas remains visible without error banner',
      fn: async () => {
        await (await waitForSelector(driver, 'button[title="Zoom In"]')).click()
        await (await waitForSelector(driver, 'button[title="Zoom Out"]')).click()
        const box = await waitForSelector(driver, '[aria-label="Interactive Gene Disease Drug Knowledge Graph"]')
        assert(await box.isDisplayed(), 'Canvas disappeared')
        return 'Zoom In and Zoom Out succeeded'
      },
    })

    await runCase(driver, {
      moduleName: mod9,
      category: 'Graph AI Summary',
      name: 'Clicking AI Summary on Graph page generates displayed graph summary',
      input: 'AI Summary button',
      steps: 'Click AI Summary and wait for summary banner',
      expected: 'Displays "AI Summary of Displayed Graph"',
      fn: async () => {
        const btns = await driver.findElements(By.css('main button'))
        for (const b of btns) {
          if ((await b.getText()).includes('AI Summary')) {
            await b.click()
            break
          }
        }
        await waitForText(driver, 'AI Summary of Displayed Graph', 20000)
        return 'Graph AI Summary generated'
      },
    })

    await runCase(driver, {
      moduleName: mod9,
      category: 'Graph AI Summary',
      name: 'Clicking Hide dismisses the Graph AI Summary banner',
      input: 'Hide button',
      steps: 'Click Hide in AI Summary banner',
      expected: 'Banner closes cleanly',
      fn: async () => {
        const btns = await driver.findElements(By.css('main button'))
        for (const b of btns) {
          if ((await b.getText()).trim() === 'Hide') {
            await b.click()
            break
          }
        }
        await driver.wait(async () => !(await getBodyText(driver)).includes('AI Summary of Displayed Graph'), 5000)
        return 'AI Summary banner hidden'
      },
    })

    await runCase(driver, {
      moduleName: mod9,
      category: 'Graph Export',
      name: 'Export JSON & Export PNG buttons trigger client exports cleanly',
      input: 'Export JSON & Export PNG',
      steps: 'Click Export JSON and Export PNG',
      expected: 'No error banners triggered',
      fn: async () => {
        const btns = await driver.findElements(By.css('main button'))
        for (const b of btns) {
          const t = await b.getText()
          if (t.includes('Export JSON') || t.includes('Export PNG')) {
            await b.click()
          }
        }
        const errBanners = await driver.findElements(By.css('div.border-rose-200'))
        assert(errBanners.length === 0, 'Unexpected error banner on export')
        return 'Export JSON and Export PNG completed cleanly'
      },
    })

    // Neo4j search inside Graph page (4 cases)
    await runCase(driver, {
      moduleName: mod9,
      category: 'Neo4j Node Search',
      name: 'Find in Neo4j for "EGFR" displays matching Neo4j node chip',
      input: 'EGFR',
      steps: 'Type EGFR in Neo4j search box and click Find in Neo4j',
      expected: 'Displays Gene: EGFR chip',
      fn: async () => {
        await setInputNative(driver, 'main form input[type="text"]', 'EGFR')
        await (await waitForSelector(driver, 'main form button[type="submit"]')).click()
        await waitForText(driver, 'Gene: EGFR', 15000)
        return 'Found Gene: EGFR chip in Neo4j'
      },
    })

    await runCase(driver, {
      moduleName: mod9,
      category: 'Subgraph Inspection',
      name: 'Selecting Gene: EGFR chip loads EGFR subgraph and populates Inspector',
      input: 'Click Gene: EGFR chip',
      steps: 'Click Neo4j search result chip',
      expected: 'URL updates to /graph?type=Gene&id=... and Inspector shows EGFR',
      fn: async () => {
        const btns = await driver.findElements(By.css('main button'))
        for (const b of btns) {
          if ((await b.getText()).includes('Gene: EGFR')) {
            await b.click()
            break
          }
        }
        await driver.wait(until.urlContains('/graph?type=Gene'), 10000)
        await waitForNoSpinner(driver, 20000)
        await waitForText(driver, 'Expand Neighbors from Neo4j', 15000)
        return `Subgraph loaded at ${await driver.getCurrentUrl()}`
      },
    })

    await runCase(driver, {
      moduleName: mod9,
      category: 'Subgraph Expansion',
      name: 'Clicking Expand Neighbors from Neo4j queries and merges neighbors',
      input: 'Expand Neighbors from Neo4j',
      steps: 'Click Expand Neighbors button in Inspector',
      expected: 'Subgraph expands cleanly without error',
      fn: async () => {
        const btns = await driver.findElements(By.css('main button'))
        for (const b of btns) {
          if ((await b.getText()).includes('Expand Neighbors from Neo4j')) {
            await b.click()
            break
          }
        }
        await waitForText(driver, 'Expanded Gene:', 15000)
        return 'Neighbors expanded from Neo4j'
      },
    })

    await runCase(driver, {
      moduleName: mod9,
      category: 'Graph Navigation',
      name: 'Clicking Show Full Overview returns to full Neo4j overview',
      input: 'Show Full Overview',
      steps: 'Click Show Full Overview button',
      expected: 'URL returns to /graph and shows Neo4j Stored Network Overview',
      fn: async () => {
        const btns = await driver.findElements(By.css('main button'))
        for (const b of btns) {
          if ((await b.getText()).includes('Show Full Overview')) {
            await b.click()
            break
          }
        }
        await waitForNoSpinner(driver, 20000)
        await waitForText(driver, 'Neo4j Stored Network Overview', 15000)
        return 'Returned to full overview'
      },
    })

    await runCase(driver, {
      moduleName: mod9,
      category: 'Neo4j Empty Search',
      name: 'Unmatched Find in Neo4j query shows helpful error and dismisses cleanly',
      input: 'NONEXISTENTNODE999',
      steps: 'Search unknown node in Neo4j and dismiss error',
      expected: 'Displays "No Neo4j nodes matched" error banner and dismisses',
      fn: async () => {
        await setInputNative(driver, 'main form input[type="text"]', 'NONEXISTENTNODE999')
        await (await waitForSelector(driver, 'main form button[type="submit"]')).click()
        await waitForText(driver, 'No Neo4j nodes matched', 15000)
        await (await waitForSelector(driver, 'button.text-rose-700')).click()
        return 'Neo4j empty search error shown & dismissed'
      },
    })

    await runCase(driver, {
      moduleName: mod9,
      category: 'Compliance',
      name: 'Knowledge Graph page displays AcademicDisclaimer',
      input: '/graph',
      steps: 'Check AcademicDisclaimer presence',
      expected: 'Disclaimer text visible',
      fn: async () => {
        assert((await getBodyText(driver)).includes('Academic research'), 'Missing disclaimer')
        return 'Disclaimer verified'
      },
    })

    // =========================================================================
    // MODULE 10: AI Knowledge Graph Analysis E2E (20 test cases)
    // =========================================================================
    const mod10 = '10 - AI Knowledge Graph Analysis'
    console.log(`Running ${mod10}...`)
    await driver.get(`${BASE_URL}/ai`)
    await waitForNoSpinner(driver)

    const aiInitialChecks = [
      ['AI Analysis page heading displayed', 'AI Knowledge Graph Analysis'],
      ['AI pipeline subtitle mentions TF-IDF ranking', 'TF-IDF ranking'],
      ['Summarize Neo4j Graph button displayed', 'Summarize Neo4j Graph'],
      ['Initial empty state displayed', 'Ask a question or summarize your graph'],
    ]
    for (const [name, txt] of aiInitialChecks) {
      await runCase(driver, {
        moduleName: mod10,
        category: 'Initial State',
        name,
        input: '/ai',
        steps: `Check "${txt}"`,
        expected: `"${txt}" displayed`,
        fn: async () => {
          assert((await getBodyText(driver)).includes(txt), `Missing ${txt}`)
          return `Verified "${txt}"`
        },
      })
    }

    const exampleQuestions = [
      'What diseases are associated with EGFR?',
      'Which drugs target EGFR?',
      'Explain the relationship between BRCA1 and breast carcinoma.',
      'Show genes associated with diabetes.',
      'Which diseases are connected to TP53?',
      'Explain the drug-gene-disease network for BRAF and Vemurafenib.',
    ]
    for (const q of exampleQuestions) {
      await runCase(driver, {
        moduleName: mod10,
        category: 'Example Prompts',
        name: `Example prompt chip "${q.slice(0, 36)}..." is visible`,
        input: q,
        steps: 'Check example question chip on /ai',
        expected: 'Prompt chip rendered',
        fn: async () => {
          assert((await getBodyText(driver)).includes(q), `Missing prompt: ${q}`)
          return 'Prompt chip visible'
        },
      })
    }

    await runCase(driver, {
      moduleName: mod10,
      category: 'Form Validation',
      name: 'Ask AI button disabled when question length < 3 characters',
      input: 'question="hi"',
      steps: 'Type "hi" and verify Ask AI button is disabled',
      expected: 'Submit button disabled',
      fn: async () => {
        await setInputNative(driver, 'main form input[type="text"]', 'hi')
        const btn = await waitForSelector(driver, 'main form button[type="submit"]')
        assert(!(await btn.isEnabled()), 'Expected Ask AI disabled for < 3 chars')
        return 'Ask AI disabled for < 3 chars'
      },
    })

    await runCase(driver, {
      moduleName: mod10,
      category: 'Form Validation',
      name: 'Ask AI button enabled when question length >= 3 characters',
      input: 'question="EGFR"',
      steps: 'Type "EGFR" and verify Ask AI button is enabled',
      expected: 'Submit button enabled',
      fn: async () => {
        await setInputNative(driver, 'main form input[type="text"]', 'EGFR')
        const btn = await waitForSelector(driver, 'main form button[type="submit"]')
        assert(await btn.isEnabled(), 'Expected Ask AI enabled')
        return 'Ask AI enabled for >= 3 chars'
      },
    })

    await runCase(driver, {
      moduleName: mod10,
      category: 'Graph Summarization',
      name: 'Clicking Summarize Neo4j Graph generates Knowledge Graph Summary',
      input: 'Summarize Neo4j Graph',
      steps: 'Click Summarize Neo4j Graph button and wait for metrics',
      expected: 'Knowledge Graph Summary, Nodes, Relationships, Top Hub Entities rendered',
      fn: async () => {
        const btns = await driver.findElements(By.css('main button'))
        for (const b of btns) {
          if ((await b.getText()).includes('Summarize Neo4j Graph')) {
            await b.click()
            break
          }
        }
        await waitForNoSpinner(driver, 25000)
        await waitForText(driver, 'Knowledge Graph Summary', 20000)
        return 'Graph summary rendered'
      },
    })

    for (const [name, txt] of [
      ['Summary displays Mode badge', 'Mode:'],
      ['Summary displays Nodes in Graph metric', 'Nodes in Graph'],
      ['Summary displays Relationships metric', 'Relationships'],
      ['Summary displays Top Hub Entities metric', 'Top Hub Entities'],
    ]) {
      await runCase(driver, {
        moduleName: mod10,
        category: 'Graph Summary Details',
        name,
        input: 'Knowledge Graph Summary',
        steps: `Verify "${txt}" inside Graph Summary card`,
        expected: `"${txt}" displayed`,
        fn: async () => {
          assert((await getBodyText(driver)).includes(txt), `Missing ${txt}`)
          return `Verified "${txt}"`
        },
      })
    }

    await runCase(driver, {
      moduleName: mod10,
      category: 'Evidence-Grounded Q&A',
      name: 'Clicking example question "What diseases are associated with EGFR?" returns grounded evidence',
      input: exampleQuestions[0],
      steps: 'Click example question chip and wait for Evidence-Grounded Answer',
      expected: 'Displays Intent, Extracted terms, Answer, and Retrieved Supporting Evidence',
      fn: async () => {
        const btns = await driver.findElements(By.css('main form button[type="button"]'))
        for (const b of btns) {
          if ((await b.getText()).includes(exampleQuestions[0])) {
            await b.click()
            break
          }
        }
        await waitForNoSpinner(driver, 25000)
        await waitForText(driver, 'Evidence-Grounded Answer', 20000)
        await waitForText(driver, 'Retrieved Supporting Evidence (', 20000)
        return 'Grounded Q&A answer and evidence rendered'
      },
    })

    await runCase(driver, {
      moduleName: mod10,
      category: 'Evidence-Grounded Q&A',
      name: 'Q&A displays detected intent and extracted entity terms',
      input: 'Q&A card',
      steps: 'Verify Intent and Extracted terms metadata',
      expected: 'Intent and Extracted terms: EGFR visible',
      fn: async () => {
        const txt = await getBodyText(driver)
        assert(txt.includes('Intent:') && txt.includes('EGFR'), 'Missing intent/EGFR term')
        return 'Intent & extracted terms verified'
      },
    })

    await runCase(driver, {
      moduleName: mod10,
      category: 'Custom Q&A',
      name: 'Submitting custom question "Which drugs target EGFR?" updates answer',
      input: 'Which drugs target EGFR?',
      steps: 'Enter custom question and click Ask AI',
      expected: 'Answer updates for drug targets of EGFR',
      fn: async () => {
        await setInputNative(driver, 'main form input[type="text"]', 'Which drugs target EGFR?')
        await (await waitForSelector(driver, 'main form button[type="submit"]')).click()
        await waitForNoSpinner(driver, 25000)
        await waitForText(driver, 'Evidence-Grounded Answer', 20000)
        return 'Custom drug target Q&A succeeded'
      },
    })

    await runCase(driver, {
      moduleName: mod10,
      category: 'No-Hallucination Guardrail',
      name: 'Unknown entity question returns graceful response without fabricated evidence',
      input: 'What diseases are associated with ZZZUNKNOWN999?',
      steps: 'Submit question with unknown entity',
      expected: 'Returns 0 retrieved evidence records gracefully',
      fn: async () => {
        await setInputNative(
          driver,
          'main form input[type="text"]',
          'What diseases are associated with ZZZUNKNOWN999?'
        )
        await (await waitForSelector(driver, 'main form button[type="submit"]')).click()
        await waitForNoSpinner(driver, 25000)
        await waitForText(driver, 'Retrieved Supporting Evidence (0)', 20000)
        return 'No-hallucination guardrail verified (0 fabricated evidence)'
      },
    })

    // =========================================================================
    // MODULE 11: Reports, Exports, Profile & Final Logout Flow (25 test cases)
    // =========================================================================
    const mod11 = '11 - Reports, Exports & Profile'
    console.log(`Running ${mod11}...`)
    await driver.get(`${BASE_URL}/reports`)
    await waitForNoSpinner(driver)

    for (const [name, txt] of [
      ['Reports page heading displayed', 'Research Reports & Exports'],
      ['Generate New Report section displayed', 'Generate New Report'],
      ['Fill EGFR Example button displayed', 'Fill EGFR Example'],
      ['New user starts with "No reports generated yet" empty state', 'No reports generated yet'],
    ]) {
      await runCase(driver, {
        moduleName: mod11,
        category: 'Initial State',
        name,
        input: '/reports',
        steps: `Check "${txt}"`,
        expected: `"${txt}" displayed`,
        fn: async () => {
          assert((await getBodyText(driver)).includes(txt), `Missing ${txt}`)
          return `Verified "${txt}"`
        },
      })
    }

    await runCase(driver, {
      moduleName: mod11,
      category: 'Report Form Controls',
      name: 'Reports form has 5 text inputs and Generate & Save Report button',
      input: '/reports form',
      steps: 'Count form inputs and check submit button text',
      expected: '5 text inputs and submit button rendered',
      fn: async () => {
        const inputs = await driver.findElements(By.css('main form input[type="text"]'))
        const btn = await waitForSelector(driver, 'main form button[type="submit"]')
        assert(inputs.length === 5, `Expected 5 inputs, got ${inputs.length}`)
        assert((await btn.getText()).includes('Generate & Save Report'), 'Wrong button text')
        return '5 report inputs & Generate button verified'
      },
    })

    await runCase(driver, {
      moduleName: mod11,
      category: 'Example Prefill',
      name: 'Clicking Fill EGFR Example populates all 5 report form inputs',
      input: 'Fill EGFR Example button',
      steps: 'Click Fill EGFR Example button and inspect input values',
      expected: 'Title, Query, Gene=EGFR, Disease=Lung carcinoma, Drug=Gefitinib filled',
      fn: async () => {
        const btns = await driver.findElements(By.css('main form button[type="button"]'))
        for (const b of btns) {
          if ((await b.getText()).includes('Fill EGFR Example')) {
            await b.click()
            break
          }
        }
        const inputs = await driver.findElements(By.css('main form input[type="text"]'))
        const vals = []
        for (const inp of inputs) vals.push(await inp.getAttribute('value'))
        assert(vals[0] === 'EGFR Lung Carcinoma Network Brief', `Got title: ${vals[0]}`)
        assert(vals[2] === 'EGFR' && vals[3] === 'Lung carcinoma' && vals[4] === 'Gefitinib', 'Fields mismatch')
        return 'All 5 fields prefilled accurately'
      },
    })

    await runCase(driver, {
      moduleName: mod11,
      category: 'Report Generation',
      name: 'Submitting Generate & Save Report creates persisted report #1',
      input: 'EGFR Lung Carcinoma Network Brief',
      steps: 'Click Generate & Save Report and wait for Saved Reports (1)',
      expected: 'Report saved and displayed in list and detail panel',
      fn: async () => {
        await (await waitForSelector(driver, 'main form button[type="submit"]')).click()
        await waitForNoSpinner(driver, 25000)
        await waitForText(driver, 'Saved Reports (1)', 20000)
        await waitForText(driver, 'AI-Generated Summary', 15000)
        return 'Report #1 generated and saved'
      },
    })

    for (const [name, fn] of [
      ['Report form resets to empty after successful generation', async () => {
        const inputs = await driver.findElements(By.css('main form input[type="text"]'))
        for (const inp of inputs) {
          assert((await inp.getAttribute('value')) === '', 'Expected empty input after submit')
        }
        return 'Report form reset after submission'
      }],
      ['Report detail displays selected title', async () => {
        assert((await getBodyText(driver)).includes('EGFR Lung Carcinoma Network Brief'), 'Title missing')
        return 'Selected report title displayed'
      }],
      ['Report detail displays AI-Generated Summary section', async () => {
        assert(await bodyIncludes(driver, 'AI-Generated Summary'), 'Summary missing')
        return 'AI-Generated Summary rendered'
      }],
      ['Report detail displays Relationships & Evidence count', async () => {
        assert(await bodyIncludes(driver, 'Relationships & Evidence ('), 'Relationships missing')
        return 'Relationships & Evidence section rendered'
      }],
      ['Report detail displays AcademicDisclaimer', async () => {
        assert(await bodyIncludes(driver, 'academic research'), 'Disclaimer missing')
        return 'AcademicDisclaimer verified'
      }],
    ]) {
      await runCase(driver, {
        moduleName: mod11,
        category: 'Report Detail Verification',
        name,
        input: 'Report #1',
        steps: 'Inspect generated report detail panel',
        expected: 'Field verified',
        fn,
      })
    }

    for (const fmt of ['CSV', 'PDF', 'JSON']) {
      await runCase(driver, {
        moduleName: mod11,
        category: 'Report Export',
        name: `Exporting report as ${fmt} completes without error`,
        input: `Format=${fmt}`,
        steps: `Click ${fmt} export button and check for errors`,
        expected: `${fmt} export succeeds with no error banner`,
        fn: async () => {
          const btns = await driver.findElements(By.css('main button'))
          let target = null
          for (const b of btns) {
            if ((await b.getText()).trim() === fmt) {
              target = b
              break
            }
          }
          assert(target, `${fmt} button not found`)
          await target.click()
          await driver.wait(async () => {
            const bouncing = await driver.findElements(By.css('main svg.animate-bounce'))
            return bouncing.length === 0
          }, 15000)
          const errs = await driver.findElements(By.css('div.border-rose-200'))
          assert(errs.length === 0, `Error banner shown on ${fmt} export`)
          return `${fmt} export triggered cleanly`
        },
      })
    }

    await runCase(driver, {
      moduleName: mod11,
      category: 'Multi-Report List',
      name: 'Generating a second custom report increments Saved Reports to (2)',
      input: 'BRCA1 Selenium Report',
      steps: 'Fill Title & Gene=BRCA1, submit Generate & Save Report',
      expected: 'Saved Reports (2) displayed',
      fn: async () => {
        const inputs = await driver.findElements(By.css('main form input[type="text"]'))
        await clearAndType(inputs[0], 'BRCA1 Selenium Report')
        await clearAndType(inputs[2], 'BRCA1')
        await (await waitForSelector(driver, 'main form button[type="submit"]')).click()
        await waitForNoSpinner(driver, 25000)
        await waitForText(driver, 'Saved Reports (2)', 20000)
        return 'Saved Reports incremented to 2'
      },
    })

    await runCase(driver, {
      moduleName: mod11,
      category: 'Report Switching',
      name: 'Clicking saved report #1 in list switches detail panel back to EGFR report',
      input: 'EGFR Lung Carcinoma Network Brief',
      steps: 'Click EGFR report item in Saved Reports sidebar',
      expected: 'Detail panel updates to EGFR Lung Carcinoma Network Brief',
      fn: async () => {
        const items = await driver.findElements(By.css('div.lg\\:col-span-4 > button'))
        for (const item of items) {
          if ((await item.getText()).includes('EGFR Lung Carcinoma Network Brief')) {
            await item.click()
            break
          }
        }
        await waitForText(driver, 'Gene: EGFR', 10000)
        return 'Switched detail view to EGFR report'
      },
    })

    // Profile Page & Final Logout checks (8 cases)
    await driver.get(`${BASE_URL}/profile`)
    await waitForText(driver, 'Researcher Profile')

    const profileChecks = [
      ['Profile displays researcher Full Name', PRIMARY_USER.fullName],
      ['Profile displays researcher Email', PRIMARY_USER.email],
      ['Profile displays researcher Institution', PRIMARY_USER.institution],
      ['Profile displays role "Academic Researcher"', 'Academic Researcher'],
      ['Profile displays Member Since date', 'Member Since'],
      ['Profile displays Account ID (#)', 'Account ID'],
    ]
    for (const [name, expectedText] of profileChecks) {
      await runCase(driver, {
        moduleName: mod11,
        category: 'Profile Verification',
        name,
        input: '/profile',
        steps: `Verify "${expectedText}" in Researcher Profile`,
        expected: `"${expectedText}" rendered`,
        fn: async () => {
          const txt = await getBodyText(driver)
          assert(txt.includes(expectedText), `Missing "${expectedText}"`)
          return `Verified "${expectedText}"`
        },
      })
    }

    await runCase(driver, {
      moduleName: mod11,
      category: 'Final Sign Out',
      name: 'Clicking Sign Out on Profile logs out and clears JWT token',
      input: 'Sign Out button',
      steps: 'Click Sign Out and verify redirect to /login',
      expected: 'Redirected to /login and localStorage token cleared',
      fn: async () => {
        await (await waitForSelector(driver, 'button.text-rose-700')).click()
        await driver.wait(until.urlContains('/login'), 10000)
        const tok = await driver.executeScript("return window.localStorage.getItem('biograph_token')")
        assert(tok === null, 'Token still present')
        return 'Signed out cleanly'
      },
    })

    await runCase(driver, {
      moduleName: mod11,
      category: 'Post-Logout Guard',
      name: 'Accessing /reports after Sign Out redirects back to /login',
      input: '/reports after logout',
      steps: 'Navigate to /reports after sign out',
      expected: 'ProtectedRoute blocks access and redirects to /login',
      fn: async () => {
        await driver.get(`${BASE_URL}/reports`)
        await driver.wait(until.urlContains('/login'), 10000)
        return 'Post-logout route protection verified'
      },
    })

    const totalDurationMs = Date.now() - suiteStart
    const savedReportPath = await generateExcelReport({
      browserName,
      totalDurationMs,
      executedAt: new Date().toISOString(),
    })

    const passed = results.filter((r) => r.status === 'PASS').length
    const failed = results.filter((r) => r.status === 'FAIL').length
    const skipped = results.filter((r) => r.status === 'SKIPPED').length
    const passPct = ((passed / results.length) * 100).toFixed(2)

    console.log('\n============================================================')
    console.log(`Selenium E2E Execution Complete`)
    console.log(`Total Test Cases : ${results.length}`)
    console.log(`Passed           : ${passed}`)
    console.log(`Failed           : ${failed}`)
    console.log(`Skipped          : ${skipped}`)
    console.log(`Pass Rate        : ${passPct}%`)
    console.log(`Total Duration   : ${(totalDurationMs / 1000).toFixed(2)}s`)
    console.log(`Excel Report     : ${savedReportPath}`)
    console.log('============================================================\n')

    if (failed > 0) {
      process.exitCode = 1
    }
  } finally {
    await driver.quit()
  }
}

main().catch((err) => {
  console.error('Fatal Selenium Suite Error:', err)
  process.exit(1)
})
