import * as React from 'react';
import { Alert } from '@mui/material';
import FavoriteBorderRoundedIcon from '@mui/icons-material/FavoriteBorderRounded';
import { Link as RouterLink } from 'react-router-dom';
import { useWishlist } from '../context/WishlistContext';
import { EmptyState, ProductGrid, ProductGridSkeleton } from '../components/ui';

export default function Wishlist({ addToCart }) {
  const { wishlist, wishlistLoading, wishlistError } = useWishlist();

  return (
    <div className="fx-container fx-page">
      <header className="fx-page-head" style={{ gridTemplateColumns: 'minmax(0, 1fr) auto', alignItems: 'end' }}>
        <div style={{ display: 'grid', gap: 10 }}>
          <span className="fx-eyebrow">Saved for later</span>
          <h1 className="fx-h1">Your wishlist</h1>
          <p className="fx-lead">{wishlist.length ? `${wishlist.length} saved piece${wishlist.length === 1 ? '' : 's'}.` : 'Keep the pieces you love close.'}</p>
        </div>
        {wishlist.length > 0 && <RouterLink to="/shop" className="fx-link">Continue shopping</RouterLink>}
      </header>

      {wishlistError && <Alert severity="error" sx={{ mb: 3 }}>Unable to load your wishlist. Refresh and try again.</Alert>}
      {wishlistLoading ? (
        <ProductGridSkeleton count={4} label="Loading your wishlist" />
      ) : wishlist.length === 0 ? (
        <EmptyState icon={<FavoriteBorderRoundedIcon />} title="Your wishlist is empty" text="Tap the heart on any product to save it here for later."
          actions={<RouterLink to="/shop" className="fx-btn">Discover products</RouterLink>} />
      ) : (
        <ProductGrid products={wishlist} addToCart={addToCart} />
      )}
    </div>
  );
}
