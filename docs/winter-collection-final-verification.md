# New Winter Collection — Final Verification

**Date:** 2026-11-22 · **Scope:** local `fastxhorizon_working` and localhost website only · **Mode: read-only.** Nothing was written to the database, nothing was deployed, nothing was pushed.

## Result in one paragraph

All 29 Winter Collection products, 40 colour variants, prices, descriptions, categories and the 59 images match the 15 Details.txt files. The images also display correctly on the rendered localhost website: every colour button was clicked and the image actually shown was compared by SHA-256.

**This is not a 100% sign-off:**
1. The admin product-management screens could not be checked in a browser (no admin credentials were available to me). Only the data side was checked.
2. 10 items need the owner's confirmation (section 5). These are source-data gaps or interpretations, not catalogue errors.
3. Two display problems were found on the collection page (section 6). Both are pre-existing Shop behaviour; fixes are proposed and **not applied**.

## 1. Results

| Verification | Passed | Failed | Unverified | Notes |
|---|---:|---:|---:|---|
| Source folders | 15 | 0 | 0 | Image counts match your inventory exactly (59 total) |
| Details.txt files | 15 | 0 | 0 | All UTF-8. Every description bullet and fabric line is found in its products |
| Images | 59 | 0 | 0 | Each opened individually. Right folder, design and colour. 9 visual observations in section 5 |
| Product records | 29 | 0 | 0 | 377 total = 348 + 29; no duplicates |
| Colour variants | 40 | 0 | 0 | Plus 9 single-colour products; colour → image verified by SHA-256 |
| Prices | 15/15 folders (29 products, all variant records) | 0 | 0 | Selling and label prices match your table and the files |
| Website product pages | 29 | 0 | 0 | All 40 colour selections and 9 single-colour pages checked in Chromium |
| Winter Collection page | 1 | 0 | 0 | 29/29 products and images render. Display defects in section 6 |
| Mobile layout | 3 pages | 0 | 0 | Collection page and two product pages at 390 px; no horizontal overflow |
| "Request This Product" | ✅ | 0 | 0 | Button on all 29 pages (after a colour is chosen on multi-colour pages); dialog pre-fills product and colour |
| Admin product management (UI) | 0 | 0 | **1** | Login page reached; not logged in (no credentials). Data validated against the admin's Product model |
| Orders / users / payments unchanged | ✅ | 0 | 0 | Byte-identical to the pre-correction backup |

## 2. Method (what was actually done)

| Area | How |
|---|---|
| Source | Read all 15 Details.txt files from disk again (raw text, not the earlier parse). Counted images per folder. Found a new `Akbar Aslam.zip` in the collection folder and compared it file by file (SHA-256) with the folders: **identical copy, 74 files**, no new data |
| Prices | Regex on the raw text of each file, compared with your table and with `price`, `sellingPrice`, `compareAtPrice` of every product and every variant |
| Text | For every folder, every "- " bullet of the Product Description section and every Fabric Details line was looked up in the stored long description. "3-Piece" claims (title or Pieces specification) were checked against "Number of Pieces: 3" |
| Database | `import.js --mode=verify` against the pre-correction backup: 348 originals byte-identical, winter identity, 348 + 29 = 377, unique SKUs and slugs, media present, operational collections identical. Also checked: original ids against the pre-import backup (348/348); categoryId / categoryKeys / categoryPath consistency; variant images inside the gallery; stock state; each of the 59 source images represented exactly once with WebP + original on disk. `--mode=diff` reports 29 correct, 0 to update, 0 to insert |
| Images | Each of the 59 images opened individually (reduced copy with filename label) and examined for design, colour and grouping |
| Website | Headless Chromium against `localhost:3000`, with every non-GET API request blocked so the check could not write (0 writes attempted; event counters unchanged). Checked home, shop, the Unstitched Suits category, the Winter Collection page (all pages loaded), and all 29 product pages. On each page: title, price, label price, breadcrumb, specifications, Out of Stock, and each colour button clicked. For each, the displayed image's SHA-256 had to equal that variant's image, be rendered (`naturalWidth > 0`), show the price, keep Add to Cart disabled and show "Request This Product". 383 media responses: all HTTP 200. Screenshots were viewed for the collection page (desktop and mobile), product pages, the request dialog and admin login |

## 3. Database state (verified)

- Products **377**; original products **348**, all ids present and documents unchanged; Winter Collection products **29**; colour variants **40**.
- Duplicate SKUs: **0**. Duplicate slugs: **0**. Category references valid for all 29.
- Media: 59 public WebP files and 59 originals present. Each source image is used exactly once.
- Orders 4, users, payments, refunds, admins, product requests (0) and reviews are unchanged.

## 4. Product grouping (verified against files and photos)

| Folder | Grouping | Evidence |
|---|---|---|
| Akbar Aslam (Marais), Akbar Aslam Bhanak (Lumina), Hussain (Naari), IS Dhanak (Rimal), IS2 (Zehraab), IS3 (Nayab), MariaB (D-107), MariaB 4 (D-114), MariaB2 (D-602), Ranjni 2 (Jacquard) | 1 product each, colours as variants | Files say "same design, only colour different"; photos show the same design (D-114 Mauve: see section 5) |
| MUSHAK (Garden) | 2 separate products | File: different designs; photos clearly different |
| Ranjni (Handwork) | 4 separate products | File: confirm codes before treating as identical; photos are four different designs |
| RJNI (Dhanak Embroidered) | 8 separate products (owner decision) | File: "do not claim … identical"; photos: four share a paisley layout, four differ |
| Zarah ShahJahan (Zimal) | 4 separate products | File: different designs; photos confirm |
| Maria B 3 (D-105) | 1 product, 1 colour | — |

`IS Dhanak` holds I.S **Rimal** (not Maria.B.) and `MariaB` holds Maria.B. **D-107**, as the catalogue shows.

## 5. Requires owner confirmation (nothing was changed)

| # | Product(s) | Issue |
|---|---|---|
| 1 | All 29 | **Stock quantities** not supplied; all show Out of Stock with "Request This Product" |
| 2 | All 29 | The **label price is shown struck through with "% OFF"** (e.g. Rs 35,990 → Rs 6,500, −82%). The files call it the original/label price; four files say to advertise the discount only if it is a genuine reference price. It is **not verified as a past selling price**. Confirm, or approve removing the compare-at price |
| 3 | FXH-FXH-WC-0008 Mushq Garden – Black | The colour is not stated in Details.txt. "Black" comes from the filename; the photo shows black with purple embroidery |
| 4 | FXH-FXH-WC-0012 Ranjhni Dhanak Jacquard | The file says "Ready to Stitch Shirt"; the catalogue presents it as **Unstitched** (title, specification, Unstitched Suits). Confirm this wording |
| 5 | FXH-FXH-WC-0013 Ranjhni Handwork – Teal | **The photo shows a sleeveless shirt**, but the shared text says "Embroidered Sleeves with Patch" |
| 6 | FXH-FXH-WC-0010 Maria.B. D-114 – Mauve | **The photo differs** from the other four colours (different model and setting, beaded-tassel hem, different front). The text says all five are D-114 |
| 7 | D-105, D-107, D-114, D-602 | Number of pieces and trouser are not confirmed; correctly **not claimed** in titles or specifications |
| 8 | Lumina Rose Red; Zehraab Burgundy; Naari Maroon; Mushq Maroon; Zimal Maroon | Colour names vs photos: Rose Red looks magenta; Burgundy and the Maroons look red. Names kept as supplied |
| 9 | Zehraab; RJNI Black | The shawl looks **sheer/net** in the photos, while the text says a Dhanak shawl |
| 10 | IS Dhanak/Details.txt | Two filenames are written without ".png" and one is truncated ("…Fashion Sho..."). They resolve to exactly one file each; fixing the text removes the warning |

