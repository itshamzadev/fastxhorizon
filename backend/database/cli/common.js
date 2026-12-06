'use strict';
/** Shared helpers for the local database release commands. Local MongoDB only. */
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });
const { MongoClient } = require('mongoose').mongo;

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

function arg(name, fallback = undefined) {
  const prefix = `--${name}=`;
  const hit = process.argv.slice(2).find((value) => value === `--${name}` || value.startsWith(prefix));
  if (!hit) return fallback;
  return hit === `--${name}` ? true : hit.slice(prefix.length);
}

function assertLocalUri(uri, label) {
  if (!uri) throw new Error(`${label} is required.`);
  let parsed;
  try { parsed = new URL(uri); } catch { throw new Error(`${label} is not a valid MongoDB URI.`); }
  const hosts = parsed.host.split(',').map((host) => host.replace(/:\d+$/, ''));
  if (!hosts.every((host) => LOCAL_HOSTS.has(host))) throw new Error(`${label} must point to a local MongoDB (localhost/127.0.0.1). These commands never connect to production.`);
  return parsed;
}

function withDb(uri, dbName) {
  const parsed = new URL(uri);
  parsed.pathname = `/${dbName}`;
  return parsed.toString();
}

async function openDb(uri, label) {
  const parsed = assertLocalUri(uri, label);
  const name = parsed.pathname.replace(/^\//, '');
  if (!name) throw new Error(`${label} must include a database name.`);
  const client = await MongoClient.connect(uri, { serverSelectionTimeoutMS: 5000 });
  return { client, db: client.db(name), name };
}

function fail(error) {
  console.error(`\n✖ ${error.message}`);
  process.exitCode = 1;
}

module.exports = { arg, assertLocalUri, fail, openDb, withDb };
