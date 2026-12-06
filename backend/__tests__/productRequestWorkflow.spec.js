const ArrangementRequest = require('../models/arrangementRequest');
const { stageForStatus, statusesForStage, OPEN_STATUSES, STAGES } = require('../utils/productRequestStages');
const { canTransition, transitions } = require('../utils/arrangementWorkflow');

describe('product request stages', () => {
  test('every request status maps to exactly one customer-facing stage', () => {
    const mapped = Object.values(STAGES).flatMap((stage) => stage.statuses);
    for (const status of ArrangementRequest.STATUSES) expect(mapped.filter((s) => s === status)).toHaveLength(1);
  });

  test('lifecycle Pending → Reviewing → Sourcing → Available → Fulfilled (+ Rejected / Cancelled)', () => {
    expect(stageForStatus('PENDING_REVIEW')).toBe('PENDING');
    expect(stageForStatus('CHECKING_AVAILABILITY')).toBe('REVIEWING');
    expect(stageForStatus('SOURCING')).toBe('SOURCING');
    expect(stageForStatus('AVAILABLE_AWAITING_ADVANCE')).toBe('AVAILABLE');
    expect(stageForStatus('COMPLETED')).toBe('FULFILLED');
    expect(stageForStatus('NOT_AVAILABLE')).toBe('REJECTED');
    expect(stageForStatus('CANCELLED')).toBe('CANCELLED');
    expect(statusesForStage('reviewing')).toEqual(['CHECKING_AVAILABILITY']);
    expect(statusesForStage('nope')).toBeNull();
  });

  test('open statuses (for duplicate detection) exclude closed stages', () => {
    expect(OPEN_STATUSES).toEqual(expect.arrayContaining(['PENDING_REVIEW', 'SOURCING', 'AVAILABLE_AWAITING_ADVANCE']));
    expect(OPEN_STATUSES).not.toEqual(expect.arrayContaining(['COMPLETED']));
    expect(OPEN_STATUSES).not.toContain('CANCELLED');
  });
});

describe('request workflow transitions', () => {
  test('supports the simple restock path and keeps the advance-payment path', () => {
    expect(canTransition('PENDING_REVIEW', 'CHECKING_AVAILABILITY')).toBe(true);
    expect(canTransition('CHECKING_AVAILABILITY', 'SOURCING')).toBe(true);
    expect(canTransition('SOURCING', 'AVAILABLE_AWAITING_ADVANCE')).toBe(true);
    expect(canTransition('AVAILABLE_AWAITING_ADVANCE', 'COMPLETED')).toBe(true);
    expect(canTransition('AVAILABLE_AWAITING_ADVANCE', 'ADVANCE_SUBMITTED')).toBe(true);
    expect(canTransition('ADVANCE_VERIFIED', 'ORDERED_FROM_SUPPLIER')).toBe(true);
  });

  test('closed requests cannot be reopened', () => {
    for (const closed of ['COMPLETED', 'CANCELLED', 'REJECTED', 'REFUNDED']) {
      expect(transitions[closed] || []).toEqual([]);
      expect(canTransition(closed, 'PENDING_REVIEW')).toBe(false);
    }
  });

  test('model accepts the short request form (no city/address) and keeps internal notes separate', () => {
    const request = new ArrangementRequest({ requestNumber: 'FXH-ARR-1', trackingToken: 't', productId: '6aef6347a610bcbd2a078197', quantity: 1, customer: { name: 'A B', phone: '03001234567' } });
    expect(request.validateSync()).toBeUndefined();
    expect(request.internalNotes).toEqual([]);
    expect(ArrangementRequest.schema.options.optimisticConcurrency).toBe(true);
  });
});
