import * as React from 'react';
import { apiClient } from './apiClient';

/**
 * Marketplace helpers for the storefront and the seller portal.
 * Every marketplace feature is off until FASTXHORIZON switches it on in the
 * admin panel, so the public UI asks /marketplace/info before showing
 * anything seller-related.
 */
let infoPromise = null;
let infoValue = null;

export function loadMarketplaceInfo({ force = false } = {}) {
  if (!force && infoPromise) return infoPromise;
  infoPromise = apiClient.get('marketplace/info')
    .then(response => { infoValue = response.data?.data || null; return infoValue; })
    .catch(() => { infoPromise = null; return null; });
  return infoPromise;
}

export function useMarketplaceInfo() {
  const [info, setInfo] = React.useState(infoValue);
  React.useEffect(() => {
    let alive = true;
    loadMarketplaceInfo().then(value => { if (alive) setInfo(value); });
    return () => { alive = false; };
  }, []);
  return info;
}

/** Amounts from the marketplace API are integer paisa. */
export function formatMinor(minor) {
  const value = Number(minor || 0) / 100;
  return `Rs. ${value.toLocaleString('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

export function apiError(error, fallback = 'Something went wrong. Please try again.') {
  const data = error?.response?.data || {};
  return {
    message: data.message || fallback,
    fields: data.fields || {},
    problems: Array.isArray(data.problems) ? data.problems : [],
    code: data.code || '',
    status: error?.response?.status || 0,
  };
}

export const sellerApi = {
  get: (path, config) => apiClient.get(`seller/${path}`, config).then(r => r.data),
  post: (path, body, config) => apiClient.post(`seller/${path}`, body, config).then(r => r.data),
  put: (path, body) => apiClient.put(`seller/${path}`, body).then(r => r.data),
  patch: (path, body) => apiClient.patch(`seller/${path}`, body).then(r => r.data),
  upload: (path, file, fields = {}) => {
    const form = new FormData();
    Object.entries(fields).forEach(([key, value]) => { if (value !== undefined && value !== null) form.append(key, value); });
    if (file) form.append('file', file);
    return apiClient.post(`seller/${path}`, form, { headers: { 'Content-Type': 'multipart/form-data' }, timeout: 60000 }).then(r => r.data);
  },
  /** Opens a private file (document, packing slip) with the sign-in token. */
  openBlob: async (path, { download = false, filename = 'file' } = {}) => {
    const response = await apiClient.get(`seller/${path}`, { responseType: 'blob', timeout: 60000 });
    const url = URL.createObjectURL(response.data);
    if (download) {
      const link = document.createElement('a');
      link.href = url; link.download = filename; document.body.appendChild(link); link.click(); link.remove();
    } else {
      window.open(url, '_blank', 'noopener');
    }
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  },
};

export const BADGE_LABELS = {
  official: 'Official Store',
  verified_business: 'Verified Registered Business',
  verified_seller: 'Verified Seller',
};

export const SELLER_ORDER_STATUS = {
  pending_payment: 'Awaiting payment', confirmed: 'Confirmed', processing: 'Processing', ready_to_dispatch: 'Ready to dispatch',
  shipped: 'Shipped', in_transit: 'In transit', delivered: 'Delivered', failed_delivery: 'Delivery failed', cancelled: 'Cancelled',
  return_requested: 'Return requested', returned: 'Returned', refunded: 'Refunded',
};

export const PRODUCT_STATUS = {
  draft: 'Draft', pending_review: 'Pending review', approved: 'Approved', published: 'Published', rejected: 'Rejected',
  changes_requested: 'Changes requested', archived: 'Archived', suspended: 'Suspended', out_of_stock: 'Out of stock',
};

export const APPLICATION_STATUS = {
  draft: 'Draft', submitted: 'Submitted', under_review: 'Under review', documents_required: 'Documents required', resubmitted: 'Resubmitted',
  approved: 'Approved', rejected: 'Rejected', suspended: 'Suspended', restricted: 'Restricted', terminated: 'Terminated',
};

export const formatDate = value => (value ? new Date(value).toLocaleDateString('en-PK', { year: 'numeric', month: 'short', day: 'numeric' }) : '—');
export const formatDateTime = value => (value ? new Date(value).toLocaleString('en-PK', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
