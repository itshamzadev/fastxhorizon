import * as React from 'react';
import { Link as RouterLink } from 'react-router-dom';
import CheckroomOutlinedIcon from '@mui/icons-material/CheckroomOutlined';
import DiamondOutlinedIcon from '@mui/icons-material/DiamondOutlined';
import FactCheckOutlinedIcon from '@mui/icons-material/FactCheckOutlined';
import LocalShippingOutlinedIcon from '@mui/icons-material/LocalShippingOutlined';

const pillars = [
  { icon: <CheckroomOutlinedIcon />, title: 'A curated selection', text: 'Designer suits from labels our customers know, chosen for fabric, finish and the season.' },
  { icon: <DiamondOutlinedIcon />, title: 'Jewellery, confirmed for you', text: 'Jewellery availability is confirmed after you order. If a piece cannot be supplied, you receive a full refund.' },
  { icon: <FactCheckOutlinedIcon />, title: 'Clear, honest information', text: 'Real product photos, actual stock status and prices shown in PKR, with no hidden surprises at checkout.' },
  { icon: <LocalShippingOutlinedIcon />, title: 'Delivered across Pakistan', text: 'Orders are delivered to your door, with a support team ready to help along the way.' },
];

function About() {
  return (
    <div className="fx-home">
      <section className="fx-hero">
        <div className="fx-hero__grid">
          <div className="fx-hero__copy">
            <span className="fx-eyebrow">About FASTXHORIZON</span>
            <h1 className="fx-display" style={{ fontSize: 'clamp(2.4rem, 4.8vw, 4.2rem)' }}>Considered style, <em>delivered with care.</em></h1>
            <p className="fx-lead">FASTXHORIZON (PRIVATE) LIMITED is a Pakistani online store for designer clothing, fine jewellery, and beauty and personal care. We launched in 2026 to make shopping for these pieces clear, dependable and enjoyable.</p>
            <div className="fx-hero__actions">
              <RouterLink to="/shop" className="fx-btn">Shop the collection</RouterLink>
              <RouterLink to="/owners" className="fx-btn fx-btn--ghost">Meet the leadership</RouterLink>
            </div>
          </div>
          <div className="fx-hero__media">
            <img src="/editorial/hero-textile-1400.webp" srcSet="/editorial/hero-textile-960.webp 960w, /editorial/hero-textile-1400.webp 1400w" sizes="(min-width: 900px) 55vw, 100vw" alt="Embroidered fabrics in ivory and gold" loading="eager" />
          </div>
        </div>
      </section>

      <section className="fx-container fx-section" aria-labelledby="about-values">
        <div className="fx-section__head"><div><span className="fx-eyebrow">What we stand for</span><h2 id="about-values" className="fx-h2">How we work</h2></div></div>
        <div className="fx-info-grid">
          {pillars.map(pillar => <div key={pillar.title} className="fx-info-card">{pillar.icon}<h3>{pillar.title}</h3><p>{pillar.text}</p></div>)}
        </div>
      </section>

      <section className="fx-container fx-section" aria-labelledby="about-story">
        <div className="fx-confidence">
          <div style={{ display: 'grid', gap: 12, alignContent: 'start' }}>
            <span className="fx-eyebrow">Our story</span>
            <h2 id="about-story" className="fx-h2">Built to grow with you</h2>
          </div>
          <div className="fx-prose">
            <p style={{ marginTop: 0 }}>We started with women&apos;s designer suits and jewellery, the categories our customers ask for most, and have since added beauty and personal care. We continue to add new collections over time.</p>
            <p>Every order is handled by our own team, from confirmation to delivery. If something is not right, our <RouterLink to="/support" className="fx-text-link">customer support</RouterLink> team will help, and our <RouterLink to="/shipping-returns" className="fx-text-link">shipping &amp; returns policy</RouterLink> explains what to expect.</p>
          </div>
        </div>
      </section>
    </div>
  );
}

export default About;