Also: design code 366-RST appears only on Ranjhni Handwork Rust, as the file states. RJNI's "Panels Stitched Ready Shirt" is kept word for word, with no stitched or unstitched claim.

## 6. Website findings and proposed fixes (not applied)

| # | Finding | Cause | Proposed fix |
|---|---|---|---|
| A | On the Winter Collection page, the **active category chip ("Clothing") and the active "New Winter Collection" filter chip show as empty white boxes**. They are white text on a white background | Pre-existing Shop CSS: `frontend/src/App.css` line 507 `.marketplace-shop .luxury-page__filters .MuiChip-root { background: #fff; }` overrides MUI's filled "selected" chip colour. The same happens on `/shop` for any selected filter (reproduced with Fabric → "Dhanak (70)") | Add one rule after line 507: `.marketplace-shop .luxury-page__filters .MuiChip-filledPrimary { background: #2359CE; color: #fff; }` (the site's primary blue) |
| B | The collection page's category counts and filter options are for **all clothing** (e.g. "Women (167)", brands such as Rupas that are not in the collection), while the grid correctly shows the 29 collection products | The facets endpoint is category-scoped and does not apply the collection filter (known limitation, noted at import) | Let `/api/products/facets` accept the same `f_*` filters as the listing so counts are collection-scoped (small backend change + test) |
| C | Product cards: multi-colour products show "Out of Stock" and a cart icon; single-colour products show "Request This Product" | Existing card design: for products with colours, the icon opens the product page, where the colour is chosen and the request button appears (checked) | None required; optional wording change |
| D | Home page: 5 non-winter product images were not loaded when checked | All are `loading="lazy"` below the fold; no media request failed | None |

Console messages during the check: one React prop-name warning (development build) and one expected 401 from the signed-out account check. Neither is related to the Winter Collection.

## 7. Products

Every entry below was produced from the live database and the browser results. Image filenames are the source files whose SHA-256 equals the stored image.

### FXH-FXH-WC-0001 · Akbar Aslam Lumina Embroidered Dhanak 3-Piece Suit
| | |
|---|---|
| Product ID | `6b025fd499d7b5481d2054ce` |
| Folder / source | `Akbar Aslam Bhanak/Details.txt` |
| Brand · collection | Akbar Aslam · Lumina |
| Price · original/label price | Rs 6,500 · Rs 23,950 (label price, not a verified past selling price) |
| Category | Clothing › Women › Suits |
| Pieces · stitching | 3-Piece · not claimed |
| Colours → image file | Black (FXH-FXH-WC-0001-01) → `Black Embroidered Elegance Collection.png`<br>Dusty Rose (FXH-FXH-WC-0001-02) → `Dusty Rose Embroidered Suit Collection.png`<br>Olive Green (FXH-FXH-WC-0001-03) → `Olive Green Embroidered Suit Catalog.png`<br>Rose Red (FXH-FXH-WC-0001-04) → `Rose Red Embroidered Elegance Collection.png`<br>Teal (FXH-FXH-WC-0001-05) → `Teal Embroidered Elegance Collection.png` |
| Image inspection | ✅ 5 image(s) opened individually; correct design and colour for the folder (see notes) |
| Details.txt match | ✅ title, brand, prices, every description bullet and fabric line, pieces rule |
| MongoDB match | ✅ prices on product and all 5 variants; image ↔ colour by SHA-256; category links valid; SKU/slug unique |
| Website (localhost:3000) | ✅ renders title, Rs 6,500 / Rs 23,950, breadcrumb, specifications, Out of Stock; each of 5 colour buttons shows that colour's image (rendered), price, Add to Cart disabled, Request This Product |
| Open / unconfirmed | Photo of **Rose Red** reads magenta/raspberry (text kept). Stock quantity not supplied (shown as Out of Stock with "Request This Product"). The label price is shown as a crossed-out price with % OFF; whether it is a genuine previous selling price is not verified. |

### FXH-FXH-WC-0002 · Akbar Aslam Marais Embroidered Dhanak 3-Piece Suit with Kashmir Shawl
| | |
|---|---|
| Product ID | `6b025fd499d7b5481d2054d4` |
| Folder / source | `Akbar Aslam/Details.txt` |
| Brand · collection | Akbar Aslam · Marais |
| Price · original/label price | Rs 6,500 · Rs 23,998 (label price, not a verified past selling price) |
| Category | Clothing › Women › Suits |
| Pieces · stitching | 3-Piece · not claimed |
| Colours → image file | Burgundy (FXH-FXH-WC-0002-01) → `Burgundy Embroidered Suit Showcase.png`<br>Teal (FXH-FXH-WC-0002-02) → `Teal Embroidered Elegance by FastXHorizon.png`<br>Dusty Rose (FXH-FXH-WC-0002-03) → `Dusty Rose Embroidered Elegance.png`<br>Olive (FXH-FXH-WC-0002-04) → `FastXHorizon Olive Embroidered Ensemble.png`<br>Mint (FXH-FXH-WC-0002-05) → `Mint Embroidered Elegance by FastXHorizon.png`<br>Crimson (FXH-FXH-WC-0002-06) → `Embroidered Crimson Fashion Showcase.png` |
| Image inspection | ✅ 6 image(s) opened individually; correct design and colour for the folder |
| Details.txt match | ✅ title, brand, prices, every description bullet and fabric line, pieces rule |
| MongoDB match | ✅ prices on product and all 6 variants; image ↔ colour by SHA-256; category links valid; SKU/slug unique |
| Website (localhost:3000) | ✅ renders title, Rs 6,500 / Rs 23,998, breadcrumb, specifications, Out of Stock; each of 6 colour buttons shows that colour's image (rendered), price, Add to Cart disabled, Request This Product |
| Open / unconfirmed | Stock quantity not supplied (shown as Out of Stock with "Request This Product"). The label price is shown as a crossed-out price with % OFF; whether it is a genuine previous selling price is not verified. |

### FXH-FXH-WC-0003 · Hussain Rehar Naari Embroidered Dhanak 3-Piece Suit
| | |
|---|---|
| Product ID | `6b025fd499d7b5481d2054db` |
| Folder / source | `Hussain/Details.txt` |
| Brand · collection | Hussain Rehar · Naari |
| Price · original/label price | Rs 5,400 · Rs 21,900 (label price, not a verified past selling price) |
| Category | Clothing › Women › Suits |
| Pieces · stitching | 3-Piece · not claimed |
| Colours → image file | Black & Pink (FXH-FXH-WC-0003-01) → `Black and Pink Embroidered Elegance.png`<br>Maroon (FXH-FXH-WC-0003-02) → `Maroon Embroidered Outfit Lookbook.png`<br>Emerald (FXH-FXH-WC-0003-03) → `FastXHorizon Emerald Embroidery Collection.png`<br>Purple (FXH-FXH-WC-0003-04) → `Purple embroidered outfit fashion catalogue.png` |
| Image inspection | ✅ 4 image(s) opened individually; correct design and colour for the folder (see notes) |
| Details.txt match | ✅ title, brand, prices, every description bullet and fabric line, pieces rule |
| MongoDB match | ✅ prices on product and all 4 variants; image ↔ colour by SHA-256; category links valid; SKU/slug unique |
| Website (localhost:3000) | ✅ renders title, Rs 5,400 / Rs 21,900, breadcrumb, specifications, Out of Stock; each of 4 colour buttons shows that colour's image (rendered), price, Add to Cart disabled, Request This Product |
| Open / unconfirmed | **Maroon** photographs as a fairly bright red. Stock quantity not supplied (shown as Out of Stock with "Request This Product"). The label price is shown as a crossed-out price with % OFF; whether it is a genuine previous selling price is not verified. |

