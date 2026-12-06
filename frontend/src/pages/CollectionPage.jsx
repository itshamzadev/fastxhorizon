import * as React from 'react';
import { useParams } from 'react-router-dom';
import Shop from './Shop';
import NotFoundPage from './NotFoundPage';
import SeoMeta from '../components/SeoMeta';
import { STORE_COLLECTIONS } from '../utils/collections';

// /collections/:slug — a curated Shop view (see utils/collections.js).
export default function CollectionPage(props) {
  const { slug } = useParams();
  const collection = STORE_COLLECTIONS[String(slug || '').toLowerCase()];
  if (!collection) return <NotFoundPage />;
  return (
    <>
      <SeoMeta title={`${collection.name} | FASTXHORIZON`} description={collection.description} />
      <Shop {...props} collection={collection} />
    </>
  );
}
