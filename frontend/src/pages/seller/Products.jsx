import React from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { sellerApi, apiError, PRODUCT_STATUS, formatDateTime, useMarketplaceInfo } from '../../services/marketplace';
import { formatPrice } from '../../utils/currency';
import { optimizedMediaUrl } from '../../utils/media';
import { Field, Notice, StatusPill } from '../../components/marketplace/SellerBits';
import { PageHead, useLoad, useSeller } from './sellerContext';

const FILTER_LABELS = { ...PRODUCT_STATUS, in_review: 'In review', needs_changes: 'Needs changes' };
const FILTERS = ['', 'draft', 'in_review', 'pending_review', 'published', 'needs_changes', 'changes_requested', 'rejected', 'out_of_stock', 'suspended', 'archived'];

export function ProductList() {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') || '';
  const page = Number(params.get('page') || 1);
  const [search, setSearch] = React.useState(params.get('search') || '');
  const [message, setMessage] = React.useState(null);
  const { data, error, loading, reload } = useLoad(() => sellerApi.get('products', { params: { status, page, search: params.get('search') || '' } }), [status, page, params.get('search')]);
  const navigate = useNavigate();

  const quickStock = async product => {
    const value = window.prompt(`New stock for ${product.name}`, String(product.stock ?? 0));
    if (value === null) return;
    if (!/^\d+$/.test(value.trim())) { setMessage({ tone: 'error', text: 'Stock must be a whole number. Nothing was changed.' }); return; }
    try { await sellerApi.patch(`products/${product._id || product.id}/inventory`, { stock: Number(value) }); setMessage({ tone: 'success', text: 'Stock updated.' }); reload(); } catch (err) { setMessage({ tone: 'error', text: apiError(err).message }); }
  };
  const set = (key, value) => { const next = new URLSearchParams(params); if (value) next.set(key, value); else next.delete(key); if (key !== 'page') next.delete('page'); setParams(next); };

  return (
    <>
      <PageHead title="Products"><button type="button" className="fx-btn" onClick={() => navigate('/seller/products/new')}>Add product</button></PageHead>
      <form className="fx-mp-filters" onSubmit={e => { e.preventDefault(); set('search', search.trim()); }}>
        <select aria-label="Status" value={status} onChange={e => set('status', e.target.value)}>{FILTERS.map(f => <option key={f} value={f}>{f ? FILTER_LABELS[f] : 'All products'}</option>)}</select>
        <input type="search" placeholder="Search name or SKU" value={search} onChange={e => setSearch(e.target.value)} aria-label="Search products" />
        <button type="submit" className="fx-btn fx-btn--ghost fx-btn--sm">Search</button>
      </form>
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      {error && <Notice tone="error">{error}</Notice>}
      {loading && !data ? <div className="fx-route-loading" role="progressbar" aria-label="Loading products" /> : data && (data.data.length === 0 ? <p className="fx-small">No products here yet.</p> : (
        <div className="fx-mp-table-wrap"><table className="fx-mp-table">
          <thead><tr><th /><th>Product</th><th>SKU</th><th>Status</th><th className="num">Price</th><th className="num">Stock</th><th /></tr></thead>
          <tbody>{data.data.map(p => {
            const id = p._id || p.id;
            return (
              <tr key={id}>
                <td>{p.image && <img src={optimizedMediaUrl(p.image, 120)} alt="" />}</td>
                <td><Link to={`/seller/products/${id}`}>{p.name}</Link>{p.hasPendingRevision && <div className="fx-small">Changes waiting for review</div>}{p.approvalNote && ['rejected', 'changes_requested', 'suspended'].includes(p.approvalStatus) && <div className="fx-small" style={{ color: 'var(--fx-danger)' }}>{p.approvalNote}</div>}</td>
                <td><code>{p.sku}</code>{p.sellerSku && <div className="fx-small">{p.sellerSku}</div>}</td>
                <td><StatusPill status={p.approvalStatus} labels={PRODUCT_STATUS} /></td>
                <td className="num">{formatPrice(p.price)}</td>
                <td className="num">{p.stock ?? 0}</td>
                <td className="num"><button type="button" className="fx-btn fx-btn--ghost fx-btn--sm" onClick={() => quickStock(p)} disabled={p.approvalStatus === 'archived'}>Stock</button></td>
              </tr>
            );
          })}</tbody>
        </table></div>
      ))}
      {data?.meta?.totalPages > 1 && (
        <div className="fx-mp-actions">
          <button type="button" className="fx-btn fx-btn--ghost fx-btn--sm" disabled={page <= 1} onClick={() => set('page', String(page - 1))}>Previous</button>
          <span className="fx-small" style={{ alignSelf: 'center' }}>Page {page} of {data.meta.totalPages}</span>
          <button type="button" className="fx-btn fx-btn--ghost fx-btn--sm" disabled={page >= data.meta.totalPages} onClick={() => set('page', String(page + 1))}>Next</button>
        </div>
      )}
    </>
  );
}

