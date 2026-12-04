using { cuid, managed } from '@sap/cds/common';

namespace sec.pr;

@assert.range
type CurrencyCode : String(3) enum { EUR; USD; GBP; CHF; };
@assert.range
type Status       : String(10) enum { DRAFT; SUBMITTED; APPROVED; REJECTED; };

/** A purchase requisition. cuid = UUID key, managed = createdAt/By, modifiedAt/By (audit-friendly). */
entity Requisitions : cuid, managed {
  title      : String(100) @mandatory;
  amount     : Decimal(15, 2) @mandatory @assert.range: [0.01, 1000000];
  currency   : CurrencyCode default 'EUR' @mandatory;
  status     : Status default 'DRAFT';
  requester  : String(255);            // set by the server from the logged-in user
  department : String(40);             // set by the server from the user attribute "department"
  decidedBy  : String(255);            // set by the server on approve/reject
  decisionReason : String(500);
  items      : Composition of many Items on items.requisition = $self;
}

entity Items : cuid {
  requisition : Association to Requisitions @mandatory;
  description : String(200) @mandatory;
  quantity    : Integer @mandatory @assert.range: [1, 10000];
  unitPrice   : Decimal(15, 2) @mandatory @assert.range: [0, 1000000];
}