### FXH-FXH-WC-0004 · Imrozia Serene Rimal Embroidered Dhanak 3-Piece Suit
| | |
|---|---|
| Product ID | `6b025fd499d7b5481d2054e0` |
| Folder / source | `IS Dhanak/Details.txt` |
| Brand · collection | Imrozia Serene · Rimal |
| Price · original/label price | Rs 6,500 · Rs 19,900 (label price, not a verified past selling price) |
| Category | Clothing › Women › Suits |
| Pieces · stitching | 3-Piece · not claimed |
| Colours → image file | Black (FXH-FXH-WC-0004-01) → `FastXHorizon Black Embroidered Elegance.png`<br>Green & Gold (FXH-FXH-WC-0004-02) → `Green & Gold Emerald Embroidery Fashion Showcase.png`<br>Teal & Gold (FXH-FXH-WC-0004-03) → `Teal and Gold Embroidered Elegance.png` |
| Image inspection | ✅ 3 image(s) opened individually; correct design and colour for the folder |
| Details.txt match | ✅ title, brand, prices, every description bullet and fabric line, pieces rule |
| MongoDB match | ✅ prices on product and all 3 variants; image ↔ colour by SHA-256; category links valid; SKU/slug unique |
| Website (localhost:3000) | ✅ renders title, Rs 6,500 / Rs 19,900, breadcrumb, specifications, Out of Stock; each of 3 colour buttons shows that colour's image (rendered), price, Add to Cart disabled, Request This Product |
| Open / unconfirmed | Stock quantity not supplied (shown as Out of Stock with "Request This Product"). The label price is shown as a crossed-out price with % OFF; whether it is a genuine previous selling price is not verified. |

### FXH-FXH-WC-0005 · Imrozia Serene Zehraab Embroidered Dhanak 3-Piece Suit
| | |
|---|---|
| Product ID | `6b025fd499d7b5481d2054e4` |
| Folder / source | `IS2/Details.txt` |
| Brand · collection | Imrozia Serene · Zehraab |
| Price · original/label price | Rs 6,500 · Rs 26,500 (label price, not a verified past selling price) |
| Category | Clothing › Women › Suits |
| Pieces · stitching | 3-Piece · not claimed |
| Colours → image file | Olive (FXH-FXH-WC-0005-01) → `Olive Embroidery Fashion Showcase.png`<br>Burgundy (FXH-FXH-WC-0005-02) → `Burgundy Embroidery Fashion Showcase.png` |
| Image inspection | ✅ 2 image(s) opened individually; correct design and colour for the folder (see notes) |
| Details.txt match | ✅ title, brand, prices, every description bullet and fabric line, pieces rule |
| MongoDB match | ✅ prices on product and all 2 variants; image ↔ colour by SHA-256; category links valid; SKU/slug unique |
| Website (localhost:3000) | ✅ renders title, Rs 6,500 / Rs 26,500, breadcrumb, specifications, Out of Stock; each of 2 colour buttons shows that colour's image (rendered), price, Add to Cart disabled, Request This Product |
| Open / unconfirmed | **Burgundy** photographs as clear red. Shawl looks sheer/net in the photos, while the text says "Dhanak Shawl". Stock quantity not supplied (shown as Out of Stock with "Request This Product"). The label price is shown as a crossed-out price with % OFF; whether it is a genuine previous selling price is not verified. |

### FXH-FXH-WC-0006 · Imrozia Serene Nayab Embroidered Dhanak 3-Piece Suit
| | |
|---|---|
| Product ID | `6b025fd499d7b5481d2054e7` |
| Folder / source | `IS3/Details.txt` |
| Brand · collection | Imrozia Serene · Nayab |
| Price · original/label price | Rs 6,500 · Rs 23,900 (label price, not a verified past selling price) |
| Category | Clothing › Women › Suits |
| Pieces · stitching | 3-Piece · not claimed |
| Colours → image file | Rust (FXH-FXH-WC-0006-01) → `Rust Embroidered Elegance Fashion Collage.png`<br>Magenta (FXH-FXH-WC-0006-02) → `FastXHorizon Magenta Embroidery Collection.png` |
| Image inspection | ✅ 2 image(s) opened individually; correct design and colour for the folder |
| Details.txt match | ✅ title, brand, prices, every description bullet and fabric line, pieces rule |
| MongoDB match | ✅ prices on product and all 2 variants; image ↔ colour by SHA-256; category links valid; SKU/slug unique |
| Website (localhost:3000) | ✅ renders title, Rs 6,500 / Rs 23,900, breadcrumb, specifications, Out of Stock; each of 2 colour buttons shows that colour's image (rendered), price, Add to Cart disabled, Request This Product |
| Open / unconfirmed | Stock quantity not supplied (shown as Out of Stock with "Request This Product"). The label price is shown as a crossed-out price with % OFF; whether it is a genuine previous selling price is not verified. |

### FXH-FXH-WC-0007 · Mushq Garden Embroidered Dhanak 3-Piece Suit – Maroon
| | |
|---|---|
| Product ID | `6b025fd499d7b5481d2054ea` |
| Folder / source | `MUSHAK/Details.txt` |
| Brand · collection | Mushq · Garden |
| Price · original/label price | Rs 6,500 · Rs 17,470 (label price, not a verified past selling price) |
| Category | Clothing › Women › Suits |
| Pieces · stitching | 3-Piece · not claimed |
| Colours → image file | Maroon (FXH-FXH-WC-0007) → `Elegant Maroon Garden Embroidery Catalog.png` |
| Image inspection | ✅ 1 image(s) opened individually; correct design and colour for the folder (see notes) |
| Details.txt match | ✅ title, brand, prices, every description bullet and fabric line, pieces rule |
| MongoDB match | ✅ prices on product and record; image ↔ colour by SHA-256; category links valid; SKU/slug unique |
| Website (localhost:3000) | ✅ renders title, Rs 6,500 / Rs 17,470, breadcrumb, specifications, Out of Stock; correct image rendered; Add to Cart disabled; Request This Product visible |
| Open / unconfirmed | Maroon photographs red. Stock quantity not supplied (shown as Out of Stock with "Request This Product"). The label price is shown as a crossed-out price with % OFF; whether it is a genuine previous selling price is not verified. |

