'use strict';
/**
 * Version-controlled release packages live in backend/database/releases/<folder>/:
 *   release.json   the release (relaxed Extended JSON values, sha256 checksum)
 *   media/         product images shipped with the release (optional)
 *   SUMMARY.md     human-readable change summary
 * They are part of the backend image, so the production dashboard needs no
 * GitHub credentials to find them.
 */
const fs = require('fs');
const path = require('path');
const { validateRelease } = require('./validationService');

function releasesDir() {
  return path.resolve(process.env.DB_RELEASES_DIR || path.join(__dirname, 'releases'));
}

function readReleaseFolder(folder) {
  const file = path.join(folder, 'release.json');
  const release = JSON.parse(fs.readFileSync(file, 'utf8'));
  const mediaDir = path.join(folder, 'media');
  const validation = validateRelease(release, { mediaDir: fs.existsSync(mediaDir) ? mediaDir : null });
  return { folder, mediaDir, release, validation };
}

function listReleases() {
  const root = releasesDir();
  if (!fs.existsSync(root)) return [];
  const out = [];
  for (const name of fs.readdirSync(root)) {
    const folder = path.join(root, name);
    if (!fs.statSync(folder).isDirectory() || !fs.existsSync(path.join(folder, 'release.json'))) continue;
    try {
      out.push(readReleaseFolder(folder));
    } catch (error) {
      out.push({ folder, release: { releaseId: name, version: '0.0.0', sequence: 0 }, validation: { valid: false, errors: [`Unreadable release: ${error.message}`], warnings: [] } });
    }
  }
  return out.sort((a, b) => (a.release.sequence || 0) - (b.release.sequence || 0));
}

function getRelease(releaseId) {
  return listReleases().find((item) => item.release.releaseId === releaseId) || null;
}

/** Short description for API responses (no operations payload). */
function describeRelease(item) {
  const { release, validation } = item;
  return {
    releaseId: release.releaseId,
    version: release.version,
    sequence: release.sequence,
    type: release.type,
    description: release.description,
    createdAt: release.createdAt,
    dependencies: release.dependencies || [],
    checksum: release.checksum?.payload || null,
    baseline: release.baseline || null,
    summary: release.summary || {},
    mediaCount: (release.media || []).length,
    valid: validation.valid,
    errors: validation.errors,
    warnings: validation.warnings.slice(0, 50),
    warningCount: validation.warnings.length,
  };
}

module.exports = { describeRelease, getRelease, listReleases, readReleaseFolder, releasesDir };
