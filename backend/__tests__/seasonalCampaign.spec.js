const express = require('express');
const request = require('supertest');

jest.mock('../models/seasonalCampaign', () => ({ find: jest.fn(), findOne: jest.fn(), findById: jest.fn(), exists: jest.fn(), create: jest.fn(), updateMany: jest.fn() }));
jest.mock('../models/category', () => ({ find: jest.fn() }));
jest.mock('../models/product', () => ({ find: jest.fn(), findOne: jest.fn(), countDocuments: jest.fn() }));
jest.mock('../models/order', () => ({ aggregate: jest.fn() }));
jest.mock('../models/adminAuditLog', () => ({ create: jest.fn().mockResolvedValue({}) }));
jest.mock('../routes/products', () => ({ normalizeProduct: p => ({ id: p._id, name: p.name, price: p.price }), PUBLIC_PRODUCT_MATCH: () => ({ $and: [{ status: 'active' }] }) }));
let mockCurrentAdmin = null;
jest.mock('../middleware/adminAuth', () => ({
  requireAdminSession: (req, res, next) => { if (!mockCurrentAdmin) return res.status(401).json({ code: 'unauthorized' }); req.admin = mockCurrentAdmin; return next(); },
  requireAdminPermission: permission => (req, res, next) => (req.admin.role === 'super_admin' || (req.admin.permissions || []).includes(permission) ? next() : res.status(403).json({ code: 'admin_forbidden' })),
}));

const SeasonalCampaign = require('../models/seasonalCampaign');
const C = require('../services/seasonalCampaign');
const { router: storefrontRouter } = require('../routes/storefront');
const adminRouter = require('../routes/campaignsAdmin');

const lean = value => ({ lean: () => Promise.resolve(value) });
const publishedContent = { title: 'GRAND YEAR-END SALE 2026', tagline: 'The Final Deals of 2026', primaryCta: { label: 'Shop', href: '/collections/new-winter-collection' }, sections: {}, theme: C.DEFAULT_THEME };
const draftContent = { ...publishedContent, title: 'DRAFT TITLE' };
const campaign = (over = {}) => ({ _id: 'c1', slug: 'grand-year-end-sale-2026', timezone: 'Asia/Karachi', enabled: true, startsAt: null, endsAt: null, draft: draftContent, published: publishedContent, ...over });

describe('seasonal campaign time handling (Asia/Karachi)', () => {
  it('converts Karachi wall-clock time to UTC and back', () => {
    expect(C.localToUtc('2026-12-31T23:59').toISOString()).toBe('2026-12-31T18:59:00.000Z');
    expect(C.utcToLocal(new Date('2026-12-31T18:59:00.000Z'))).toBe('2026-12-31T23:59');
    expect(C.localToUtc('')).toBeNull();
    expect(C.localToUtc('31/12/2026')).toBeUndefined();
  });

  it('derives the state from the switch, publication and the window (server time)', () => {
    const now = new Date('2026-12-10T10:00:00Z');
    expect(C.campaignState(campaign({ enabled: false }), now)).toBe('off');
    expect(C.campaignState(campaign({ published: null }), now)).toBe('unpublished');
    expect(C.campaignState(campaign({ startsAt: new Date('2026-12-15T00:00:00Z') }), now)).toBe('scheduled');
    expect(C.campaignState(campaign({ endsAt: new Date('2026-12-10T09:59:59Z') }), now)).toBe('expired');
    expect(C.campaignState(campaign({ startsAt: new Date('2026-12-01T00:00:00Z'), endsAt: new Date('2026-12-31T18:59:00Z') }), now)).toBe('live');
  });

  it('rejects an end before the start', () => {
    expect(C.validateSchedule({ startsAt: '2026-12-31T00:00', endsAt: '2026-12-01T00:00' }).errors[0].field).toBe('endsAt');
  });
});

