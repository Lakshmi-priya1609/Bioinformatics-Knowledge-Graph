'use strict'

const http = require('http')
const https = require('https')
const { URL } = require('url')

function parseArgs() {
  const args = {
    backendUrl: 'http://127.0.0.1:8000',
    frontendUrl: 'http://127.0.0.1:5173',
    vus: 100,
    durationSec: 60,
    warmupSec: 2,
    minThinkMs: 250,
    maxThinkMs: 500,
  }
  for (let i = 2; i < process.argv.length; i++) {
    const k = process.argv[i]
    const v = process.argv[i + 1]
    if (k === '--backend-url' && v) { args.backendUrl = v; i++ }
    else if (k === '--frontend-url' && v) { args.frontendUrl = v; i++ }
    else if (k === '--vus' && v) { args.vus = Number(v); i++ }
    else if (k === '--duration' && v) { args.durationSec = Number(v); i++ }
    else if (k === '--warmup' && v) { args.warmupSec = Number(v); i++ }
    else if (k === '--min-think-ms' && v) { args.minThinkMs = Number(v); i++ }
    else if (k === '--max-think-ms' && v) { args.maxThinkMs = Number(v); i++ }
  }
  return args
}

function makeAgent(urlObj, maxSockets) {
  const mod = urlObj.protocol === 'https:' ? https : http
  return {
    mod,
    agent: new mod.Agent({ keepAlive: true, maxSockets, keepAliveMsecs: 10000 }),
  }
}

function sendRequest(client, urlObj, method, pathStr, bodyObj, headers = {}, timeoutMs = 15000) {
  return new Promise((resolve) => {
    const payload = bodyObj ? JSON.stringify(bodyObj) : null
    const reqHeaders = { ...headers }
    if (payload) {
      reqHeaders['Content-Type'] = 'application/json'
      reqHeaders['Content-Length'] = Buffer.byteLength(payload)
    }
    const opts = {
      protocol: urlObj.protocol,
      hostname: urlObj.hostname,
      port: urlObj.port || (urlObj.protocol === 'https:' ? 443 : 80),
      method,
      path: pathStr,
      headers: reqHeaders,
      agent: client.agent,
      timeout: timeoutMs,
    }
    const t0 = performance.now()
    const req = client.mod.request(opts, (res) => {
      let chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => {
        resolve({
          ok: res.statusCode >= 200 && res.statusCode < 400,
          statusCode: res.statusCode,
          ms: performance.now() - t0,
          body: Buffer.concat(chunks).toString('utf8'),
          error: null,
        })
      })
    })
    req.on('timeout', () => {
      req.destroy(new Error('Request timeout'))
    })
    req.on('error', (err) => {
      resolve({
        ok: false,
        statusCode: 0,
        ms: performance.now() - t0,
        body: '',
        error: err.message,
      })
    })
    if (payload) req.write(payload)
    req.end()
  })
}

