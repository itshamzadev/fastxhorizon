import * as React from 'react';
import { Link as RouterLink } from 'react-router-dom';
import ProductCard from './ProductCard';

/** Section heading used across the storefront. */
export function SectionHead({ eyebrow, title, text, action, as: Heading = 'h2' }) {
  return (
    <div className="fx-section__head">
      <div>
        {eyebrow && <span className="fx-eyebrow">{eyebrow}</span>}
        <Heading className="fx-h2">{title}</Heading>
        {text && <p className="fx-section__text">{text}</p>}
      </div>
      {action}
    </div>
  );
}

/** Responsive product grid (2 → 3 → 4 columns, 5 on wide home sections). */
export function ProductGrid({ products, addToCart, priority = 0, wide = false, testId }) {
  return (
    <ul className={`fx-grid${wide ? ' fx-grid--wide' : ''}`} data-testid={testId}>
      {products.map((product, index) => (
        <li key={product.id || product._id}>
          <ProductCard product={product} priority={index < priority} addToCart={addToCart} />
        </li>
      ))}
    </ul>
  );
}

/** Placeholder cards with the same footprint as real cards (no layout shift). */
export function ProductGridSkeleton({ count = 8, wide = false, label = 'Loading products' }) {
  return (
    <div role="progressbar" aria-label={label} aria-busy="true">
      <ul className={`fx-grid${wide ? ' fx-grid--wide' : ''}`} aria-hidden="true">
        {Array.from({ length: count }, (_, index) => (
          <li key={index} className="fx-skeleton-card">
            <span className="fx-skeleton" />
            <span className="fx-skeleton fx-skeleton--line fx-skeleton--short" />
            <span className="fx-skeleton fx-skeleton--line" />
            <span className="fx-skeleton fx-skeleton--line fx-skeleton--short" />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Friendly empty / no-result / error state. */
export function EmptyState({ icon, title, text, actions, headingLevel = 'h2', ...rest }) {
  const Heading = headingLevel;
  return (
    <div className="fx-empty" {...rest}>
      {icon && <span className="fx-empty__icon" aria-hidden="true">{icon}</span>}
      <Heading>{title}</Heading>
      {text && <p>{text}</p>}
      {actions && <div className="fx-empty__actions">{actions}</div>}
    </div>
  );
}

/** Internal links render as router links, others as plain anchors. */
export function SmartLink({ href, children, ...props }) {
  if (/^\/(?!\/)/.test(String(href || ''))) return <RouterLink to={href} {...props}>{children}</RouterLink>;
  return <a href={href} rel="noopener noreferrer" {...props}>{children}</a>;
}

/** Adds `fx-reveal--in` once the element scrolls into view (gentle fade-up). */
export function useReveal() {
  const ref = React.useRef(null);
  const [visible, setVisible] = React.useState(false);
  React.useEffect(() => {
    const node = ref.current;
    if (!node || typeof window.IntersectionObserver !== 'function') { setVisible(true); return undefined; }
    const observer = new window.IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { setVisible(true); observer.disconnect(); }
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.05 });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, visible ? 'fx-reveal fx-reveal--in' : 'fx-reveal'];
}

export function Reveal({ as: Tag = 'section', className = '', children, ...rest }) {
  const [ref, revealClass] = useReveal();
  return <Tag ref={ref} className={`${revealClass} ${className}`.trim()} {...rest}>{children}</Tag>;
}
