const cds = require('@sap/cds')

// NOTE: no cds.User.Privileged / cds.tx({user:...}) / srv.run without the caller's context here.
// All reads below use the request's own transaction (req / SELECT.from(...) inside the handler),
// so the instance-based @restrict rules also apply to those lookups.

module.exports = class RequisitionService extends cds.ApplicationService {
  init() {
    const { Requisitions } = this.entities

    // Server-controlled fields are filled from the authenticated user, never from the payload.
    this.before('CREATE', Requisitions, req => {
      const department = req.user.attr?.department
      if (!department) return req.reject(403, 'USER_WITHOUT_DEPARTMENT')
      Object.assign(req.data, {
        requester: req.user.id,
        department,
        status: 'DRAFT',
        decidedBy: null,
        decisionReason: null
      })
    })

    // Only drafts may be edited or deleted by their owner. Admins may always act.
    this.before(['UPDATE', 'DELETE'], Requisitions, async req => {
      if (req.user.is('Admin')) return
      const id = req.data.ID ?? req.params?.[0]?.ID ?? req.params?.[0]
      const row = await SELECT.one.from(Requisitions).columns('status').where({ ID: id })
      if (row && row.status !== 'DRAFT') return req.reject(409, 'ONLY_DRAFT_EDITABLE')
    })

    this.on('submit', Requisitions, req => this.#transition(req, ['DRAFT'], 'SUBMITTED'))
    this.on('approve', Requisitions, req => this.#transition(req, ['SUBMITTED'], 'APPROVED'))
    this.on('reject', Requisitions, req => this.#transition(req, ['SUBMITTED'], 'REJECTED'))

    return super.init()
  }

  /** State machine: DRAFT -> SUBMITTED -> APPROVED | REJECTED. Nothing else is allowed. */
  async #transition(req, allowedFrom, to) {
    const { Requisitions } = this.entities
    const id = req.params[0]?.ID ?? req.params[0]
    // Runs in the caller's context -> instance-based restrictions apply (404 if not visible).
    const row = await SELECT.one.from(Requisitions).where({ ID: id })
    if (!row) return req.reject(404, 'REQUISITION_NOT_FOUND')
    if (!allowedFrom.includes(row.status))
      return req.reject(409, `INVALID_TRANSITION`, [row.status, to])
    // Four-eyes principle: nobody decides on their own request (not even with several roles).
    if (to !== 'SUBMITTED' && row.createdBy === req.user.id)
      return req.reject(403, 'CANNOT_DECIDE_OWN_REQUISITION')

    const patch = { status: to }
    if (to !== 'SUBMITTED') {
      patch.decidedBy = req.user.id
      patch.decisionReason = req.data.reason ?? null
    }
    // Conditional update guards against concurrent transitions (optimistic check on status).
    const n = await UPDATE(Requisitions).set(patch).where({ ID: id, status: row.status })
    if (!n) return req.reject(409, 'CONCURRENT_MODIFICATION')
    return SELECT.one.from(Requisitions).where({ ID: id })
  }
}