async function main() {
  const cfg = parseArgs()
  const beUrl = new URL(cfg.backendUrl)
  const feUrl = new URL(cfg.frontendUrl)
  const maxSock = Math.max(150, cfg.vus + 50)
  const beClient = makeAgent(beUrl, maxSock)
  const feClient = makeAgent(feUrl, maxSock)

  try {
    // Provision virtual researcher identities for authenticated traffic
    const tokens = []
    const poolSize = 5
    for (let u = 0; u < poolSize; u++) {
      const email = `load_vu_${Date.now()}_${u}@biograph.edu`
      const reg = await sendRequest(beClient, beUrl, 'POST', '/api/auth/register', {
        full_name: `Load Researcher ${u + 1}`,
        email,
        password: 'LoadTestPass!2026',
        institution: 'BioGraph Load Bench',
      })
      if (!reg.ok) {
        throw new Error(`Failed to register VU seed user (${reg.statusCode}): ${reg.body}`)
      }
      tokens.push(JSON.parse(reg.body).access_token)
    }

    const scenarios = [
      { target: 'frontend', method: 'GET', path: '/', body: null, weight: 12 },
      { target: 'backend', method: 'GET', path: '/api/info', body: null, weight: 18 },
      { target: 'backend', method: 'GET', path: '/api/auth/profile', body: null, weight: 22 },
      { target: 'backend', method: 'GET', path: '/api/reports', body: null, weight: 18 },
      { target: 'backend', method: 'GET', path: '/api/graph/stats', body: null, weight: 10 },
      { target: 'backend', method: 'GET', path: '/api/graph/search?q=EGFR&limit=10', body: null, weight: 8 },
      { target: 'backend', method: 'GET', path: '/api/graph/overview?limit=20', body: null, weight: 4 },
      { target: 'backend', method: 'GET', path: '/api/dashboard/stats', body: null, weight: 4 },
      { target: 'backend', method: 'POST', path: '/api/ai/ask', body: { question: 'What drugs target EGFR?', limit: 10 }, weight: 4 },
    ]

    const weightedPool = []
    for (const sc of scenarios) {
      for (let i = 0; i < sc.weight; i++) weightedPool.push(sc)
    }

    // Brief steady-state connection pool warmup (not counted in measurement window)
    if (cfg.warmupSec > 0) {
      const warmAuth = { Authorization: `Bearer ${tokens[0]}` }
      for (const sc of scenarios) {
        const cl = sc.target === 'frontend' ? feClient : beClient
        const uo = sc.target === 'frontend' ? feUrl : beUrl
        await sendRequest(cl, uo, sc.method, sc.path, sc.body, sc.target === 'backend' ? warmAuth : {})
      }
      await new Promise((r) => setTimeout(r, cfg.warmupSec * 500))
    }

    const endpointMap = {}
    const secondBuckets = Array.from({ length: cfg.durationSec + 2 }, (_, idx) => ({
      second: idx + 1,
      requests: 0,
      errors: 0,
      latencies: [],
    }))
    const allLatencies = []
    let totalRequests = 0
    let totalPassed = 0
    let totalFailed = 0
    const statusDistribution = {}

    const startWallIso = new Date().toISOString()
    const startPerf = performance.now()
    const endPerf = startPerf + cfg.durationSec * 1000

    await Promise.all(
      Array.from({ length: cfg.vus }, async (_, vuIdx) => {
        const tok = tokens[vuIdx % tokens.length]
        const authHdr = { Authorization: `Bearer ${tok}` }
        // Slight initial stagger (< 500ms) avoids artificial synchronous thundering herd at t=0
        await new Promise((r) => setTimeout(r, (vuIdx / cfg.vus) * 400))

        while (performance.now() < endPerf) {
          const sc = weightedPool[Math.floor(Math.random() * weightedPool.length)]
          const cl = sc.target === 'frontend' ? feClient : beClient
          const uo = sc.target === 'frontend' ? feUrl : beUrl
          const hdr = sc.target === 'backend' ? authHdr : {}

          const res = await sendRequest(cl, uo, sc.method, sc.path, sc.body, hdr)
          const secIdx = Math.min(
            cfg.durationSec - 1,
            Math.max(0, Math.floor((performance.now() - startPerf) / 1000))
          )

          totalRequests += 1
          if (res.ok) totalPassed += 1
          else totalFailed += 1

          allLatencies.push(res.ms)
          const codeKey = String(res.statusCode)
          statusDistribution[codeKey] = (statusDistribution[codeKey] || 0) + 1

          const epKey = `${sc.method} ${sc.path}`
          if (!endpointMap[epKey]) {
            endpointMap[epKey] = {
              target: sc.target,
              method: sc.method,
              path: sc.path,
              requests: 0,
              passed: 0,
              failed: 0,
              latencies: [],
            }
          }
          const ep = endpointMap[epKey]
          ep.requests += 1
          if (res.ok) ep.passed += 1
          else ep.failed += 1
          ep.latencies.push(res.ms)

          const sb = secondBuckets[secIdx]
          sb.requests += 1
          if (!res.ok) sb.errors += 1
          sb.latencies.push(res.ms)

          const jitter = cfg.minThinkMs + Math.random() * Math.max(0, cfg.maxThinkMs - cfg.minThinkMs)
          await new Promise((r) => setTimeout(r, jitter))
        }
      })
    )

    const actualDurationSec = (performance.now() - startPerf) / 1000

    function summarize(arr) {
      if (!arr.length) return { min: 0, avg: 0, p50: 0, p95: 0, p99: 0, max: 0 }
      const sorted = [...arr].sort((a, b) => a - b)
      const pct = (p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]
      const sum = sorted.reduce((acc, v) => acc + v, 0)
      return {
        min: Number(sorted[0].toFixed(2)),
        avg: Number((sum / sorted.length).toFixed(2)),
        p50: Number(pct(0.5).toFixed(2)),
        p95: Number(pct(0.95).toFixed(2)),
        p99: Number(pct(0.99).toFixed(2)),
        max: Number(sorted[sorted.length - 1].toFixed(2)),
      }
    }

    const overallLatency = summarize(allLatencies)
    const endpoints = Object.values(endpointMap)
      .sort((a, b) => b.requests - a.requests)
      .map((ep) => ({
        target: ep.target,
        method: ep.method,
        path: ep.path,
        requests: ep.requests,
        passed: ep.passed,
        failed: ep.failed,
        error_rate_pct: Number(((ep.failed / ep.requests) * 100).toFixed(2)),
        rps: Number((ep.requests / actualDurationSec).toFixed(2)),
        ...summarize(ep.latencies),
      }))

    const timeseries = secondBuckets
      .slice(0, cfg.durationSec)
      .map((sb) => {
        const s = summarize(sb.latencies)
        return {
          second: sb.second,
          active_vus: cfg.vus,
          requests: sb.requests,
          rps: sb.requests,
          errors: sb.errors,
          avg_ms: s.avg,
          min_ms: s.min,
          p95_ms: s.p95,
          max_ms: s.max,
        }
      })

    const output = {
      config: cfg,
      executed_at_utc: startWallIso,
      completed_at_utc: new Date().toISOString(),
      duration_sec: Number(actualDurationSec.toFixed(2)),
      virtual_users: cfg.vus,
      total_requests: totalRequests,
      passed_requests: totalPassed,
      failed_requests: totalFailed,
      error_rate_pct: totalRequests ? Number(((totalFailed / totalRequests) * 100).toFixed(2)) : 0,
      rps: Number((totalRequests / actualDurationSec).toFixed(2)),
      latency_ms: overallLatency,
      status_distribution: statusDistribution,
      endpoints,
      timeseries,
    }

    process.stdout.write(JSON.stringify(output))
  } finally {
    beClient.agent.destroy()
    feClient.agent.destroy()
  }
}

main().catch((err) => {
  console.error('Load driver failed:', err)
  process.exit(1)
})
