/**
 * Product photos. `images` is what the storefront shows; `image` is the main
 * photo. Products saved without a gallery (added in the admin panel) have an
 * empty `images`, so the main photo must be used for them.
 */
const { storeCampaignImage, CampaignImageError } = require('../services/campaignMedia');

const text = (value) => String(value || '').trim();

function productImages(product) {
  const gallery = (Array.isArray(product?.images) ? product.images : []).filter(Boolean);
  return gallery.length ? gallery : (product?.image ? [product.image] : []);
}

/** The gallery after the main photo changed: the other photos keep their order. */
function galleryWithMain(product, image) {
  const current = text(product?.image) || productImages(product)[0];
  const others = productImages(product).filter((value) => value !== current && value !== image);
  return image ? [image, ...others] : others;
}

/**
 * An uploaded photo arrives as a data: URL. It is saved as a normal media file
 * so product lists stay small and the photo gets a real address.
 */
async function storeImageValue(value) {
  const image = text(value);
  if (!/^data:/i.test(image)) return image;
  try {
    return (await storeCampaignImage(Buffer.from(image.slice(image.indexOf(',') + 1), 'base64'), { minWidth: 1 })).url;
  } catch (error) {
    if (error instanceof CampaignImageError) throw error;
    throw new CampaignImageError('This photo could not be read. Please choose another one.', 415);
  }
}

module.exports = { productImages, galleryWithMain, storeImageValue, CampaignImageError };