### FXH-FXH-WC-0008 · Mushq Garden Embroidered Dhanak 3-Piece Suit – Black
| | |
|---|---|
| Product ID | `6b025fd499d7b5481d2054eb` |
| Folder / source | `MUSHAK/Details.txt` |
| Brand · collection | Mushq · Garden |
| Price · original/label price | Rs 6,500 · Rs 17,470 (label price, not a verified past selling price) |
| Category | Clothing › Women › Suits |
| Pieces · stitching | 3-Piece · not claimed |
| Colours → image file | Black (FXH-FXH-WC-0008) → `Embroidered Black Garden Elegance Collection.png` |
| Image inspection | ✅ 1 image(s) opened individually; correct design and colour for the folder (see notes) |
| Details.txt match | ✅ title, brand, prices, every description bullet and fabric line, pieces rule |
| MongoDB match | ✅ prices on product and record; image ↔ colour by SHA-256; category links valid; SKU/slug unique |
| Website (localhost:3000) | ✅ renders title, Rs 6,500 / Rs 17,470, breadcrumb, specifications, Out of Stock; correct image rendered; Add to Cart disabled; Request This Product visible |
| Open / unconfirmed | **Colour "Black" is not stated in Details.txt** ("Second Color: Not specified"). Taken from the filename; the photo shows black with purple embroidery. Owner confirmation required. Stock quantity not supplied (shown as Out of Stock with "Request This Product"). The label price is shown as a crossed-out price with % OFF; whether it is a genuine previous selling price is not verified. |

### FXH-FXH-WC-0009 · Maria.B. Crystals from Pearls D-105 Embroidered Dhanak Suit – Red
| | |
|---|---|
| Product ID | `6b025fd499d7b5481d2054ec` |
| Folder / source | `Maria B 3/Details.txt` |
| Brand · collection · design code | Maria.B. (stored as MARIA.B.) · Crystals from Pearls · D-105 |
| Price · original/label price | Rs 6,500 · Rs 17,990 (label price, not a verified past selling price) |
| Category | Clothing › Women › Suits |
| Pieces · stitching | not claimed · not claimed |
| Colours → image file | Red (FXH-FXH-WC-0009) → `FastXHorizon Embroidered Red Ensemble.png` |
| Image inspection | ✅ 1 image(s) opened individually; correct design and colour for the folder |
| Details.txt match | ✅ title, brand, prices, every description bullet and fabric line, pieces rule |
| MongoDB match | ✅ prices on product and record; image ↔ colour by SHA-256; category links valid; SKU/slug unique |
| Website (localhost:3000) | ✅ renders title, Rs 6,500 / Rs 17,990, breadcrumb, specifications, Out of Stock; correct image rendered; Add to Cart disabled; Request This Product visible |
| Open / unconfirmed | Pieces / trouser not confirmed on the label (not claimed). Stock quantity not supplied (shown as Out of Stock with "Request This Product"). The label price is shown as a crossed-out price with % OFF; whether it is a genuine previous selling price is not verified. |

### FXH-FXH-WC-0010 · Maria.B. D-114 Embroidered Dhanak Suit
| | |
|---|---|
| Product ID | `6b025fd499d7b5481d2054ed` |
| Folder / source | `MariaB 4/Details.txt` |
| Brand · collection · design code | Maria.B. (stored as MARIA.B.) · Embroidered Dhanak Fabrics · D-114 |
| Price · original/label price | Rs 6,500 · Rs 21,380 (label price, not a verified past selling price) |
| Category | Clothing › Women › Suits |
| Pieces · stitching | not claimed · not claimed |
| Colours → image file | Burgundy (FXH-FXH-WC-0010-01) → `Burgundy Embroidered Suit Catalogue.png`<br>Mauve (FXH-FXH-WC-0010-02) → `FastXHorizon Mauve Embroidered Elegance.png`<br>Olive (FXH-FXH-WC-0010-03) → `FastXHorizon Olive Embroidery Showcase.png`<br>Icy Blue (FXH-FXH-WC-0010-04) → `Icy Blue Embroidered Fashion Elegance.png`<br>Lavender (FXH-FXH-WC-0010-05) → `Lavender Embroidered Elegance; FastXHorizon.png` |
| Image inspection | ✅ 5 image(s) opened individually; correct design and colour for the folder (see notes) |
| Details.txt match | ✅ title, brand, prices, every description bullet and fabric line, pieces rule |
| MongoDB match | ✅ prices on product and all 5 variants; image ↔ colour by SHA-256; category links valid; SKU/slug unique |
| Website (localhost:3000) | ✅ renders title, Rs 6,500 / Rs 21,380, breadcrumb, specifications, Out of Stock; each of 5 colour buttons shows that colour's image (rendered), price, Add to Cart disabled, Request This Product |
| Open / unconfirmed | Pieces / trouser not confirmed (not claimed). **Mauve photo differs visibly** from the other four colours (different model and setting, beaded-tassel hem, different front panel). Text says all five are D-114; owner confirmation required. Stock quantity not supplied (shown as Out of Stock with "Request This Product"). The label price is shown as a crossed-out price with % OFF; whether it is a genuine previous selling price is not verified. |

### FXH-FXH-WC-0011 · Maria.B. Crystals from Pearls D-602 Embroidered Dhanak Suit
| | |
|---|---|
| Product ID | `6b025fd499d7b5481d2054f3` |
| Folder / source | `MariaB2/Details.txt` |
| Brand · collection · design code | Maria.B. (stored as MARIA.B.) · Crystals from Pearls · D-602 |
| Price · original/label price | Rs 6,500 · Rs 36,990 (label price, not a verified past selling price) |
| Category | Clothing › Women › Suits |
| Pieces · stitching | not claimed · not claimed |
| Colours → image file | Red (FXH-FXH-WC-0011-01) → `FastXHorizon Red Embroidered Elegance.png`<br>Mauve (FXH-FXH-WC-0011-02) → `Mauve Embroidered Ensemble Showcase.png` |
| Image inspection | ✅ 2 image(s) opened individually; correct design and colour for the folder |
| Details.txt match | ✅ title, brand, prices, every description bullet and fabric line, pieces rule |
| MongoDB match | ✅ prices on product and all 2 variants; image ↔ colour by SHA-256; category links valid; SKU/slug unique |
| Website (localhost:3000) | ✅ renders title, Rs 6,500 / Rs 36,990, breadcrumb, specifications, Out of Stock; each of 2 colour buttons shows that colour's image (rendered), price, Add to Cart disabled, Request This Product |
| Open / unconfirmed | Pieces / trouser not confirmed (not claimed). Stock quantity not supplied (shown as Out of Stock with "Request This Product"). The label price is shown as a crossed-out price with % OFF; whether it is a genuine previous selling price is not verified. |