describe('seasonal campaign content validation', () => {
  const resolve = { categoryPaths: async paths => paths.filter(p => p === 'clothing/women/suits'), products: async refs => (refs.includes('FXH-FXH-WC-0001') ? [{ _id: '6b025fd499d7b5481d2054ce', sku: 'FXH-FXH-WC-0001' }] : []) };
  const base = C.yearEnd2026Template().draft;

  it('accepts the Year-End 2026 template', async () => {
    const { errors, content } = await C.validateContent({ ...base, featuredCategoryPaths: ['clothing/women/suits'], featuredProducts: ['FXH-FXH-WC-0001'] }, resolve);
    expect(errors).toEqual([]);
    expect(content.featuredProductIds.map(String)).toEqual(['6b025fd499d7b5481d2054ce']);
    expect(content.theme.accent).toBe('#D6A54D');
  });

  it('blocks invented percentage claims, markup, unsafe links and bad colours', async () => {
    const { errors } = await C.validateContent({ ...base, tagline: 'Up to 70% OFF everything', heroText: '<script>x</script>', primaryCta: { label: 'Go', href: 'javascript:alert(1)' }, theme: { ...base.theme, accent: 'gold' } }, resolve);
    const fields = errors.map(e => e.field);
    expect(fields).toEqual(expect.arrayContaining(['tagline', 'heroText', 'primaryCta.href', 'theme.accent']));
  });

  it('rejects unknown categories and products', async () => {
    const { errors } = await C.validateContent({ ...base, featuredCategoryPaths: ['nope'], featuredProducts: ['NOPE-1'] }, resolve);
    expect(errors.map(e => e.field)).toEqual(expect.arrayContaining(['featuredCategoryPaths', 'featuredProducts']));
  });
});

describe('GET /api/storefront/campaign', () => {
  let app;
  beforeEach(() => {
    jest.clearAllMocks();
    app = express();
    app.use('/api/storefront', storefrontRouter);
  });

  it('is inactive (normal theme) when no campaign is switched on, and never cached', async () => {
    SeasonalCampaign.find.mockReturnValue(lean([]));
    const res = await request(app).get('/api/storefront/campaign');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ active: false, campaign: null });
    expect(res.headers['cache-control']).toMatch(/no-store/);
  });

  it('serves the PUBLISHED content (never the draft) while live', async () => {
    SeasonalCampaign.find.mockReturnValue(lean([campaign()]));
    const res = await request(app).get('/api/storefront/campaign');
    expect(res.body.active).toBe(true);
    expect(res.body.campaign.title).toBe('GRAND YEAR-END SALE 2026');
    expect(JSON.stringify(res.body)).not.toContain('DRAFT TITLE');
  });

  it('is inactive before the start and after the end', async () => {
    const future = new Date(Date.now() + 86400000);
    const past = new Date(Date.now() - 1000);
    SeasonalCampaign.find.mockReturnValue(lean([campaign({ startsAt: future })]));
    expect((await request(app).get('/api/storefront/campaign')).body.active).toBe(false);
    SeasonalCampaign.find.mockReturnValue(lean([campaign({ endsAt: past })]));
    expect((await request(app).get('/api/storefront/campaign')).body.active).toBe(false);
  });

  it('shows the draft only with a valid preview token, privately', async () => {
    const { token, hash } = C.newPreviewToken();
    SeasonalCampaign.findOne.mockImplementation(query => lean(query.previewTokenHash === hash ? campaign({ enabled: false, published: null }) : null));
    const ok = await request(app).get(`/api/storefront/campaign?preview=${token}`);
    expect(ok.body).toMatchObject({ active: true, preview: true });
    expect(ok.body.campaign.title).toBe('DRAFT TITLE');
    expect(ok.headers['x-robots-tag']).toMatch(/noindex/);
    const bad = await request(app).get(`/api/storefront/campaign?preview=${'0'.repeat(48)}`);
    expect(bad.status).toBe(404);
    expect(bad.body.active).toBe(false);
  });
});

describe('admin seasonal campaign routes', () => {
  let app;
  beforeEach(() => {
    jest.clearAllMocks();
    app = express();
    app.use(express.json());
    app.use('/api/admin/storefront/campaigns', adminRouter);
  });

  it('requires an admin session', async () => {
    mockCurrentAdmin = null;
    expect((await request(app).get('/api/admin/storefront/campaigns')).status).toBe(401);
  });

  it('requires the settings.manage permission', async () => {
    mockCurrentAdmin = { _id: 'a1', email: 'staff@example.com', role: 'admin', permissions: ['products.read'] };
    expect((await request(app).get('/api/admin/storefront/campaigns')).status).toBe(403);
    expect((await request(app).patch('/api/admin/storefront/campaigns/c1/enabled').send({ enabled: true })).status).toBe(403);
  });

  it('lets a permitted admin list campaigns and rejects a non-boolean switch', async () => {
    mockCurrentAdmin = { _id: 'a1', email: 'owner@example.com', role: 'admin', permissions: ['settings.manage'] };
    SeasonalCampaign.find.mockReturnValue({ sort: () => lean([]) });
    expect((await request(app).get('/api/admin/storefront/campaigns')).status).toBe(200);
    expect((await request(app).patch('/api/admin/storefront/campaigns/6b025fd499d7b5481d2054ce/enabled').send({ enabled: 'yes' })).status).toBe(400);
  });
});
