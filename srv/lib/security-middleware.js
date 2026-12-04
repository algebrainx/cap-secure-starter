// Express middleware used by srv/server.js. Kept dependency-light and unit-testable.
const helmet = require('helmet')
const cors = require('cors')

/** Security headers (helmet defaults + a strict CSP suitable for a JSON API). */
function securityHeaders() {
  return helmet({
    contentSecurityPolicy: { useDefaults: false, directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
    referrerPolicy: { policy: 'no-referrer' },
    crossOriginResourcePolicy: { policy: 'same-origin' },
    hsts: { maxAge: 15552000, includeSubDomains: true }
  })
}

/** CORS allow-list from env CORS_ORIGINS (comma separated). Empty/unset = no cross-origin access. */
function corsAllowList(env = process.env) {
  const allowed = (env.CORS_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean)
  return cors({
    origin(origin, cb) {
      // no Origin header (curl, server-to-server) -> CORS is not applicable
      if (!origin) return cb(null, false)
      cb(null, allowed.includes(origin))
    },
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type', 'X-CSRF-Token'],
    maxAge: 600
  })
}

/**
 * Minimal fixed-window, in-memory rate limiter per client IP.
 * LIMITATIONS: state is per process (not shared between instances/restarts) and the client IP
 * depends on `trust proxy`. It only takes the edge off trivial abuse. In production use the
 * platform (approuter / API Management / WAF / ingress) for real rate limiting.
 */
function rateLimit({ windowMs = 60_000, max = 100, now = Date.now } = {}) {
  const hits = new Map()
  let last = now()
  return function rateLimiter(req, res, next) {
    const t = now()
    if (t - last > windowMs) { hits.clear(); last = t }   // cheap cleanup, bounded memory
    const key = req.ip || 'unknown'
    const n = (hits.get(key) || 0) + 1
    hits.set(key, n)
    res.setHeader('RateLimit-Limit', String(max))
    res.setHeader('RateLimit-Remaining', String(Math.max(0, max - n)))
    if (n > max) {
      res.setHeader('Retry-After', String(Math.ceil((last + windowMs - t) / 1000)))
      return res.status(429).json({ error: { code: '429', message: 'Too Many Requests' } })
    }
    next()
  }
}

/**
 * Structured request log (one JSON-able record per request).
 * Logs: method, path WITHOUT query string, status, duration, request id.
 * Never logs: headers (Authorization, Cookie), bodies, query strings, user ids, IPs.
 */
function requestLogger(log) {
  const { randomUUID } = require('node:crypto')
  return function (req, res, next) {
    const start = process.hrtime.bigint()
    const id = randomUUID()
    res.setHeader('X-Request-Id', id)
    res.on('finish', () => {
      log.info({
        reqId: id,
        method: req.method,
        path: req.path.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, ':id'),
        status: res.statusCode,
        ms: Number(process.hrtime.bigint() - start) / 1e6
      })
    })
    next()
  }
}

/** Last-resort handler for errors outside CAP services (bad JSON etc.). Never leaks stack/details. */
function errorHandler(log) {
  return function (err, req, res, next) { // eslint-disable-line no-unused-vars
    const status = Number.isInteger(err?.status) && err.status >= 400 && err.status < 600 ? err.status : 500
    log.error({ status, name: err?.name, message: status >= 500 ? undefined : err?.message })
    if (res.headersSent) return
    res.status(status).json({ error: { code: String(status), message: status >= 500 ? 'Internal Server Error' : 'Bad Request' } })
  }
}

function notFound(req, res) {
  res.status(404).json({ error: { code: '404', message: 'Not Found' } })
}

module.exports = { securityHeaders, corsAllowList, rateLimit, requestLogger, errorHandler, notFound }