### FXH-FXH-WC-0012 · Ranjhni Dhanak Jacquard Embroidered 3-Piece Unstitched Suit
| | |
|---|---|
| Product ID | `6b025fd499d7b5481d2054f6` |
| Folder / source | `Ranjni 2/Details.txt` |
| Brand · collection | Ranjhni · Dhanak Jacquard |
| Price · original/label price | Rs 5,400 · Rs 9,900 (label price, not a verified past selling price) |
| Category | Clothing › Women › Suits › Unstitched Suits |
| Pieces · stitching | 3-Piece · Unstitched |
| Colours → image file | Crimson (FXH-FXH-WC-0012-02) → `Crimson Embroidered Salwar Kameez Ad.png`<br>Brown (FXH-FXH-WC-0012-05) → `Embroidered Brown Elegance Fashion Ad.png`<br>Black & Gold (FXH-FXH-WC-0012-01) → `FastXHorizon Black-Gold Embroidery Collection.png`<br>Black (FXH-FXH-WC-0012-04) → `FastXHorizon Embroidered Black Ensemble.png`<br>Emerald (FXH-FXH-WC-0012-03) → `FastXHorizon Emerald Embroidery Collection.png` |
| Image inspection | ✅ 5 image(s) opened individually; correct design and colour for the folder |
| Details.txt match | ✅ title, brand, prices, every description bullet and fabric line, pieces rule |
| MongoDB match | ✅ prices on product and all 5 variants; image ↔ colour by SHA-256; category links valid; SKU/slug unique |
| Website (localhost:3000) | ✅ renders title, Rs 5,400 / Rs 9,900, breadcrumb, specifications, Out of Stock; each of 5 colour buttons shows that colour's image (rendered), price, Add to Cart disabled, Request This Product |
| Open / unconfirmed | Listed as **Unstitched** (title, specification, Unstitched Suits category), based on the file's "Ready to Stitch Shirt". This is an interpretation; owner confirmation required. Stock quantity not supplied (shown as Out of Stock with "Request This Product"). The label price is shown as a crossed-out price with % OFF; whether it is a genuine previous selling price is not verified. |

### FXH-FXH-WC-0013 · Ranjhni Handwork Embroidered Dhanak 3-Piece Suit – Teal
| | |
|---|---|
| Product ID | `6b025fd499d7b5481d2054fc` |
| Folder / source | `Ranjni/Details.txt` |
| Brand · collection | Ranjhni · Dhanak with Handwork |
| Price · original/label price | Rs 6,500 · Rs 12,490 (label price, not a verified past selling price) |
| Category | Clothing › Women › Suits |
| Pieces · stitching | 3-Piece · not claimed |
| Colours → image file | Teal (FXH-FXH-WC-0013) → `FastXHorizon Teal Embroidered Elegance.png` |
| Image inspection | ✅ 1 image(s) opened individually; correct design and colour for the folder (see notes) |
| Details.txt match | ✅ title, brand, prices, every description bullet and fabric line, pieces rule |
| MongoDB match | ✅ prices on product and record; image ↔ colour by SHA-256; category links valid; SKU/slug unique |
| Website (localhost:3000) | ✅ renders title, Rs 6,500 / Rs 12,490, breadcrumb, specifications, Out of Stock; correct image rendered; Add to Cart disabled; Request This Product visible |
| Open / unconfirmed | **Photo shows a sleeveless shirt**, while the shared text says "Embroidered Sleeves with Patch". Owner confirmation required. Design code 366-RST is not shown (confirmed for Rust only). Stock quantity not supplied (shown as Out of Stock with "Request This Product"). The label price is shown as a crossed-out price with % OFF; whether it is a genuine previous selling price is not verified. |

### FXH-FXH-WC-0014 · Ranjhni Handwork Embroidered Dhanak 3-Piece Suit – Olive
| | |
|---|---|
| Product ID | `6b025fd499d7b5481d2054fd` |
| Folder / source | `Ranjni/Details.txt` |
| Brand · collection | Ranjhni · Dhanak with Handwork |
| Price · original/label price | Rs 6,500 · Rs 12,490 (label price, not a verified past selling price) |
| Category | Clothing › Women › Suits |
| Pieces · stitching | 3-Piece · not claimed |
| Colours → image file | Olive (FXH-FXH-WC-0014) → `Elegant Olive Handwork Fashion Collage.png` |
| Image inspection | ✅ 1 image(s) opened individually; correct design and colour for the folder |
| Details.txt match | ✅ title, brand, prices, every description bullet and fabric line, pieces rule |
| MongoDB match | ✅ prices on product and record; image ↔ colour by SHA-256; category links valid; SKU/slug unique |
| Website (localhost:3000) | ✅ renders title, Rs 6,500 / Rs 12,490, breadcrumb, specifications, Out of Stock; correct image rendered; Add to Cart disabled; Request This Product visible |
| Open / unconfirmed | Design code 366-RST is not shown (confirmed for Rust only). Stock quantity not supplied (shown as Out of Stock with "Request This Product"). The label price is shown as a crossed-out price with % OFF; whether it is a genuine previous selling price is not verified. |

### FXH-FXH-WC-0015 · Ranjhni Handwork Embroidered Dhanak 3-Piece Suit – Plum
| | |
|---|---|
| Product ID | `6b025fd499d7b5481d2054fe` |
| Folder / source | `Ranjni/Details.txt` |
| Brand · collection | Ranjhni · Dhanak with Handwork |
| Price · original/label price | Rs 6,500 · Rs 12,490 (label price, not a verified past selling price) |
| Category | Clothing › Women › Suits |
| Pieces · stitching | 3-Piece · not claimed |
| Colours → image file | Plum (FXH-FXH-WC-0015) → `FastXHorizon Plum Embroidery Collection.png` |
| Image inspection | ✅ 1 image(s) opened individually; correct design and colour for the folder |
| Details.txt match | ✅ title, brand, prices, every description bullet and fabric line, pieces rule |
| MongoDB match | ✅ prices on product and record; image ↔ colour by SHA-256; category links valid; SKU/slug unique |
| Website (localhost:3000) | ✅ renders title, Rs 6,500 / Rs 12,490, breadcrumb, specifications, Out of Stock; correct image rendered; Add to Cart disabled; Request This Product visible |
| Open / unconfirmed | Design code 366-RST is not shown (confirmed for Rust only). Stock quantity not supplied (shown as Out of Stock with "Request This Product"). The label price is shown as a crossed-out price with % OFF; whether it is a genuine previous selling price is not verified. |

### FXH-FXH-WC-0016 · Ranjhni Handwork Embroidered Dhanak 3-Piece Suit – Rust
| | |
|---|---|
| Product ID | `6b025fd499d7b5481d2054ff` |
| Folder / source | `Ranjni/Details.txt` |
| Brand · collection · design code | Ranjhni · Dhanak with Handwork · 366-RST |
| Price · original/label price | Rs 6,500 · Rs 12,490 (label price, not a verified past selling price) |
| Category | Clothing › Women › Suits |
| Pieces · stitching | 3-Piece · not claimed |
| Colours → image file | Rust (FXH-FXH-WC-0016) → `Rust Embroidered Elegance by FastXHorizon.png` |
| Image inspection | ✅ 1 image(s) opened individually; correct design and colour for the folder |
| Details.txt match | ✅ title, brand, prices, every description bullet and fabric line, pieces rule |
| MongoDB match | ✅ prices on product and record; image ↔ colour by SHA-256; category links valid; SKU/slug unique |
| Website (localhost:3000) | ✅ renders title, Rs 6,500 / Rs 12,490, breadcrumb, specifications, Out of Stock; correct image rendered; Add to Cart disabled; Request This Product visible |
| Open / unconfirmed | Design code 366-RST shown (stated in the file for Rust). Stock quantity not supplied (shown as Out of Stock with "Request This Product"). The label price is shown as a crossed-out price with % OFF; whether it is a genuine previous selling price is not verified. |

