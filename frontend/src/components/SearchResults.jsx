import React from 'react';
import { Link } from 'react-router-dom';
import { Box, Button, CircularProgress } from '@mui/material';
import SearchOffRoundedIcon from '@mui/icons-material/SearchOffRounded';
import { formatPrice } from '../utils/currency';
import { optimizedMediaUrl } from '../utils/media';
import { getValidDiscount } from '../utils/pricing';
import { productImage } from '../utils/catalog';

const LIMIT = 6;

/** Live search suggestions shown under the header search field. */
function SearchResults({ results, onResultClick, setSearchResults, query = '', loading = false, error = '', onRetry, onViewAll, activeIndex = -1 }) {
  const handleItemClick = () => {
    onResultClick();
    setSearchResults([]);
  };

  const highlight = text => {
    const value = String(text || '');
    const needle = query.trim();
    if (!needle) return value;
    const parts = value.split(new RegExp(`(${needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'ig'));
    return parts.map((part, index) => (part.toLowerCase() === needle.toLowerCase() ? <mark key={`${part}-${index}`} style={{ background: 'var(--fx-accent-soft)', color: 'var(--fx-ink)', padding: 0 }}>{part}</mark> : part));
  };

  if (loading && !results.length) {
    return <Box sx={{ display: 'grid', placeItems: 'center', py: 3 }}><CircularProgress size={22} aria-label="Loading search results" sx={{ color: 'var(--fx-ink)' }} /></Box>;
  }
  if (error) {
    return (
      <Box sx={{ p: 2.5, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 2, fontSize: 14, color: 'var(--fx-muted)' }}>
        <span>{error}</span>
        {onRetry && <Button size="small" variant="outlined" onClick={onRetry}>Retry</Button>}
      </Box>
    );
  }
  if (!results.length) {
    return (
      <Box sx={{ p: 3, display: 'grid', justifyItems: 'center', gap: 1, textAlign: 'center', color: 'var(--fx-muted)', fontSize: 14 }}>
        <SearchOffRoundedIcon sx={{ color: 'var(--fx-subtle)' }} />
        {query.trim() ? <span>No products match “{query.trim()}”. Try a brand, fabric or category.</span> : <span>Start typing to search products.</span>}
      </Box>
    );
  }

  return (
    <Box>
      <Box component="p" sx={{ m: 0, px: 2, pt: 1.5, pb: .5, font: '700 10.5px var(--fx-sans)', letterSpacing: '.16em', textTransform: 'uppercase', color: 'var(--fx-muted)' }}>Products</Box>
      <Box component="ul" role="listbox" aria-label="Search suggestions" sx={{ listStyle: 'none', m: 0, p: 0, maxHeight: '60vh', overflowY: 'auto' }}>
        {results.slice(0, LIMIT).map((product, index) => {
          const pid = product._id || product.id;
          const pricing = getValidDiscount(product.price, product.compareAtPrice);
          const image = productImage(product);
          return (
            <li key={pid} role="option" aria-selected={index === activeIndex}>
              <Box component={Link} to={`/product/${pid}`} onClick={handleItemClick}
                sx={{ display: 'grid', gridTemplateColumns: '48px minmax(0, 1fr)', gap: 1.5, alignItems: 'center', px: 2, py: 1.1, color: 'inherit', textDecoration: 'none', bgcolor: index === activeIndex ? 'var(--fx-canvas)' : 'transparent', '&:hover': { bgcolor: 'var(--fx-canvas)' } }}>
                <Box sx={{ width: 48, aspectRatio: '4 / 5', borderRadius: '4px', overflow: 'hidden', bgcolor: 'var(--fx-canvas)' }}>
                  {image && <img src={optimizedMediaUrl(image, 120)} alt="" loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />}
                </Box>
                <Box sx={{ minWidth: 0 }}>
                  {product.brand && <Box sx={{ fontSize: 10.5, fontWeight: 700, letterSpacing: '.14em', textTransform: 'uppercase', color: 'var(--fx-muted)' }}>{product.brand}</Box>}
                  <Box sx={{ fontSize: 14, color: 'var(--fx-ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{highlight(product.name)}</Box>
                  <Box sx={{ fontSize: 13, fontWeight: 700, color: 'var(--fx-ink)' }}>
                    {formatPrice(pricing.sellingPrice)}
                    {pricing.originalPrice && <Box component="s" sx={{ ml: 1, fontWeight: 400, color: 'var(--fx-subtle)' }}>{formatPrice(pricing.originalPrice)}</Box>}
                  </Box>
                </Box>
              </Box>
            </li>
          );
        })}
      </Box>
      {onViewAll && (
        <Box sx={{ borderTop: '1px solid var(--fx-line)', p: 1.25, textAlign: 'center' }}>
          <Button size="small" onClick={onViewAll} sx={{ color: 'var(--fx-ink)' }}>View all results for “{query.trim()}”</Button>
        </Box>
      )}
    </Box>
  );
}

export default SearchResults;
