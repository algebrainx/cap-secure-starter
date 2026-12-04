const cds = require('@sap/cds')
const mw = require('./lib/security-middleware')

const log = cds.log('http')

// Runs before CAP mounts its services: security middleware must come first.
cds.on('bootstrap', app => {
  app.disable('x-powered-by')
  // Behind the BTP router / a reverse proxy set TRUST_PROXY (e.g. "1") so req.ip is the client IP.
  if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY)
  app.use(mw.requestLogger(log))
  app.use(mw.securityHeaders())
  app.use(mw.corsAllowList())
  app.use(mw.rateLimit({
    windowMs: Number(process.env.RATE_LIMIT_WINDOW_MS) || 60_000,
    max: Number(process.env.RATE_LIMIT_MAX) || 100
  }))
  app.get('/health', (req, res) => res.json({ status: 'UP' })) // unauthenticated, no data
})

// After all CAP routes: JSON 404 + generic error handler for anything CAP did not handle.
cds.on('served', () => {
  const app = cds.app
  app.use(mw.notFound)
  app.use(mw.errorHandler(log))
})

module.exports = cds.server