### FXH-FXH-WC-0017 · Zara Shahjahan Zimal Embroidered Dhanak 3-Piece Suit – Black
| | |
|---|---|
| Product ID | `6b025fd499d7b5481d205500` |
| Folder / source | `Zarah ShahJahan/Details.txt` |
| Brand · collection | Zara Shahjahan · Zimal |
| Price · original/label price | Rs 6,500 · Rs 22,900 (label price, not a verified past selling price) |
| Category | Clothing › Women › Suits |
| Pieces · stitching | 3-Piece · not claimed |
| Colours → image file | Black (FXH-FXH-WC-0017) → `FastXHorizon Black Embroidered Suit.png` |
| Image inspection | ✅ 1 image(s) opened individually; correct design and colour for the folder |
| Details.txt match | ✅ title, brand, prices, every description bullet and fabric line, pieces rule |
| MongoDB match | ✅ prices on product and record; image ↔ colour by SHA-256; category links valid; SKU/slug unique |
| Website (localhost:3000) | ✅ renders title, Rs 6,500 / Rs 22,900, breadcrumb, specifications, Out of Stock; correct image rendered; Add to Cart disabled; Request This Product visible |
| Open / unconfirmed | Stock quantity not supplied (shown as Out of Stock with "Request This Product"). The label price is shown as a crossed-out price with % OFF; whether it is a genuine previous selling price is not verified. |

### FXH-FXH-WC-0018 · Zara Shahjahan Zimal Embroidered Dhanak 3-Piece Suit – Ivory
| | |
|---|---|
| Product ID | `6b025fd499d7b5481d205501` |
| Folder / source | `Zarah ShahJahan/Details.txt` |
| Brand · collection | Zara Shahjahan · Zimal |
| Price · original/label price | Rs 6,500 · Rs 22,900 (label price, not a verified past selling price) |
| Category | Clothing › Women › Suits |
| Pieces · stitching | 3-Piece · not claimed |
| Colours → image file | Ivory (FXH-FXH-WC-0018) → `FastXHorizon Ivory Embroidery Collection.png` |
| Image inspection | ✅ 1 image(s) opened individually; correct design and colour for the folder |
| Details.txt match | ✅ title, brand, prices, every description bullet and fabric line, pieces rule |
| MongoDB match | ✅ prices on product and record; image ↔ colour by SHA-256; category links valid; SKU/slug unique |
| Website (localhost:3000) | ✅ renders title, Rs 6,500 / Rs 22,900, breadcrumb, specifications, Out of Stock; correct image rendered; Add to Cart disabled; Request This Product visible |
| Open / unconfirmed | Stock quantity not supplied (shown as Out of Stock with "Request This Product"). The label price is shown as a crossed-out price with % OFF; whether it is a genuine previous selling price is not verified. |

### FXH-FXH-WC-0019 · Zara Shahjahan Zimal Embroidered Dhanak 3-Piece Suit – Maroon
| | |
|---|---|
| Product ID | `6b025fd499d7b5481d205502` |
| Folder / source | `Zarah ShahJahan/Details.txt` |
| Brand · collection | Zara Shahjahan · Zimal |
| Price · original/label price | Rs 6,500 · Rs 22,900 (label price, not a verified past selling price) |
| Category | Clothing › Women › Suits |
| Pieces · stitching | 3-Piece · not claimed |
| Colours → image file | Maroon (FXH-FXH-WC-0019) → `Maroon Embroidery Editorial Collection.png` |
| Image inspection | ✅ 1 image(s) opened individually; correct design and colour for the folder (see notes) |
| Details.txt match | ✅ title, brand, prices, every description bullet and fabric line, pieces rule |
| MongoDB match | ✅ prices on product and record; image ↔ colour by SHA-256; category links valid; SKU/slug unique |
| Website (localhost:3000) | ✅ renders title, Rs 6,500 / Rs 22,900, breadcrumb, specifications, Out of Stock; correct image rendered; Add to Cart disabled; Request This Product visible |
| Open / unconfirmed | Maroon photographs red. Stock quantity not supplied (shown as Out of Stock with "Request This Product"). The label price is shown as a crossed-out price with % OFF; whether it is a genuine previous selling price is not verified. |

### FXH-FXH-WC-0020 · Zara Shahjahan Zimal Embroidered Dhanak 3-Piece Suit – Mauve
| | |
|---|---|
| Product ID | `6b025fd499d7b5481d205503` |
| Folder / source | `Zarah ShahJahan/Details.txt` |
| Brand · collection | Zara Shahjahan · Zimal |
| Price · original/label price | Rs 6,500 · Rs 22,900 (label price, not a verified past selling price) |
| Category | Clothing › Women › Suits |
| Pieces · stitching | 3-Piece · not claimed |
| Colours → image file | Mauve (FXH-FXH-WC-0020) → `Mauve Embroidered Elegance Fashion Poster.png` |
| Image inspection | ✅ 1 image(s) opened individually; correct design and colour for the folder |
| Details.txt match | ✅ title, brand, prices, every description bullet and fabric line, pieces rule |
| MongoDB match | ✅ prices on product and record; image ↔ colour by SHA-256; category links valid; SKU/slug unique |
| Website (localhost:3000) | ✅ renders title, Rs 6,500 / Rs 22,900, breadcrumb, specifications, Out of Stock; correct image rendered; Add to Cart disabled; Request This Product visible |
| Open / unconfirmed | Stock quantity not supplied (shown as Out of Stock with "Request This Product"). The label price is shown as a crossed-out price with % OFF; whether it is a genuine previous selling price is not verified. |

### FXH-FXH-WC-0021 · Maria.B. Crystals from Pearls D-107 Embroidered Dhanak Suit
| | |
|---|---|
| Product ID | `6b026d2a5c5d4ca551a31b6e` |
| Folder / source | `MariaB/Details.txt` |
| Brand · collection · design code | Maria.B. (stored as MARIA.B.) · Crystals from Pearls · D-107 |
| Price · original/label price | Rs 6,500 · Rs 35,990 (label price, not a verified past selling price) |
| Category | Clothing › Women › Suits |
| Pieces · stitching | not claimed · not claimed |
| Colours → image file | Burgundy (FXH-FXH-WC-0021-01) → `Burgundy Embroidered Suit Showcase.png`<br>Champagne (FXH-FXH-WC-0021-02) → `Elegant Champagne Embroidered Ensemble.png`<br>Rose (FXH-FXH-WC-0021-03) → `Elegant Rose Embroidered Ensemble.png`<br>Emerald (FXH-FXH-WC-0021-04) → `Emerald Embroidered Elegance.png`<br>Teal (FXH-FXH-WC-0021-05) → `FastXHorizon Teal Embroidery Collection.png`<br>Purple (FXH-FXH-WC-0021-06) → `Purple Embroidered Elegance Catalog.png` |
| Image inspection | ✅ 6 image(s) opened individually; correct design and colour for the folder |
| Details.txt match | ✅ title, brand, prices, every description bullet and fabric line, pieces rule |
| MongoDB match | ✅ prices on product and all 6 variants; image ↔ colour by SHA-256; category links valid; SKU/slug unique |
| Website (localhost:3000) | ✅ renders title, Rs 6,500 / Rs 35,990, breadcrumb, specifications, Out of Stock; each of 6 colour buttons shows that colour's image (rendered), price, Add to Cart disabled, Request This Product |
| Open / unconfirmed | Pieces / trouser not confirmed (not claimed). Stock quantity not supplied (shown as Out of Stock with "Request This Product"). The label price is shown as a crossed-out price with % OFF; whether it is a genuine previous selling price is not verified. |

