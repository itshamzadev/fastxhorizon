'use strict';
/**
 * Local operator tool for seasonal campaigns (same rules as the admin API).
 * Refuses non-local MongoDB hosts (see ../catalog-upgrade/lib.js).
 *
 *   node scripts/seasonal-campaign/campaign-cli.js status
 *   node scripts/seasonal-campaign/campaign-cli.js create-template      # Grand Year-End Sale 2026, draft, OFF
 *   node scripts/seasonal-campaign/campaign-cli.js publish   [--slug=…]
 *   node scripts/seasonal-campaign/campaign-cli.js unpublish [--slug=…]
 *   node scripts/seasonal-campaign/campaign-cli.js enable    [--slug=…]
 *   node scripts/seasonal-campaign/campaign-cli.js disable   [--slug=…]
 *   node scripts/seasonal-campaign/campaign-cli.js schedule --start=2026-12-01T00:00 --end=2026-12-31T23:59   (Asia/Karachi; empty = none)
 *   node scripts/seasonal-campaign/campaign-cli.js preview   [--slug=…]  # prints a private 24 h draft preview path
 *   node scripts/seasonal-campaign/campaign-cli.js reset-to-initial      # unpublish + disable + clear preview (initial state)
 *   node scripts/seasonal-campaign/campaign-cli.js set-hero --desktop=<image> [--mobile=<image>] [--alt="…"]   (draft only)
 *   node scripts/seasonal-campaign/campaign-cli.js set-featured --categories=clothing/women/suits,jewellery --products=FXH-FXH-WC-0001,...   (draft only; validated)
 */
const { arg, connect } = require('../catalog-upgrade/lib');
const C = require('../../services/seasonalCampaign');

const COMMAND = process.argv[2];
const SLUG = String(arg('slug', 'grand-year-end-sale-2026'));

async function main() {
  const { client, db, target } = await connect();
  const col = db.collection('seasonalcampaigns');
  const now = new Date();
  const show = async () => {
    const c = await col.findOne({ slug: SLUG });
    if (!c) return { target: target.display, slug: SLUG, exists: false };
    return { target: target.display, slug: c.slug, enabled: c.enabled, published: Boolean(c.published), state: C.campaignState(c, now), startsAtKarachi: C.utcToLocal(c.startsAt) || null, endsAtKarachi: C.utcToLocal(c.endsAt) || null, publishedAt: c.publishedAt || null };
  };
  try {
    const set = async (update, note) => {
      const res = await col.updateOne({ slug: SLUG }, { $set: { ...update, updatedAt: new Date(), updatedBy: `cli:${note}` } });
      if (!res.matchedCount) throw new Error(`Campaign ${SLUG} not found (run create-template).`);
    };
    switch (COMMAND) {
      case 'status': break;
      case 'create-template': {
        if (await col.findOne({ slug: SLUG })) { console.log('Already exists; nothing changed.'); break; }
        const t = C.yearEnd2026Template();
        await col.insertOne({ ...t, draft: { ...t.draft, featuredProductIds: [] }, draftUpdatedAt: now, publishedAt: null, publishedBy: '', previewTokenHash: null, previewTokenExpiresAt: null, updatedBy: 'cli:create-template', createdAt: now, updatedAt: now, __v: 0 });
        break;
      }
      case 'publish': {
        const c = await col.findOne({ slug: SLUG });
        if (!c) throw new Error('Campaign not found.');
        await set({ published: c.draft, publishedAt: now, publishedBy: 'cli' }, 'publish');
        break;
      }
      case 'unpublish': await set({ published: null, publishedAt: null }, 'unpublish'); break;
      case 'enable':
        await col.updateMany({ slug: { $ne: SLUG }, enabled: true }, { $set: { enabled: false, updatedAt: now, updatedBy: 'cli:enable-other' } });
        await set({ enabled: true }, 'enable'); break;
      case 'disable': await set({ enabled: false }, 'disable'); break;
      case 'schedule': {
        const { startsAt, endsAt, errors } = C.validateSchedule({ startsAt: arg('start', ''), endsAt: arg('end', '') });
        if (errors.length) throw new Error(errors.map(e => `${e.field}: ${e.message}`).join('; '));
        await set({ startsAt, endsAt }, 'schedule'); break;
      }
      case 'preview': {
        const { token, hash, expiresAt } = C.newPreviewToken(now);
        await set({ previewTokenHash: hash, previewTokenExpiresAt: expiresAt }, 'preview');
        console.log(JSON.stringify({ path: `/?campaignPreview=${token}`, expiresAt }, null, 2));
        break;
      }
      case 'set-hero': {
        const fs = require('fs');
        const { storeCampaignImage } = require('../../services/campaignMedia');
        const c = await col.findOne({ slug: SLUG });
        if (!c) throw new Error('Campaign not found.');
        if (!arg('desktop')) throw new Error('--desktop=<image file> is required.');
        const desktop = await storeCampaignImage(fs.readFileSync(String(arg('desktop'))));
        const mobile = arg('mobile') ? await storeCampaignImage(fs.readFileSync(String(arg('mobile')))) : null;
        const alt = String(arg('alt', c.draft?.heroImageAlt || '') || '').slice(0, 160);
        await set({ 'draft.heroDesktopImage': desktop.url, 'draft.heroMobileImage': mobile ? mobile.url : '', 'draft.heroImageAlt': alt, draftUpdatedAt: now }, 'set-hero');
        console.log(JSON.stringify({ desktop: desktop.url, mobile: mobile && mobile.url }, null, 2));
        break;
      }
      case 'set-featured': {
        const c = await col.findOne({ slug: SLUG });
        if (!c) throw new Error('Campaign not found.');
        const list = name => String(arg(name, '') || '').split(',').map(v => v.trim()).filter(Boolean);
        const resolver = {
          categoryPaths: async paths => (await db.collection('categories').find({ path: { $in: paths }, active: true }).project({ path: 1 }).toArray()).map(x => x.path),
          products: async refs => db.collection('products').find({ status: 'active', sku: { $in: refs.map(r => r.toUpperCase()) } }).project({ _id: 1, sku: 1 }).toArray(),
        };
        const { content, errors } = await C.validateContent({ ...c.draft, featuredCategoryPaths: list('categories'), featuredProducts: list('products') }, resolver);
        if (errors.length) throw new Error(errors.map(e => `${e.field}: ${e.message}`).join('; '));
        await set({ draft: content, draftUpdatedAt: now }, 'set-featured');
        break;
      }
      case 'reset-to-initial': await set({ enabled: false, published: null, publishedAt: null, previewTokenHash: null, previewTokenExpiresAt: null }, 'reset'); break;
      default: throw new Error('Unknown command. See the header of this file.');
    }
    console.log(JSON.stringify(await show(), null, 2));
  } finally { await client.close(); }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
