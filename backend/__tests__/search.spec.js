const express = require('express');
const bodyParser = require('body-parser');
const request = require('supertest');

jest.mock('../models/product');
const Product = require('../models/product');
const searchRouter = require('../routes/search');

beforeAll(() => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

describe('Search API', () => {
  let app;

  beforeEach(() => {
    app = express();
    app.use(bodyParser.json());
    app.use('/api/search', searchRouter);
    Product.find.mockReset();
  });

  it('200 → returns products matching the query', async () => {
    const fakeProducts = [
      { _id: '1', name: 'FooBar', description: 'Test product', price: 10 },
      { _id: '2', name: 'BarBaz', description: 'Another test', price: 20 },
    ];
    Product.find.mockReturnValue({ select: () => ({ lean: jest.fn().mockResolvedValue(fakeProducts) }) });

    const res = await request(app).get('/api/search?q=bar');

    expect(res.status).toBe(200);
    expect(Product.find).toHaveBeenCalledWith(expect.objectContaining({ status: 'active', $and: expect.any(Array) }));
    expect(res.body.products).toHaveLength(2);
    expect(res.body.total).toBe(2);
  });

  it('200 → returns all products when no query is provided', async () => {
    const allProducts = [
      { _id: 'a', name: 'Alpha', description: 'Desc A', price: 5 },
      { _id: 'b', name: 'Beta', description: 'Desc B', price: 15 },
    ];
    Product.find.mockReturnValue({ select: () => ({ lean: jest.fn().mockResolvedValue(allProducts) }) });

    const res = await request(app).get('/api/search');

    expect(res.status).toBe(200);
    expect(Product.find).not.toHaveBeenCalled();
    expect(res.body).toEqual({ products: [], total: 0, page: 1, limit: 12, pageSize: 12, totalPages: 0, hasMore: false, query: '' });
  });

  it('500 → internal server error', async () => {
    Product.find.mockReturnValue({ select: () => ({ lean: jest.fn().mockRejectedValue(new Error('DB error')) }) });

    const res = await request(app).get('/api/search?q=test');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'An error occurred during the search.' });
  });

  it('returns the SKU, stock and enabled options that product cards show', async () => {
    const lean = jest.fn().mockResolvedValue([{ _id: '1', name: 'Suit', price: 10, sku: 'FXH-FXH-0001', stock: 4, variantsEnabled: true, variants: [{ _id: 'v1', stock: 3, costPrice: 5 }, { _id: 'v2', stock: 1, enabled: false }] }]);
    const select = jest.fn(() => ({ lean }));
    Product.find.mockReturnValue({ select });

    const res = await request(app).get('/api/search?q=suit');

    expect(select.mock.calls[0][0].split(' ')).toEqual(expect.arrayContaining(['sku', 'stock', 'variants']));
    expect(res.body.products[0]).toMatchObject({ sku: 'FXH-FXH-0001', stock: 4, variants: [{ id: 'v1', stock: 3 }] });
    expect(res.body.products[0].variants).toHaveLength(1);
    expect(res.body.products[0].variants[0]).not.toHaveProperty('costPrice');
  });
});