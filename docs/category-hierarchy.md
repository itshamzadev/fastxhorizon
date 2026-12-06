# Category Hierarchy (Catalog Upgrade v35)

The taxonomy was built from the 348 products actually in the catalog. Every category holds products; there are no speculative empty categories. Counts are live products (category + all descendants).

```
Clothing (138)                         filters: Brand, Fabric, Colour
└─ Women (138)
   └─ Suits (138)                      filters: Pieces, Stitching
      └─ Unstitched Suits (84)
Jewellery (207)                        filter: Finish
├─ Rings (52)
├─ Earrings (39)
│  ├─ Stud Earrings (14)
│  ├─ Hoop Earrings (10)
│  └─ Drop & Dangle Earrings (15)
├─ Necklaces (18)
├─ Bracelets (45)
├─ Bangles (8)
└─ Jewellery Sets (45)
   ├─ Bridal Sets (6)                  (moved under Jewellery Sets)
   └─ Necklace & Bracelet Sets (1)     (moved under Jewellery Sets)
Watches (3)                            filter: Finish
└─ Women's Watches (3)
```

**Why 54 suits sit in "Suits" rather than "Unstitched Suits":** their supplier text does not say they are unstitched, or (for 20 Rupas items) the photo shows a stitched dress. They are flagged for review. Once confirmed, an admin can move them with the product form's "Detailed category" field.

**Fabric, colour, pieces and finish are filters, not categories.** This keeps the tree shallow and lets customers combine them.

## Data model

**Category** (existing fields kept; new fields optional):

| Field | Meaning |
|---|---|
| `slug` | URL segment, unique among siblings |
| `parentSlug` | `null` for top level; otherwise the parent's **full path** (equals the parent slug for level 1, as before) |
| `path` *(new, unique)* | full slug path, e.g. `clothing/women/suits` |
| `parentId`, `ancestors`, `level` *(new)* | stable parent reference and denormalised chain for breadcrumbs |
| `sortOrder`, `filters` *(new)* | display order; category-specific filters (`{key, label, source}`), inherited by subcategories |

**Product** (existing fields kept):

| Field | Meaning |
|---|---|
| `category`, `subcategory` | level-0 and level-1 names, unchanged semantics; the Stock Manager and importers keep working |
| `categoryPath` | names root → leaf (now any depth) |
| `categoryId` *(new)* | leaf category `_id` |
| `categoryKeys` *(new, indexed)* | path of every ancestor including the leaf. A subtree query is a single indexed match: `{ categoryKeys: "clothing/women" }` |

## Integrity rules (enforced by `backend/services/categoryTree.js`)
- **Unique paths:** unique index on `path`, plus the existing unique `(slug, parentSlug)`.
- **No cycles:** a category cannot be moved under itself or a descendant.
- **Depth limit:** at most 6 levels.
- **Rename / slug change / move** cascades to every descendant category and every product in the subtree, with a single audit entry.
- **Deletes** are blocked while subcategories or products reference the category.
- **Legacy references:** a rename or move is blocked while any legacy product references the category by name only.
- **Product saves:** a save that changes only `category`/`subcategory` (e.g. a Stock Manager sync) keeps the deeper assignment when it is still consistent, restores a subcategory an external system blanked, and otherwise re-resolves the category.
- **Admin edits:** an edit that resubmits an unchanged category/subcategory pair never flattens a deeper assignment.

## API

| Endpoint | Purpose |
|---|---|
| `GET /api/products/categories` | Public nested tree with live counts and filters. `subcategories` is kept for older clients. |
| `GET /api/products/facets?categoryPath=…` | Filter values and counts for a category subtree |
| `GET /api/products?categoryPath=…&f_fabric=Dhanak&brand=…` | Subtree, specification and brand filters (paged) |
| `GET /api/search?categoryPath=…` | Search within a subtree |
| `?category=<Name>` | Legacy name links still work (e.g. `/shop?category=Bridal Sets`) |
| `GET/POST/PATCH/DELETE /api/admin/categories` | Super Admin management. `parentPath` or `parentId` for any depth; the response includes `path`, `level`, `breadcrumb`, subtree and direct counts, and integrity problems |
| Product create/update | Optional `categoryId` (leaf at any depth) alongside `category`/`subcategory` |

## Storefront and admin
- **Shop:**
  - a breadcrumb of the current category;
  - child-category chips with counts;
  - a nested "Filter by Category" selector;
  - category-specific filter chips;
  - URLs are shareable, e.g. `/shop?categoryPath=clothing/women/suits&f_fabric=Dhanak`.
- **Product page:** linked breadcrumb Home › Clothing › Women › Suits › Unstitched Suits › product.
- **Admin → Categories:**
  - nested table with level, path, subtree and direct counts;
  - "add subcategory" on any row;
  - a parent selector that excludes the category itself and its descendants;
  - sort order and filter definitions;
  - warnings for any integrity problems.
- **Admin → Product form:** an optional "Detailed category" picker for deeper levels.

## Adding categories later
1. Admin → Categories → `+` on the parent row (or "New top-level category").
2. Add filters as `key:Label` pairs (for example `size:Size`), matching product specification keys.
3. Assign products with the product form's Category / Subcategory / Detailed category fields, or send a leaf `categoryId` from importers.
