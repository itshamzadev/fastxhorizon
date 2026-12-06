'use strict';
/**
 * Restore a backup produced by backup.js.
 *
 * Verification restore into a NEW, EMPTY database (default, safest):
 *   node scripts/catalog-upgrade/restore.js --from=<backupDir> --db=fastxhorizon_working_verify
 *
 * Rollback of specific collections in an existing database (explicit):
 *   node scripts/catalog-upgrade/restore.js --from=<backupDir> --collections=products,categories --replace
 *
 * Without --replace the script refuses to write into any collection that
 * already contains documents. With --replace it restores ONLY the listed
 * collections, after first saving their current contents to
 * <backupDir>/pre-restore-<timestamp>/ so the rollback itself is reversible.
 * Indexes from the backup are recreated (MongoDB 7 compatible definitions).
 */
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { EJSON } = require('mongoose').mongo.BSON;
const { arg, connect } = require('./lib');

async function readDocs(file) {
  const docs = [];
  const rl = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity });
  for await (const line of rl) if (line.trim()) docs.push(EJSON.parse(line, { relaxed: false }));
  return docs;
}

async function main() {
  const from = arg('from');
  if (!from) throw new Error('--from=<backupDir> is required.');
  const dir = path.resolve(String(from));
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  const replace = arg('replace') === true;
  const only = arg('collections') ? String(arg('collections')).split(',').map((s) => s.trim()).filter(Boolean) : Object.keys(manifest.collections);
  if (replace && !arg('collections')) throw new Error('--replace requires an explicit --collections= list.');
  const { client, db, target } = await connect();
  try {
    for (const name of only) {
      if (!manifest.collections[name]) throw new Error(`Collection ${name} is not in this backup.`);
      const existing = await db.collection(name).countDocuments();
      if (existing > 0 && !replace) throw new Error(`Refusing: ${target.display}.${name} already has ${existing} documents (use --replace with --collections).`);
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const report = { target: target.display, from: dir, restored: {} };
    for (const name of only) {
      const docs = await readDocs(path.join(dir, `${name}.ejson`));
      if (docs.length !== manifest.collections[name].count) throw new Error(`${name}: backup file has ${docs.length} docs, manifest says ${manifest.collections[name].count}.`);
      const collection = db.collection(name);
      if (replace) {
        const safety = path.join(dir, `pre-restore-${stamp}`);
        fs.mkdirSync(safety, { recursive: true });
        const current = await collection.find({}).sort({ _id: 1 }).toArray();
        fs.writeFileSync(path.join(safety, `${name}.ejson`), current.map((d) => EJSON.stringify(d, { relaxed: false })).join('\n') + (current.length ? '\n' : ''));
        await collection.deleteMany({});
      }
      if (docs.length) await collection.insertMany(docs, { ordered: true });
      for (const index of manifest.collections[name].indexes) {
        if (index.name === '_id_') continue;
        const { key, name: indexName, v, ns, ...options } = index;
        await collection.createIndex(key, { ...options, name: indexName }).catch((error) => {
          // An equivalent index created by the application is acceptable.
          if (![85, 86].includes(error.code)) throw error;
        });
      }
      report.restored[name] = await collection.countDocuments();
    }
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await client.close();
  }
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });
