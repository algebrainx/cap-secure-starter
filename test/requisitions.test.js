const { test, describe, before, after } = require('node:test')
const assert = require('node:assert/strict')
const cds = require('@sap/cds')

// Starts the real CAP server in-process on a random port (mocked users from .cdsrc.json) and
// talks to it with real HTTP requests.
let base
let server
const authHeader = u => 'Basic ' + Buffer.from(`${u}:${u}`).toString('base64')

async function call(method, path, user, body, headers = {}) {
  const res = await fetch(base + path, {
    method,
    headers: {
      ...(user ? { Authorization: authHeader(user) } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...headers
    },
    body: body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined
  })
  const text = await res.text()
  let json
  try { json = JSON.parse(text) } catch { /* not json */ }
  return { status: res.status, headers: res.headers, text, json }
}

const R = '/requisitions/Requisitions'
const valid = (extra = {}) => ({ title: 'Laptops', amount: 1500.5, currency: 'EUR', ...extra })
async function createSubmitted(user = 'alice') {
  const c = await call('POST', R, user, valid())
  assert.equal(c.status, 201, c.text)
  const s = await call('POST', `${R}(${c.json.ID})/RequisitionService.submit`, user, {})
  assert.equal(s.status, 200, s.text)
  return c.json.ID
}

before(async () => {
  process.env.RATE_LIMIT_MAX = '100000'   // keep the limiter out of the way (tested separately)
  require('../srv/server.js') // registers the security middleware (bootstrap/served hooks)
  server = await cds.server({ port: 0, in_memory: true })
  await new Promise(r => (server.listening ? r() : server.once('listening', r)))
  base = `http://127.0.0.1:${server.address().port}`
})
after(() => new Promise(r => server.close(r)))

describe('authentication', () => {
  test('unauthenticated request -> 401', async () => {
    const r = await call('GET', R)
    assert.equal(r.status, 401)
  })
  test('wrong password -> 401', async () => {
    const r = await call('GET', R, null, undefined, { Authorization: 'Basic ' + Buffer.from('alice:nope').toString('base64') })
    assert.equal(r.status, 401)
  })
  test('/health is public and returns no data', async () => {
    const r = await call('GET', '/health')
    assert.equal(r.status, 200)
    assert.deepEqual(r.json, { status: 'UP' })
  })
})

describe('requester', () => {
  test('creates a requisition; server sets requester/department/status', async () => {
    const r = await call('POST', R, 'alice', valid({ status: 'APPROVED', requester: 'mallory', department: 'IT' }))
    assert.equal(r.status, 201, r.text)
    assert.equal(r.json.status, 'DRAFT')
    assert.equal(r.json.requester, 'alice')
    assert.equal(r.json.department, 'SALES')
    assert.equal(r.json.createdBy, 'alice')
  })
  test('sees only own requisitions in lists', async () => {
    await call('POST', R, 'bob', valid({ title: 'bob-only' }))
    const a = await call('GET', R, 'alice')
    assert.equal(a.status, 200)
    assert.ok(a.json.value.length > 0)
    assert.ok(a.json.value.every(x => x.createdBy === 'alice'))
  })
  test('other requester cannot read it by key (404/403)', async () => {
    const c = await call('POST', R, 'alice', valid({ title: 'secret' }))
    const r = await call('GET', `${R}(${c.json.ID})`, 'bob')
    assert.ok([403, 404].includes(r.status), `got ${r.status}`)
    const u = await call('PATCH', `${R}(${c.json.ID})`, 'bob', { title: 'hijack' })
    assert.ok([403, 404].includes(u.status), `got ${u.status}`)
    const d = await call('DELETE', `${R}(${c.json.ID})`, 'bob')
    assert.ok([403, 404].includes(d.status), `got ${d.status}`)
  })
  test('requester cannot approve or delete after submit', async () => {
    const id = await createSubmitted('alice')
    const a = await call('POST', `${R}(${id})/RequisitionService.approve`, 'alice', {})
    assert.equal(a.status, 403)
    const e = await call('PATCH', `${R}(${id})`, 'alice', { title: 'changed' })
    assert.equal(e.status, 409)
  })
  test('items of a foreign requisition are not readable', async () => {
    const c = await call('POST', R, 'alice', { ...valid(), items: [{ description: 'Mouse', quantity: 2, unitPrice: 10 }] })
    assert.equal(c.status, 201, c.text)
    const own = await call('GET', '/requisitions/Items', 'alice')
    assert.ok(own.json.value.length >= 1)
    const foreign = await call('GET', '/requisitions/Items', 'bob')
    assert.equal(foreign.json.value.length, 0)
  })
})

describe('approval workflow', () => {
  test('approver of the same department approves', async () => {
    const id = await createSubmitted('alice')
    const r = await call('POST', `${R}(${id})/RequisitionService.approve`, 'carol', { reason: 'ok' })
    assert.equal(r.status, 200, r.text)
    assert.equal(r.json.status, 'APPROVED')
    assert.equal(r.json.decidedBy, 'carol')
  })
  test('approver can reject with reason', async () => {
    const id = await createSubmitted('alice')
    const r = await call('POST', `${R}(${id})/RequisitionService.reject`, 'carol', { reason: 'too expensive' })
    assert.equal(r.status, 200, r.text)
    assert.equal(r.json.status, 'REJECTED')
  })
  test('approver of another department cannot see or approve', async () => {
    const id = await createSubmitted('alice')
    const g = await call('GET', `${R}(${id})`, 'dave')
    assert.ok([403, 404].includes(g.status))
    const r = await call('POST', `${R}(${id})/RequisitionService.approve`, 'dave', {})
    assert.ok([403, 404].includes(r.status), `got ${r.status}`)
  })
  test('approver cannot approve own request (four eyes)', async () => {
    const c = await call('POST', R, 'frank', valid())
    await call('POST', `${R}(${c.json.ID})/RequisitionService.submit`, 'frank', {})
    const r = await call('POST', `${R}(${c.json.ID})/RequisitionService.approve`, 'frank', {})
    assert.equal(r.status, 403)
  })
  test('invalid transitions are rejected (409)', async () => {
    const c = await call('POST', R, 'alice', valid())
    // DRAFT -> APPROVED not allowed
    const a = await call('POST', `${R}(${c.json.ID})/RequisitionService.approve`, 'carol', {})
    assert.equal(a.status, 409, a.text)
    // APPROVED -> APPROVED / REJECTED not allowed
    const id = await createSubmitted('alice')
    await call('POST', `${R}(${id})/RequisitionService.approve`, 'carol', {})
    const again = await call('POST', `${R}(${id})/RequisitionService.reject`, 'carol', { reason: 'x' })
    assert.equal(again.status, 409)
    // submit twice
    const twice = await call('POST', `${R}(${id})/RequisitionService.submit`, 'alice', {})
    assert.equal(twice.status, 409)
  })
  test('approver cannot create requisitions', async () => {
    const r = await call('POST', R, 'carol', valid())
    assert.equal(r.status, 403)
  })
})

describe('input validation', () => {
  for (const [name, body] of [
    ['amount 0', valid({ amount: 0 })],
    ['negative amount', valid({ amount: -5 })],
    ['amount above limit', valid({ amount: 1000001 })],
    ['missing title', { amount: 10, currency: 'EUR' }],
    ['title too long', valid({ title: 'x'.repeat(101) })],
    ['unknown currency', valid({ currency: 'XXX' })],
    ['item quantity 0', { ...valid(), items: [{ description: 'a', quantity: 0, unitPrice: 1 }] }]
  ]) {
    test(`rejects ${name} with 400`, async () => {
      const r = await call('POST', R, 'alice', body)
      assert.equal(r.status, 400, r.text)
    })
  }
  test('reject action requires a reason', async () => {
    const id = await createSubmitted('alice')
    const r = await call('POST', `${R}(${id})/RequisitionService.reject`, 'carol', {})
    assert.equal(r.status, 400, r.text)
  })
})

describe('admin', () => {
  test('admin can read all and delete', async () => {
    const c = await call('POST', R, 'alice', valid())
    const g = await call('GET', `${R}(${c.json.ID})`, 'erin')
    assert.equal(g.status, 200)
    const d = await call('DELETE', `${R}(${c.json.ID})`, 'erin')
    assert.equal(d.status, 204)
    const after = await call('GET', `${R}(${c.json.ID})`, 'erin')
    assert.equal(after.status, 404)
  })
  test('approver cannot delete', async () => {
    const id = await createSubmitted('alice')
    const d = await call('DELETE', `${R}(${id})`, 'carol')
    assert.equal(d.status, 403)
  })
})

describe('hardening', () => {
  test('page size is capped at 50', async () => {
    for (let i = 0; i < 55; i++) await call('POST', R, 'erin', valid({ title: `bulk-${i}` }))
    const r = await call('GET', `${R}?$top=1000`, 'erin')
    assert.equal(r.status, 200)
    assert.equal(r.json.value.length, 50)
    const d = await call('GET', R, 'erin')
    assert.equal(d.json.value.length, 20)
  })
  test('security headers are present', async () => {
    const r = await call('GET', R, 'alice')
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff')
    assert.match(r.headers.get('content-security-policy'), /default-src 'none'/)
    assert.ok(r.headers.get('strict-transport-security'))
    assert.equal(r.headers.get('x-powered-by'), null)
    assert.ok(r.headers.get('x-request-id'))
  })
  test('CORS: no allow-list -> no CORS headers', async () => {
    const r = await call('GET', R, 'alice', undefined, { Origin: 'https://evil.example' })
    assert.equal(r.headers.get('access-control-allow-origin'), null)
  })
  test('errors never contain stack traces or file paths', async () => {
    const responses = [
      await call('GET', '/does-not-exist', 'alice'),
      await call('POST', R, 'alice', '{not json'),
      await call('POST', R, 'alice', valid({ amount: -1 })),
      await call('GET', `${R}(not-a-uuid)`, 'alice'),
      await call('GET', R + '?$filter=bogus%20eq', 'alice'),
      await call('GET', R)
    ]
    for (const r of responses) {
      assert.ok(r.status >= 400 && r.status < 500, `${r.status} ${r.text}`)
      assert.doesNotMatch(r.text, /\bat\s+\S+\s+\(|node_modules|stack|\.js:\d+/i, r.text)
    }
  })
})

describe('middleware units', () => {
  const { rateLimit, corsAllowList } = require('../srv/lib/security-middleware')
  test('rate limiter answers 429 after max requests and resets after the window', () => {
    let t = 0
    const rl = rateLimit({ windowMs: 1000, max: 2, now: () => t })
    const mk = () => { const res = { h: {}, setHeader(k, v) { this.h[k] = v }, status(c) { this.code = c; return this }, json(b) { this.body = b } }; return res }
    const run = () => { const res = mk(); let nexted = false; rl({ ip: '1.2.3.4' }, res, () => { nexted = true }); return { res, nexted } }
    assert.ok(run().nexted); assert.ok(run().nexted)
    const blocked = run()
    assert.equal(blocked.res.code, 429); assert.ok(!blocked.nexted)
    t = 5000
    assert.ok(run().nexted)
  })
  test('CORS allow-list from env', async () => {
    const mw = corsAllowList({ CORS_ORIGINS: 'https://ok.example, https://b.example' })
    const run = origin => new Promise(resolve => {
      const headers = {}
      mw({ method: 'GET', headers: { origin } }, { setHeader: (k, v) => { headers[k.toLowerCase()] = v }, getHeader: k => headers[k.toLowerCase()], end() {}, statusCode: 200 }, () => resolve(headers))
    })
    assert.equal((await run('https://ok.example'))['access-control-allow-origin'], 'https://ok.example')
    assert.equal((await run('https://evil.example'))['access-control-allow-origin'], undefined)
  })
  test('error handler hides details of 5xx errors', () => {
    const { errorHandler } = require('../srv/lib/security-middleware')
    const logged = []
    const h = errorHandler({ error: x => logged.push(x) })
    const res = { statusCode: 0, status(c) { this.statusCode = c; return this }, json(b) { this.body = b } }
    const err = new Error('SELECT * FROM secret_table failed at /srv/app/db.js:10')
    h(err, {}, res, () => {})
    assert.equal(res.statusCode, 500)
    assert.deepEqual(res.body, { error: { code: '500', message: 'Internal Server Error' } })
    assert.doesNotMatch(JSON.stringify(logged), /secret_table|db\.js/)
  })
})
