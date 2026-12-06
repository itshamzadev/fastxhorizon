const express = require('express');
const request = require('supertest');
const { ObjectId } = require('mongoose').mongo;

jest.mock('../models/adminSession', () => ({ findOne: jest.fn() }));
jest.mock('../models/admin', () => ({ findById: jest.fn() }));
jest.mock('../models/category', () => ({
  find: jest.fn(), findOne: jest.fn(), findById: jest.fn(), findByIdAndUpdate: jest.fn(), updateOne: jest.fn(),
  countDocuments: jest.fn(), exists: jest.fn(), create: jest.fn(), deleteOne: jest.fn(),
}));
jest.mock('../models/product', () => ({ countDocuments: jest.fn(), exists: jest.fn(), find: jest.fn(), aggregate: jest.fn(), updateOne: jest.fn() }));
jest.mock('../models/adminAuditLog', () => ({ create: jest.fn().mockResolvedValue({}) }));
jest.mock('../services/catalogImport', () => ({ SUPPLIER: 'YOURMART', safeFilename: jest.fn(), buildEntries: jest.fn(), makeProductDocument: jest.fn() }));

const AdminSession = require('../models/adminSession');
const Admin = require('../models/admin');
const Category = require('../models/category');
const Product = require('../models/product');
const adminRoutes = require('../routes/admin');

const node = (path, name) => {
  const parts = path.split('/');
  return { _id: new ObjectId(), name, slug: parts[parts.length - 1], parentSlug: parts.length > 1 ? parts.slice(0, -1).join('/') : null, path, active: true };
};
let stored = [];
const lean = (value) => ({ lean: jest.fn().mockResolvedValue(value), sort: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue(value) }) });

function appFor(role = 'super_admin') {
  const app = express();
  app.use(express.json());
  AdminSession.findOne.mockResolvedValue({ state: 'authenticated', adminId: 'admin-1', expiresAt: new Date(Date.now() + 60_000) });
  Admin.findById.mockReturnValue({ select: jest.fn().mockResolvedValue({ _id: 'admin-1', email: 'admin@example.test', name: 'Admin', role, status: 'active', permissions: [] }) });
  app.use('/api/admin', adminRoutes);
  return app;
}
const cookie = ['Cookie', 'fxh_admin_session=test'];

describe('Super Admin nested category management', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    stored = [node('clothing', 'Clothing'), node('clothing/women', 'Women'), node('clothing/women/suits', 'Suits')];
    Category.find.mockImplementation(() => lean(stored));
    Category.findOne.mockImplementation((query) => {
      const ors = query.$or || [query];
      return lean(stored.find((c) => ors.some((q) => (q.path && c.path === q.path) || (q.slug && c.slug === q.slug && (q.parentSlug === undefined || (c.parentSlug || null) === q.parentSlug)))) || null);
    });
    Category.findById.mockImplementation((id) => lean(stored.find((c) => String(c._id) === String(id)) || null));
    Category.create.mockImplementation(async (doc) => ({ ...doc, _id: new ObjectId(), toObject() { return this; } }));
    Category.exists.mockResolvedValue(false);
    Product.aggregate.mockResolvedValue([]);
    Product.exists.mockResolvedValue(false);
    Product.countDocuments.mockResolvedValue(0);
  });

  test('only Super Admin can read category management; response is depth-first with paths and levels', async () => {
    expect((await request(appFor('admin')).get('/api/admin/categories').set(...cookie)).status).toBe(403);
    const response = await request(appFor('super_admin')).get('/api/admin/categories').set(...cookie);
    expect(response.status).toBe(200);
    expect(response.body.data.map((c) => [c.path, c.level])).toEqual([['clothing', 0], ['clothing/women', 1], ['clothing/women/suits', 2]]);
    expect(response.body.meta.integrityProblems).toEqual([]);
  });

  test('rejects a category whose parent does not exist', async () => {
    const response = await request(appFor()).post('/api/admin/categories').set(...cookie).send({ name: 'Nested', slug: 'nested', parentPath: 'missing-parent' });
    expect(response.status).toBe(400);
    expect(response.body.message).toMatch(/parent category does not exist/i);
  });

  test('creates categories at any depth with a computed path and ancestors', async () => {
    const top = await request(appFor()).post('/api/admin/categories').set(...cookie).send({ name: 'Electronics' });
    expect(top.status).toBe(201);
    expect(top.body.data.path).toBe('electronics');
    const deep = await request(appFor()).post('/api/admin/categories').set(...cookie).send({ name: 'Unstitched Suits', parentPath: 'clothing/women/suits' });
    expect(deep.status).toBe(201);
    expect(deep.body.data).toMatchObject({ path: 'clothing/women/suits/unstitched-suits', parentSlug: 'clothing/women/suits', level: 3 });
    const created = Category.create.mock.calls.at(-1)[0];
    expect(created.ancestors.map((a) => a.path)).toEqual(['clothing', 'clothing/women', 'clothing/women/suits']);
  });

  test('rejects duplicate paths at the same level', async () => {
    const response = await request(appFor()).post('/api/admin/categories').set(...cookie).send({ name: 'Women', parentPath: 'clothing' });
    expect(response.status).toBe(409);
  });

  test('prevents moving a category under its own descendant (cycle)', async () => {
    const women = stored[1];
    const response = await request(appFor()).patch(`/api/admin/categories/${women._id}`).set(...cookie).send({ parentPath: 'clothing/women/suits' });
    expect(response.status).toBe(400);
    expect(response.body.message).toMatch(/itself or one of its descendants/);
  });

  test('blocks deleting a category that still has subcategories or products', async () => {
    const women = stored[1];
    Category.exists.mockResolvedValueOnce(true);
    expect((await request(appFor()).delete(`/api/admin/categories/${women._id}`).set(...cookie)).status).toBe(409);
    const suits = stored[2];
    Category.exists.mockResolvedValueOnce(false);
    Product.exists.mockResolvedValueOnce(true);
    expect((await request(appFor()).delete(`/api/admin/categories/${suits._id}`).set(...cookie)).status).toBe(409);
    expect(Category.deleteOne).not.toHaveBeenCalled();
  });
});
