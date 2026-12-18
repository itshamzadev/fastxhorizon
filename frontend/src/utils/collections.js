// Storefront collections: curated landing pages backed by the product
// specification `collection` (filtered through the existing `f_collection`
// facet parameter, so no extra API is needed).
export const STORE_COLLECTIONS = {
  // The URL keeps its original slug so existing links keep working. The
  // collection is every clothing product (new and earlier suits mixed).
  'new-winter-collection': {
    slug: 'new-winter-collection',
    name: 'Winter Collection',
    categoryPath: 'clothing',
    description: 'Embroidered and printed suits for the winter season from our designer labels, all in one place.',
  },
};

export const collectionPath = slug => `/collections/${slug}`;

// Params for a mixed winter feed (new and earlier clothing together).
export const winterFeedParams = (limit, seed) => ({ page: 1, limit, categoryPath: 'clothing', seed });







