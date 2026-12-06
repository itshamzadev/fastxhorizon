'use strict';
/**
 * Inventory protection rules. Pure functions: no database access, so the
 * rules can be proven by unit tests and reused by preview, apply and resume.
 *
 * Permanent rule (INCREMENTAL_UPDATE): stock and availability of an EXISTING
 * product or variant are never written. Any such value in a release is
 * ignored and recorded as protected. New products and new variants may carry
 * their initial stock.
 *
 * One-time rule (INITIAL_CATALOG_SYNC): approved local stock adjustments are
 * applied with a three-way comparison between the production snapshot the
 * release was generated from (from), the approved local value (to) and the
 * live production value (current):
 *   current == to                          -> already in sync, nothing to do
 *   current == from and no sales since     -> set to `to` (compare-and-set)
 *   anything else (sales, manual changes)  -> conflict; needs explicit approval.
 *     For numeric stock the approved value keeps production's movement:
 *     max(0, current + (to - from)), so sold stock is never restored.
 * Always a conflict (explicit approval), even when production is unchanged:
 *   - the item is in an open production order (placed at any time, not yet
 *     delivered or cancelled): its stock/availability is a live reservation;
 *   - a change of inventoryMode (it changes what customers are told about
 *     availability), and an availability change that depends on such a
 *     mode change which is not being applied.
 */
const { PROTECTED_INVENTORY_FIELDS, RELEASE_TYPES } = require('./constants');
const { normalizeField, sameValue } = require('./canonical');

function isInventoryField(field) {
  return PROTECTED_INVENTORY_FIELDS.includes(field);
}

function toCount(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : 0;
}

/**
 * Decide what happens to one inventory field of one existing product/variant.
 *
 * @param {object} input
 * @param {string} input.releaseType
 * @param {string} input.field            stock | availabilityStatus | inventoryMode | allowArrangeOnRequest
 * @param {*} input.from                  value in the production snapshot
 * @param {*} input.to                    approved local value
 * @param {*} input.current               live production value
 * @param {number} [input.soldSinceSnapshot]  units in orders placed after the snapshot
 * @param {number} [input.openOrderUnits]     units in open (undelivered, uncancelled) orders
 * @param {string|null} [input.pendingModeChange]  target inventoryMode of a mode change that is not applied
 * @param {boolean} [input.approved]      administrator approved this conflict
 * @param {number|null} [input.resultingStock]  numeric stock after this release (for availability checks)
 * @param {string} [input.resultingMode]  inventoryMode after this release
 * @returns {{action: 'apply'|'in_sync'|'protected'|'conflict', target?: *, proposed?: *, reason: string, requiresApproval: boolean}}
 */
function decideInventoryField(input) {
  const { releaseType, field, from, to, current } = input;
  if (!isInventoryField(field)) throw new Error(`${field} is not an inventory field.`);

  if (releaseType !== RELEASE_TYPES.INITIAL_CATALOG_SYNC) {
    return { action: 'protected', reason: 'Existing production stock is never changed by an incremental release.', requiresApproval: false };
  }

  if (sameValue(field, current, to)) {
    return { action: 'in_sync', reason: 'Production already has this value.', requiresApproval: false };
  }

  const sold = toCount(input.soldSinceSnapshot);
  const openUnits = toCount(input.openOrderUnits);
  const unchangedSinceSnapshot = sameValue(field, current, from);

  if (openUnits > 0) {
    const proposed = field === 'stock' ? Math.max(0, toCount(current) + toCount(to) - toCount(from)) : to;
    return conflict(input, proposed, `${openUnits} unit(s) are in open production orders (reserved). Live reservations are never changed without approval.`, 'open_order');
  }
  if (field === 'inventoryMode') {
    return conflict(input, to, `Changes how availability is shown to customers (${normalizeField(field, current) ?? 'unset'} -> ${normalizeField(field, to)}).`, 'mode_change');
  }
  if (field === 'availabilityStatus' && input.pendingModeChange) {
    // Not approvable on its own: it would leave availability and mode inconsistent.
    // It follows the mode change automatically once that change is approved.
    return { action: 'conflict', proposed: to, rule: 'mode_dependency', reason: `Follows the inventoryMode change to ${input.pendingModeChange}; approve that change to apply this one.`, requiresApproval: false };
  }

  if (field === 'stock') {
    const currentStock = toCount(current);
    const delta = toCount(to) - toCount(from);
    const proposed = Math.max(0, currentStock + delta);
    if (unchangedSinceSnapshot && sold === 0) {
      return { action: 'apply', target: toCount(to), reason: 'Approved local stock adjustment; production unchanged since the snapshot.', requiresApproval: false };
    }
    const why = sold > 0
      ? `${sold} unit(s) were ordered in production after the snapshot.`
      : 'Production stock changed after the snapshot.';
    return conflict(input, proposed, `${why} Proposed value keeps production's movement: ${currentStock} ${delta >= 0 ? '+' : '-'} ${Math.abs(delta)} = ${proposed}.`, sold > 0 ? 'sold_since_snapshot' : 'changed_since_snapshot');
  }

  // Never mark a numeric-stock item as in stock while it has no stock.
  if (field === 'availabilityStatus' && normalizeField(field, to) === 'IN_STOCK') {
    const mode = input.resultingMode || 'NUMERIC';
    if (mode === 'NUMERIC' && toCount(input.resultingStock) === 0) {
      return conflict(input, to, 'Would mark a sold-out numeric-stock item as in stock.', 'sold_out_in_stock');
    }
  }

  if (unchangedSinceSnapshot) {
    return { action: 'apply', target: to, reason: 'Approved local change; production unchanged since the snapshot.', requiresApproval: false };
  }
  return conflict(input, to, 'Production value changed after the snapshot.', 'changed_since_snapshot');
}

function conflict(input, proposed, reason, rule) {
  if (input.approved) {
    return { action: 'apply', target: proposed, proposed, rule, reason: `Approved by administrator. ${reason}`, requiresApproval: true };
  }
  return { action: 'conflict', proposed, rule, reason, requiresApproval: true };
}

/**
 * Remove inventory fields from a set of field changes for an existing record.
 * Returns the remaining changes and the list of fields that were protected.
 */
function stripInventoryFields(changes = {}) {
  const kept = {};
  const protectedFields = [];
  for (const [field, change] of Object.entries(changes)) {
    if (isInventoryField(field)) protectedFields.push(field);
    else kept[field] = change;
  }
  return { kept, protectedFields };
}

module.exports = { decideInventoryField, isInventoryField, stripInventoryFields, toCount };
