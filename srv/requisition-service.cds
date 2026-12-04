using { sec.pr as db } from '../db/schema';

/**
 * All access is authenticated. Authorization is role based (@restrict.to) AND instance based
 * (@restrict.where) so that a role alone never grants access to other people's data.
 */
@path: '/requisitions'
@requires: 'authenticated-user'
service RequisitionService {

  @cds.query.limit: { default: 20, max: 50 }   // hard cap on page size
  @restrict: [
    { grant: 'CREATE', to: 'Requester' },
    { grant: ['READ', 'UPDATE', 'DELETE', 'submit'], to: 'Requester', where: 'createdBy = $user' },
    { grant: ['READ', 'approve', 'reject'], to: 'Approver', where: 'department = $user.department' },
    { grant: '*', to: 'Admin' }
  ]
  entity Requisitions as projection on db.Requisitions
    actions {
      action submit() returns Requisitions;
      action approve(reason : String(500)) returns Requisitions;
      action reject(reason : String(500) not null) returns Requisitions;
    };

  @cds.query.limit: { default: 20, max: 50 }
  @restrict: [
    { grant: ['CREATE', 'READ', 'UPDATE', 'DELETE'], to: 'Requester', where: 'requisition.createdBy = $user' },
    { grant: 'READ', to: 'Approver', where: 'requisition.department = $user.department' },
    { grant: '*', to: 'Admin' }
  ]
  entity Items as projection on db.Items;

  // Server-controlled fields can never be set by clients
  annotate Requisitions with {
    status         @readonly;
    requester      @readonly;
    department     @readonly;
    decidedBy      @readonly;
    decisionReason @readonly;
  };
}
