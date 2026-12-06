// Helpers for the nested category tree returned by GET /api/products/categories.
// Each node: { id, name, slug, path, level, productCount, children: [...] }.

export function buildCategoryIndex(tree) {
  const byPath = new Map();
  const byName = new Map();
  const walk = (nodes = []) => nodes.forEach(node => {
    byPath.set(node.path, node);
    // Shallowest node wins for legacy name lookups (e.g. ?category=Jewellery).
    const key = String(node.name || '').toLowerCase();
    if (!byName.has(key)) byName.set(key, node);
    walk(node.children);
  });
  walk(tree);
  const chain = path => {
    const parts = String(path || '').split('/').filter(Boolean);
    return parts.map((_, index) => byPath.get(parts.slice(0, index + 1).join('/'))).filter(Boolean);
  };
  return { byPath, byName, chain };
}

export function flattenCategoryTree(tree) {
  const rows = [];
  const walk = (nodes = []) => nodes.forEach(node => { rows.push(node); walk(node.children); });
  walk(tree);
  return rows;
}
