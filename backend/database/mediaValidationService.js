'use strict';
/**
 * Product media for releases. Packaged images are copied from the release
 * folder (inside the backend image) to the persistent media volume
 * (MEDIA_STORAGE_ROOT/products), so they survive container rebuilds.
 * Existing files are never overwritten or deleted.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { MEDIA_FILENAME } = require('./constants');
const { fileSha256, productMediaDir } = require('./stateLoader');
const { mediaRefs } = require('./validationService');

async function copyPackagedMedia({ file, sha256 }, releaseMediaDir) {
  if (!MEDIA_FILENAME.test(file)) throw new Error(`Refusing media filename ${file}.`);
  const source = path.join(releaseMediaDir, file);
  const targetDir = productMediaDir();
  const target = path.join(targetDir, file);
  if (path.dirname(target) !== targetDir) throw new Error(`Refusing media path ${file}.`);
  if (!fs.existsSync(source)) throw new Error(`Packaged media ${file} is missing from the release.`);
  if ((await fileSha256(source)) !== sha256) throw new Error(`Packaged media ${file} failed its checksum.`);

  fs.mkdirSync(targetDir, { recursive: true });
  if (fs.existsSync(target)) {
    if ((await fileSha256(target)) === sha256) return { file, status: 'already_present' };
    throw new Error(`A different ${file} already exists on the media volume; it was not overwritten.`);
  }
  const temp = path.join(targetDir, `.${file}.${crypto.randomBytes(4).toString('hex')}.tmp`);
  fs.copyFileSync(source, temp, fs.constants.COPYFILE_EXCL);
  if ((await fileSha256(temp)) !== sha256) { fs.rmSync(temp, { force: true }); throw new Error(`Copy of ${file} failed verification.`); }
  try {
    try {
      fs.linkSync(temp, target); // fails if the target appeared meanwhile: never overwrite
    } catch (error) {
      if (error.code === 'EEXIST') throw new Error(`${file} appeared on the media volume during the update; it was not overwritten.`);
      fs.copyFileSync(temp, target, fs.constants.COPYFILE_EXCL); // volumes without hard links
    }
  } finally {
    fs.rmSync(temp, { force: true });
  }
  return { file, status: 'copied' };
}

/** Filenames referenced by the documents that do not exist on the media volume. */
function missingImages(docs) {
  const dir = productMediaDir();
  const missing = new Set();
  for (const doc of docs) for (const name of mediaRefs(doc)) if (!fs.existsSync(path.join(dir, name))) missing.add(name);
  return [...missing];
}

module.exports = { copyPackagedMedia, missingImages };