### FXH-FXH-WC-0022 · Ranjhni Embroidered Dhanak 3-Piece Suit – Black
| | |
|---|---|
| Product ID | `6b026d2a5c5d4ca551a31b75` |
| Folder / source | `RJNI/Details.txt` |
| Brand · collection | Ranjhni · Dhanak Embroidered Collection |
| Price · original/label price | Rs 6,700 · Rs 13,060 (label price, not a verified past selling price) |
| Category | Clothing › Women › Suits |
| Pieces · stitching | 3-Piece · not claimed |
| Colours → image file | Black (FXH-FXH-WC-0022) → `Embroidered Black Kurta Yacht Editorial.png` |
| Image inspection | ✅ 1 image(s) opened individually; correct design and colour for the folder (see notes) |
| Details.txt match | ✅ title, brand, prices, every description bullet and fabric line, pieces rule |
| MongoDB match | ✅ prices on product and record; image ↔ colour by SHA-256; category links valid; SKU/slug unique |
| Website (localhost:3000) | ✅ renders title, Rs 6,700 / Rs 13,060, breadcrumb, specifications, Out of Stock; correct image rendered; Add to Cart disabled; Request This Product visible |
| Open / unconfirmed | Shawl looks sheer/net in the photo; the text says "Dhanak Embroidered Ready to Wear Pallu Shawl". Stitching status not claimed ("Panels Stitched Ready Shirt" kept verbatim). Stock quantity not supplied (shown as Out of Stock with "Request This Product"). The label price is shown as a crossed-out price with % OFF; whether it is a genuine previous selling price is not verified. |

### FXH-FXH-WC-0023 · Ranjhni Embroidered Dhanak 3-Piece Suit – Ivory
| | |
|---|---|
| Product ID | `6b026d2a5c5d4ca551a31b76` |
| Folder / source | `RJNI/Details.txt` |
| Brand · collection | Ranjhni · Dhanak Embroidered Collection |
| Price · original/label price | Rs 6,700 · Rs 13,060 (label price, not a verified past selling price) |
| Category | Clothing › Women › Suits |
| Pieces · stitching | 3-Piece · not claimed |
| Colours → image file | Ivory (FXH-FXH-WC-0023) → `FastXHorizon Ivory Embroidered Ensemble.png` |
| Image inspection | ✅ 1 image(s) opened individually; correct design and colour for the folder |
| Details.txt match | ✅ title, brand, prices, every description bullet and fabric line, pieces rule |
| MongoDB match | ✅ prices on product and record; image ↔ colour by SHA-256; category links valid; SKU/slug unique |
| Website (localhost:3000) | ✅ renders title, Rs 6,700 / Rs 13,060, breadcrumb, specifications, Out of Stock; correct image rendered; Add to Cart disabled; Request This Product visible |
| Open / unconfirmed | Stock quantity not supplied (shown as Out of Stock with "Request This Product"). The label price is shown as a crossed-out price with % OFF; whether it is a genuine previous selling price is not verified. |

### FXH-FXH-WC-0024 · Ranjhni Embroidered Dhanak 3-Piece Suit – Pastel Pink
| | |
|---|---|
| Product ID | `6b026d2a5c5d4ca551a31b77` |
| Folder / source | `RJNI/Details.txt` |
| Brand · collection | Ranjhni · Dhanak Embroidered Collection |
| Price · original/label price | Rs 6,700 · Rs 13,060 (label price, not a verified past selling price) |
| Category | Clothing › Women › Suits |
| Pieces · stitching | 3-Piece · not claimed |
| Colours → image file | Pastel Pink (FXH-FXH-WC-0024) → `FastXHorizon Pastel Pink Embroidered Suit.png` |
| Image inspection | ✅ 1 image(s) opened individually; correct design and colour for the folder |
| Details.txt match | ✅ title, brand, prices, every description bullet and fabric line, pieces rule |
| MongoDB match | ✅ prices on product and record; image ↔ colour by SHA-256; category links valid; SKU/slug unique |
| Website (localhost:3000) | ✅ renders title, Rs 6,700 / Rs 13,060, breadcrumb, specifications, Out of Stock; correct image rendered; Add to Cart disabled; Request This Product visible |
| Open / unconfirmed | Stock quantity not supplied (shown as Out of Stock with "Request This Product"). The label price is shown as a crossed-out price with % OFF; whether it is a genuine previous selling price is not verified. |

### FXH-FXH-WC-0025 · Ranjhni Embroidered Dhanak 3-Piece Suit – Teal
| | |
|---|---|
| Product ID | `6b026d2a5c5d4ca551a31b78` |
| Folder / source | `RJNI/Details.txt` |
| Brand · collection | Ranjhni · Dhanak Embroidered Collection |
| Price · original/label price | Rs 6,700 · Rs 13,060 (label price, not a verified past selling price) |
| Category | Clothing › Women › Suits |
| Pieces · stitching | 3-Piece · not claimed |
| Colours → image file | Teal (FXH-FXH-WC-0025) → `FastXHorizon Teal Embroidery Collection.png` |
| Image inspection | ✅ 1 image(s) opened individually; correct design and colour for the folder |
| Details.txt match | ✅ title, brand, prices, every description bullet and fabric line, pieces rule |
| MongoDB match | ✅ prices on product and record; image ↔ colour by SHA-256; category links valid; SKU/slug unique |
| Website (localhost:3000) | ✅ renders title, Rs 6,700 / Rs 13,060, breadcrumb, specifications, Out of Stock; correct image rendered; Add to Cart disabled; Request This Product visible |
| Open / unconfirmed | Stock quantity not supplied (shown as Out of Stock with "Request This Product"). The label price is shown as a crossed-out price with % OFF; whether it is a genuine previous selling price is not verified. |

### FXH-FXH-WC-0026 · Ranjhni Embroidered Dhanak 3-Piece Suit – Maroon
| | |
|---|---|
| Product ID | `6b026d2a5c5d4ca551a31b79` |
| Folder / source | `RJNI/Details.txt` |
| Brand · collection | Ranjhni · Dhanak Embroidered Collection |
| Price · original/label price | Rs 6,700 · Rs 13,060 (label price, not a verified past selling price) |
| Category | Clothing › Women › Suits |
| Pieces · stitching | 3-Piece · not claimed |
| Colours → image file | Maroon (FXH-FXH-WC-0026) → `Maroon Embroidery by the Sea.png` |
| Image inspection | ✅ 1 image(s) opened individually; correct design and colour for the folder |
| Details.txt match | ✅ title, brand, prices, every description bullet and fabric line, pieces rule |
| MongoDB match | ✅ prices on product and record; image ↔ colour by SHA-256; category links valid; SKU/slug unique |
| Website (localhost:3000) | ✅ renders title, Rs 6,700 / Rs 13,060, breadcrumb, specifications, Out of Stock; correct image rendered; Add to Cart disabled; Request This Product visible |
| Open / unconfirmed | Stock quantity not supplied (shown as Out of Stock with "Request This Product"). The label price is shown as a crossed-out price with % OFF; whether it is a genuine previous selling price is not verified. |