const emptyProduct = { name: '', description: '', shortDescription: '', brand: '', sellerSku: '', categoryId: '', price: '', compareAtPrice: '', stock: '0', images: [], tags: '', physicalConfiguration: { weight: '', weightUnit: 'g', condition: 'new', warranty: '', shippingInfo: '', returnEligible: true } };

function toForm(p) {
  return {
    name: p.name || '', description: p.description || '', shortDescription: p.shortDescription || '', brand: p.brand || '', sellerSku: p.sellerSku || '',
    categoryId: p.categoryId ? String(p.categoryId) : '', price: p.price ?? '', compareAtPrice: p.compareAtPrice ?? '', stock: String(p.stock ?? 0),
    images: p.images?.length ? p.images : (p.image ? [p.image] : []), tags: (p.tags || []).join(', '),
    physicalConfiguration: { ...emptyProduct.physicalConfiguration, ...(p.physicalConfiguration || {}), weight: p.physicalConfiguration?.weight ?? '' },
  };
}

const typed = value => String(value ?? '').trim() || null;

export function ProductEditor() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { me } = useSeller();
  const info = useMarketplaceInfo();
  const isNew = !id;
  const [product, setProduct] = React.useState(null);
  const [form, setForm] = React.useState(emptyProduct);
  const [categories, setCategories] = React.useState([]);
  const [errors, setErrors] = React.useState({});
  const [message, setMessage] = React.useState(null);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => { sellerApi.get('categories').then(r => setCategories(r.data)).catch(() => {}); }, []);
  const load = React.useCallback(() => {
    if (isNew) return;
    sellerApi.get(`products/${id}`).then(r => { setProduct(r.data); setForm(toForm({ ...r.data, ...(r.data.pendingRevisionFields || {}) })); }).catch(err => setMessage({ tone: 'error', text: apiError(err).message }));
  }, [id, isNew]);
  React.useEffect(() => { load(); }, [load]);

  const update = key => e => setForm(f => ({ ...f, [key]: e.target.value }));
  const updatePc = key => e => { const value = e.target.type === 'checkbox' ? e.target.checked : e.target.value; setForm(f => ({ ...f, physicalConfiguration: { ...f.physicalConfiguration, [key]: value } })); };

  const payload = () => {
    const category = categories.find(c => c.id === form.categoryId);
    return {
      name: form.name, description: form.description, shortDescription: form.shortDescription, brand: form.brand, sellerSku: form.sellerSku,
      categoryId: form.categoryId || undefined, category: category ? category.name : undefined,
      // Sent as typed: the server rejects text that is not a number instead of saving it as empty or 0.
      price: typed(form.price), compareAtPrice: typed(form.compareAtPrice), stock: typed(form.stock),
      images: form.images, tags: form.tags.split(',').map(t => t.trim()).filter(Boolean), productType: 'PHYSICAL',
      physicalConfiguration: { ...form.physicalConfiguration, weight: typed(form.physicalConfiguration.weight) },
    };
  };

  const act = async (fn, ok) => {
    setBusy(true); setErrors({}); setMessage(null);
    try { const result = await fn(); if (ok) setMessage({ tone: 'success', text: typeof ok === 'function' ? ok(result) : ok }); return result; }
    catch (err) { const e = apiError(err); setErrors(e.fields); setMessage({ tone: 'error', text: e.message }); return null; }
    finally { setBusy(false); window.scrollTo({ top: 0, behavior: 'smooth' }); }
  };

  const save = async () => {
    if (isNew) {
      const result = await act(() => sellerApi.post('products', payload()), 'Draft saved.');
      if (result) navigate(`/seller/products/${result.data._id || result.data.id}`, { replace: true });
      return;
    }
    const result = await act(() => sellerApi.patch(`products/${id}`, payload()), r => (r.revisionPending ? 'Saved. Content changes are waiting for review; the live listing stays unchanged until approved.' : 'Saved.'));
    if (result) load();
  };
  const action = async (path, ok) => { const r = await act(() => sellerApi.post(`products/${id}/${path}`, {}), ok); if (r) { if (path === 'duplicate') navigate(`/seller/products/${r.data._id || r.data.id}`); else load(); } };

  const uploadImages = async files => {
    for (const file of files) {
      // eslint-disable-next-line no-await-in-loop
      const r = await act(() => sellerApi.upload('images', file), null);
      if (!r) break;
      setForm(f => ({ ...f, images: [...new Set([...f.images, r.data.url])].slice(0, 12) }));
    }
  };

  const status = product?.approvalStatus || 'draft';
  const publishingOpen = me?.flags?.sellerProductPublishingEnabled;
  const editableStatus = isNew || status !== 'archived';

  if (!isNew && !product && !message) return <div className="fx-route-loading" role="progressbar" aria-label="Loading product" />;
  return (
    <>
      <PageHead title={isNew ? 'New product' : product?.name || 'Product'}>
        <Link className="fx-btn fx-btn--ghost fx-btn--sm" to="/seller/products">Back to products</Link>
      </PageHead>
      {product && <p className="fx-small">Status: <StatusPill status={status} labels={PRODUCT_STATUS} /> · SKU <code>{product.sku}</code>{product.reviewedAt && ` · reviewed ${formatDateTime(product.reviewedAt)}`}</p>}
      {product?.approvalNote && <Notice tone={['rejected', 'suspended'].includes(status) ? 'error' : 'warning'}>Note from FASTXHORIZON: {product.approvalNote}</Notice>}
      {product?.hasPendingRevision && <Notice tone="info">Your changes to {product.pendingRevision?.fields?.join(', ')} are waiting for review. The live listing shows the approved version.</Notice>}
      {!publishingOpen && <Notice tone="info">Product submissions are not open yet. You can prepare drafts.</Notice>}
      {message && <Notice tone={message.tone}>{message.text}</Notice>}

      <section className="fx-mp-panel">
        <h2>Details</h2>
        <div className="fx-mp-form">
          <Field label="Product name *" error={errors.name} wide><input value={form.name} onChange={update('name')} maxLength={120} /></Field>
          <Field label="Category *" error={errors.category}>
            <select value={form.categoryId} onChange={update('categoryId')}><option value="">Choose…</option>{categories.map(c => <option key={c.id} value={c.id}>{'— '.repeat(c.level || 0)}{c.name}</option>)}</select>
          </Field>
          <Field label="Brand"><input value={form.brand} onChange={update('brand')} maxLength={80} /></Field>
          <Field label="Your own SKU" hint="Optional. FASTXHORIZON assigns the official SKU."><input value={form.sellerSku} onChange={update('sellerSku')} maxLength={60} /></Field>
          <Field label="Tags" hint="Comma separated."><input value={form.tags} onChange={update('tags')} /></Field>
          <Field label="Short summary" wide><input value={form.shortDescription} onChange={update('shortDescription')} maxLength={300} /></Field>
          <Field label="Description *" error={errors.description} wide hint="Describe only what is true about the product. Do not copy other brands' text or photos."><textarea value={form.description} onChange={update('description')} maxLength={5000} style={{ minHeight: 160 }} /></Field>
        </div>
      </section>

      <section className="fx-mp-panel">
        <h2>Photos</h2>
        {errors.images && <Notice tone="error">{errors.images}</Notice>}
        <div className="fx-mp-images">
          {form.images.map((image, index) => (
            <figure key={image}><img src={optimizedMediaUrl(image, 200)} alt={index === 0 ? "Main product view" : `Product view ${index + 1}`} /><button type="button" aria-label={`Remove photo ${index + 1}`} onClick={() => setForm(f => ({ ...f, images: f.images.filter(i => i !== image) }))}>×</button></figure>
          ))}
        </div>
        <label className="fx-btn fx-btn--ghost fx-btn--sm" style={{ marginTop: 12, cursor: 'pointer' }}>
          Add photos<input type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={e => { const files = [...(e.target.files || [])]; e.target.value = ''; uploadImages(files); }} />
        </label>
        <p className="fx-small">At least 400 px wide. The first photo is the main image. Up to 12.</p>
      </section>

      <section className="fx-mp-panel">
        <h2>Price & stock</h2>
        <div className="fx-mp-form">
          <Field label="Price (PKR) *" error={errors.price}><input value={form.price} onChange={update('price')} inputMode="decimal" /></Field>
          <Field label="Original price (PKR)" error={errors.compareAtPrice} hint="Only if you genuinely sold at this price before."><input value={form.compareAtPrice} onChange={update('compareAtPrice')} inputMode="decimal" /></Field>
          <Field label="Stock *" error={errors.stock}><input value={form.stock} onChange={update('stock')} inputMode="numeric" /></Field>
          <Field label="Condition"><select value={form.physicalConfiguration.condition} onChange={updatePc('condition')}><option value="new">New</option><option value="used">Used</option><option value="refurbished">Refurbished</option></select></Field>
          <Field label="Weight" error={errors.weight}><input value={form.physicalConfiguration.weight} onChange={updatePc('weight')} inputMode="decimal" /></Field>
          <Field label="Weight unit"><select value={form.physicalConfiguration.weightUnit} onChange={updatePc('weightUnit')}><option value="g">g</option><option value="kg">kg</option></select></Field>
          <Field label="Warranty"><input value={form.physicalConfiguration.warranty} onChange={updatePc('warranty')} maxLength={200} /></Field>
          <Field label="Shipping information"><input value={form.physicalConfiguration.shippingInfo} onChange={updatePc('shippingInfo')} maxLength={500} /></Field>
          <label className="fx-mp-check fx-mp-field--wide"><input type="checkbox" checked={form.physicalConfiguration.returnEligible !== false} onChange={updatePc('returnEligible')} /> This product can be returned under the marketplace return policy.</label>
        </div>
        <p className="fx-small">The {info ? `${info.commissionPercent}% ` : ''}marketplace commission is deducted from the item price when an order is delivered. Variants (size/colour) can be added by our team on request through Support.</p>
      </section>

      <div className="fx-mp-actions">
        {editableStatus && <button type="button" className="fx-btn" disabled={busy} onClick={save}>{isNew ? 'Save draft' : 'Save changes'}</button>}
        {!isNew && ['draft', 'rejected', 'changes_requested'].includes(status) && <button type="button" className="fx-btn fx-btn--ghost" disabled={busy || !publishingOpen} onClick={() => action('submit', 'Submitted for review.')}>Submit for review</button>}
        {!isNew && (status === 'pending_review' || product?.hasPendingRevision) && <button type="button" className="fx-btn fx-btn--ghost" disabled={busy} onClick={() => action('withdraw', 'Withdrawn from review.')}>Withdraw from review</button>}
        {!isNew && <button type="button" className="fx-btn fx-btn--ghost" disabled={busy} onClick={() => action('duplicate', 'Copy created.')}>Duplicate</button>}
        {!isNew && status !== 'archived' && <button type="button" className="fx-btn fx-btn--ghost" disabled={busy} onClick={() => window.confirm('Archive this product? It will be hidden from the shop.') && action('archive', 'Archived.')}>Archive</button>}
        {!isNew && status === 'archived' && <button type="button" className="fx-btn fx-btn--ghost" disabled={busy} onClick={() => action('restore', 'Restored as a draft.')}>Restore</button>}
      </div>

      {product?.history?.length > 0 && (
        <section className="fx-mp-panel" style={{ marginTop: 20 }}>
          <h2>Review history</h2>
          <ul style={{ fontSize: 14, margin: 0 }}>{product.history.map((h, i) => <li key={i}>{formatDateTime(h.createdAt)} — {h.action.replace(/_/g, ' ')}{h.toStatus && h.toStatus !== h.fromStatus ? ` → ${PRODUCT_STATUS[h.toStatus] || h.toStatus}` : ''}{h.note ? `: ${h.note}` : ''}</li>)}</ul>
        </section>
      )}
    </>
  );
}
