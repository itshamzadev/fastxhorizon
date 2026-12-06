'use strict';
/**
 * Customer-facing lifecycle stages for product ("Request This Product")
 * requests, layered over the detailed ArrangementRequest statuses that drive
 * the 50% advance workflow. Stages are used for filtering and display; the
 * detailed status remains the source of truth for transitions.
 *
 *   Pending → Reviewing → Sourcing → Available → Fulfilled  (+ Rejected, Cancelled)
 */
const STAGES = {
  PENDING: { label: 'Pending', statuses: ['PENDING_REVIEW'] },
  REVIEWING: { label: 'Reviewing', statuses: ['CHECKING_AVAILABILITY'] },
  SOURCING: { label: 'Sourcing', statuses: ['SOURCING', 'ADVANCE_VERIFIED', 'ORDERED_FROM_SUPPLIER'] },
  AVAILABLE: { label: 'Available', statuses: ['AVAILABLE_AWAITING_ADVANCE', 'AVAILABLE_CONFIRMED', 'ADVANCE_PENDING', 'ADVANCE_SUBMITTED', 'PRODUCT_ARRIVED', 'READY_FOR_DELIVERY', 'READY_TO_DISPATCH', 'SHIPPED'] },
  FULFILLED: { label: 'Fulfilled', statuses: ['DELIVERED', 'COMPLETED'] },
  REJECTED: { label: 'Rejected', statuses: ['REJECTED', 'NOT_AVAILABLE', 'UNAVAILABLE'] },
  CANCELLED: { label: 'Cancelled', statuses: ['CANCELLED', 'REFUND_PENDING', 'REFUNDED'] },
};

const STAGE_BY_STATUS = new Map(Object.entries(STAGES).flatMap(([stage, def]) => def.statuses.map((status) => [status, stage])));

function stageForStatus(status) {
  return STAGE_BY_STATUS.get(String(status || '')) || 'PENDING';
}

function statusesForStage(stage) {
  return STAGES[String(stage || '').toUpperCase()]?.statuses || null;
}

// Requests in these stages are still "open" for duplicate detection.
const OPEN_STAGES = ['PENDING', 'REVIEWING', 'SOURCING', 'AVAILABLE'];
const OPEN_STATUSES = OPEN_STAGES.flatMap((stage) => STAGES[stage].statuses);

module.exports = { STAGES, stageForStatus, statusesForStage, OPEN_STATUSES };