### FXH-FXH-WC-0027 · Ranjhni Embroidered Dhanak 3-Piece Suit – Mint Green
| | |
|---|---|
| Product ID | `6b026d2a5c5d4ca551a31b7a` |
| Folder / source | `RJNI/Details.txt` |
| Brand · collection | Ranjhni · Dhanak Embroidered Collection |
| Price · original/label price | Rs 6,700 · Rs 13,060 (label price, not a verified past selling price) |
| Category | Clothing › Women › Suits |
| Pieces · stitching | 3-Piece · not claimed |
| Colours → image file | Mint Green (FXH-FXH-WC-0027) → `Mint Green Embroidered Suit Showcase.png` |
| Image inspection | ✅ 1 image(s) opened individually; correct design and colour for the folder |
| Details.txt match | ✅ title, brand, prices, every description bullet and fabric line, pieces rule |
| MongoDB match | ✅ prices on product and record; image ↔ colour by SHA-256; category links valid; SKU/slug unique |
| Website (localhost:3000) | ✅ renders title, Rs 6,700 / Rs 13,060, breadcrumb, specifications, Out of Stock; correct image rendered; Add to Cart disabled; Request This Product visible |
| Open / unconfirmed | Stock quantity not supplied (shown as Out of Stock with "Request This Product"). The label price is shown as a crossed-out price with % OFF; whether it is a genuine previous selling price is not verified. |

### FXH-FXH-WC-0028 · Ranjhni Embroidered Dhanak 3-Piece Suit – Olive
| | |
|---|---|
| Product ID | `6b026d2a5c5d4ca551a31b7b` |
| Folder / source | `RJNI/Details.txt` |
| Brand · collection | Ranjhni · Dhanak Embroidered Collection |
| Price · original/label price | Rs 6,700 · Rs 13,060 (label price, not a verified past selling price) |
| Category | Clothing › Women › Suits |
| Pieces · stitching | 3-Piece · not claimed |
| Colours → image file | Olive (FXH-FXH-WC-0028) → `Olive Embroidery at Sunset.png` |
| Image inspection | ✅ 1 image(s) opened individually; correct design and colour for the folder |
| Details.txt match | ✅ title, brand, prices, every description bullet and fabric line, pieces rule |
| MongoDB match | ✅ prices on product and record; image ↔ colour by SHA-256; category links valid; SKU/slug unique |
| Website (localhost:3000) | ✅ renders title, Rs 6,700 / Rs 13,060, breadcrumb, specifications, Out of Stock; correct image rendered; Add to Cart disabled; Request This Product visible |
| Open / unconfirmed | Stock quantity not supplied (shown as Out of Stock with "Request This Product"). The label price is shown as a crossed-out price with % OFF; whether it is a genuine previous selling price is not verified. |

### FXH-FXH-WC-0029 · Ranjhni Embroidered Dhanak 3-Piece Suit – Rust
| | |
|---|---|
| Product ID | `6b026d2a5c5d4ca551a31b7c` |
| Folder / source | `RJNI/Details.txt` |
| Brand · collection | Ranjhni · Dhanak Embroidered Collection |
| Price · original/label price | Rs 6,700 · Rs 13,060 (label price, not a verified past selling price) |
| Category | Clothing › Women › Suits |
| Pieces · stitching | 3-Piece · not claimed |
| Colours → image file | Rust (FXH-FXH-WC-0029) → `Rust Embroidered Three-Piece Suit Ad.png` |
| Image inspection | ✅ 1 image(s) opened individually; correct design and colour for the folder |
| Details.txt match | ✅ title, brand, prices, every description bullet and fabric line, pieces rule |
| MongoDB match | ✅ prices on product and record; image ↔ colour by SHA-256; category links valid; SKU/slug unique |
| Website (localhost:3000) | ✅ renders title, Rs 6,700 / Rs 13,060, breadcrumb, specifications, Out of Stock; correct image rendered; Add to Cart disabled; Request This Product visible |
| Open / unconfirmed | Stock quantity not supplied (shown as Out of Stock with "Request This Product"). The label price is shown as a crossed-out price with % OFF; whether it is a genuine previous selling price is not verified. |

## 8. Follow-up: display fixes and discount policy (applied locally 2026-11-22, owner-approved)

Code changes only. **No database record was changed:** the newest product `updatedAt` is still the Phase B apply time; 377 products, 29 Winter Collection products, 40 variants, and `diff` reports 29 correct / 0 to update.

| Change | Files | Result (verified in Chromium, desktop 1366 px and mobile 390 px) |
|---|---|---|
| **A. Readable selected filter chips** | `frontend/src/App.css` (rule added after line 507) | Selected chips use the theme primary `#2456A6` with white text (contrast 7.1:1; darker on hover/keyboard focus) on `/shop` and on the Winter Collection page. The storefront has no dark theme, so light mode is the only mode |
| **B. Filter counts respect active filters** | `backend/routes/products.js` (`GET /api/products/facets`), `frontend/src/pages/Shop.jsx` | The collection page now shows Women (29) and only its 7 brands (Akbar Aslam 2, Hussain Rehar 1, Imrozia Serene 3, Maria.B. 4, Mushq 2, Ranjhni 13, Zara Shahjahan 4); no "(167)", no unrelated brands. Selecting Mushq updates everything to 2. Each filter group is counted with the other active filters (multi-select still works); selected values stay visible. With no active filter the endpoint response is unchanged (`categoryCounts: null`) and the Shop page behaves as before |
| **C. No unverified "was" prices** | `backend/utils/referencePrice.js` (new), `backend/routes/products.js`, `backend/routes/search.js`, `backend/routes/wishlist.js`, `backend/models/product.js` (optional `compareAtPriceVerified` field, no default) | For Winter Collection products the public API returns `compareAtPrice: null` (product and variants), so cards, product pages, search and wishlist show the selling price only, with no "% OFF", crossed-out price or savings text (checked on the grid and all 29 product pages). The label prices remain stored in MongoDB (29/29). Setting `compareAtPriceVerified: true` on a product shows its reference price again. Other catalogue products are unchanged (e.g. Heer by Aura still Rs 5,000 / 6,000) |

The only struck-through price still on a Winter Collection product page belongs to the **existing** product "Maria.B. Dhanak Suit with Printed Dupatta – Black" (Stock Manager price, Rs 5,200 / 6,500), shown in related products. It is outside this change.

**Tests:**
- New `backend/__tests__/facetsAndReferencePrice.spec.js` (7 tests).
- New tests in `frontend/src/tests/Shop.test.js` (2), `CollectionPage.test.js` (1) and `pricing.test.js` (1).
- Backend full suite (`--runInBand`): 108 passed, 5 skipped, 0 failed.
- Frontend full suite run serially (`--runInBand`): **65/65 passed**. In the default parallel run, `Login` and `Shop › paginates` hit the 5 s Jest timeout under CPU load; the pagination test takes 120 ms alone.
- Frontend production build: succeeded (only the existing `Checkout.jsx` duplicate-key warning).

**Product information decisions recorded (no data changed):**
- Mushq Black kept, still unconfirmed.
- Ranjhni Handwork Teal and Maria.B. D-114 Mauve flagged for manual image/design review.
- Ranjhni Jacquard "Unstitched" kept provisionally, flagged.
- All 29 stay out of stock until inventory is supplied.
- Maria.B. piece counts stay unspecified.
- Selling and reference prices unchanged.

**Not changed (pre-existing, reported):** `GET /api/wishlist` returns full product documents, including internal fields, to signed-in customers. Only the reference-price rule was applied there.
