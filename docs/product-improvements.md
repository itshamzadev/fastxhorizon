# Product Content Improvements (Catalog Upgrade v35)

## Rules followed
- **Only verified information was used:** the supplier's own title, description and specifications, or what is clearly visible in the product photo (colour, metal tone, motif, visible pieces, text printed on the image).
- **Never invented:** brands, fabric composition, metal content, dimensions, manufacturer details, authenticity or warranty.
- **Removed claims that cannot be verified:** "Gold-Plated" (now "Gold-Tone"), "Free Gift Box", "genuine", "pure", "durable alloy", "lightweight", "comfortable".
- **Removed filler and keyword stuffing:** "Elegant", "Beautiful", "Classic", "Artificial", trailing "– … for Women" repeats.
- **Spelling unified:** British English ("Jewellery", "Colour"), matching the existing catalog and the Pakistani market.
- **Photo vs title:** where the photo **contradicts** a title's design, the title was not rewritten to match the photo, because the photo may be the wrong one. Those 6 products are flagged instead.
- **Original images:** none were replaced or deleted.

## Title formats

| Segment | Format | Example |
|---|---|---|
| Clothing | Brand + fabric + pieces + stitching + "Suit" + "with …" + "– Colour" | `Orient's by AU Printed Dhanak 3-Piece Unstitched Suit – Navy Blue` |
| Clothing, multi-colour | … "– N Colours" (choose a colour on the page) | `GulAhmed Dhanak Suit with Fancy Shawl – 4 Colours` |
| Clothing, same design name and colour | adds a short design reference | `… – Black (Design 0229)` |
| Jewellery | Finish + colour/stone + motif + type ( – pieces for sets) | `Silver-Tone Pink Crystal Bridal Set – Choker, Jhumka Earrings, Maang Tikka & Jhoomar` |
| Watches | "Women's" + finish + strap + "Watch – dial details" | `XIMILI Women's Gold-Tone Bracelet Watch – Black Dial, Crystal Bezel` |

Examples (before → after):
- `Rupas Khaddar` → `Rupas Digital Print Khaddar 2-Piece Unstitched Suit – Royal Blue (Design 0255)`
- `PASHMINA WOOL` → `Printed Pashmina Wool 3-Piece Unstitched Suit – Mustard`
- `Golden Black Blossom Flower Vine Bracelet – Statement Black Zircon Flower Bracelet for Women` → `Gold-Tone Black Blossom Flower Vine Bracelet`
- `Gold-Tone Red Accent Cuff Bracelet` → `Gold-Tone Red Lips Charm Cuff Bracelet` (photo shows a red lips charm)
- `Golden Baroque Pearl Ring - Adjustable Open Cuff … with Free Gift Box` → `Gold-Tone Baroque-Style Pearl Open Cuff Ring`

## Description structure
Long descriptions use short, scannable sections:

- **Overview:** one or two factual sentences, reused from the supplier text when it is accurate, after removing marketing lead-ins.
- **Key features** (jewellery): finish, design, stone type (crystal-/zircon-style decorative stones), open band / adjustable fit only when stated, and earring style.
- **What's included:**
  - clothing: each piece with its fabric and, where stated, length (e.g. "Shirt – golden shamray, 2.75 m");
  - sets: every piece.
- **Fabric** (clothing).
- **Good to know:**
  - "Fashion (artificial) jewellery … not precious gemstones";
  - "Exact metal composition is not specified";
  - "Unstitched: tailoring is not included" (only when verified);
  - colour-may-vary note;
  - "Packaging box is not included" (only where the photo says so).

Care instructions were **not** added: no supplier provides them.

## Other fields

| Field | Change |
|---|---|
| `shortDescription` | Filled for all 348 (138 were empty) |
| `description` | Jewellery: replaced with clean copy (it held the leaked notes). Clothing: left unchanged, because it is the Stock Manager's supplier text and is re-synced from there |
| `tags` | Lower-case, de-duplicated; category path, brand, finish, fabric, colour, pieces added |
| `seo.title`, `seo.description` | Set for all 348 |
| `specifications` | Clothing: Fabric (normalised case), Pieces, Stitching (only when verified), Colour (from the photo). Jewellery and watches: Finish. These drive the storefront filters |
| `contentLocks` / `sourceTitle` | 138 Stock Manager products: curated title protected; the incoming title recorded |
| `catalogReview` | 96 products flagged with specific reasons (internal only) |

## Storefront product page
- Linked category breadcrumb.
- Category name in the header label.
- SKU shown in Specifications.
- Variant options shown in consistent casing ("MAROON" → "Maroon"); display only, because the Stock Manager owns the stored values.
- "Select an option to check its availability" hint for variant products.
- **Availability fix:** a numeric-stock product with product stock 0 is now shown as out of stock even if a variant record still shows stock (6 products). Previously these showed "In Stock" but were rejected at checkout.
- Out-of-stock request button and form (see `restock-request-feature.md`).
- Layout verified at 1366 px and 390 px (no horizontal overflow).

## Counts

| | |
|---|---|
| Products reviewed | 348 |
| Successfully improved | 348 |
| Requiring manual review | 96 |
| Images inspected | 353 / 353 |
