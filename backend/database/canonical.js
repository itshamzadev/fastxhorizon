'use strict';
/**
 * Canonical value handling shared by the generator, the planner and the
 * runner. Release files store MongoDB values as relaxed Extended JSON so
 * ObjectIds and Dates survive the round trip through Git.
 */
const crypto = require('crypto');
const { EJSON } = require('mongoose').mongo.BSON;

/** Defaults the product schema applies when a field is absent. */
const FIELD_DEFAULTS = Object.freeze({
  allowArrangeOnRequest: false,
  compareAtPrice: null,
  tags: [],
  images: [],
  specifications: [],
  attributes: [],
  variantAttributes: [],
  variantsEnabled: false,
  featured: false,
  imageAlt: '',
  shortDescription: '',
  longDescription: '',
  subcategory: '',
  clothingType: '',
  fabricMaterial: '',
  description: '',
  filters: null,
});

// Wrapped in { v } so bare primitives (numbers, strings) round-trip as well.
function toEjson(value) {
  if (value === undefined) return null;
  return EJSON.serialize({ v: value }, { relaxed: true }).v;
}

function fromEjson(value) {
  if (value === undefined || value === null) return value ?? null;
  return EJSON.deserialize({ v: value }, { relaxed: true }).v;
}

function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    return Object.keys(value).sort().reduce((out, key) => {
      if (value[key] !== undefined) out[key] = sortKeys(value[key]);
      return out;
    }, {});
  }
  return value;
}

/** Stable JSON string: keys sorted, undefined removed, BSON types as EJSON. */
function canonicalJson(value) {
  return JSON.stringify(sortKeys(toEjson(value)));
}

function sha256(input) {
  return crypto.createHash('sha256').update(input).digest('hex');
}

/**
 * Normalized form used for equality: absent values compare equal to the
 * schema default, so "undefined" and "false" do not count as a change.
 */
function normalizeField(field, value) {
  if (value === undefined || value === null) {
    return Object.prototype.hasOwnProperty.call(FIELD_DEFAULTS, field) ? FIELD_DEFAULTS[field] : null;
  }
  return value;
}

function sameValue(field, a, b) {
  return canonicalJson(normalizeField(field, a)) === canonicalJson(normalizeField(field, b));
}

/**
 * Checksum over a release document (plain JSON exactly as stored on disk),
 * excluding its own checksum block.
 */
function releaseChecksum(release) {
  const { checksum, ...payload } = release || {};
  return sha256(JSON.stringify(sortKeys(payload)));
}

module.exports = { FIELD_DEFAULTS, canonicalJson, fromEjson, normalizeField, releaseChecksum, sameValue, sha256, sortKeys, toEjson };
