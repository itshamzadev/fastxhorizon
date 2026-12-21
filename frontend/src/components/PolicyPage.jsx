import React from 'react';
import { CONTACT } from '../utils/contact';
import SupportLink from './SupportLink';

const EMAIL = CONTACT.email || 'info@fastxhorizon.com';

/** Plain-text layout shared by the terms, privacy and returns pages. */
export default function PolicyPage({ eyebrow, title, lead, updated, sections, helpMessage }) {
  return (
    <div className="fx-container fx-page">
      <header className="fx-page-head">
        <span className="fx-eyebrow">{eyebrow}</span>
        <h1 className="fx-h1">{title}</h1>
        <p className="fx-lead">{lead}</p>
        <span className="fx-small">Last updated: {updated}</span>
      </header>
      <article className="fx-prose">
        {sections.map(section => (
          <section key={section.title} id={section.id}>
            <h2>{section.title}</h2>
            {(section.text || []).map(text => <p key={text}>{text}</p>)}
            {section.points && <ul>{section.points.map(point => <li key={point}>{point}</li>)}</ul>}
          </section>
        ))}
        <section>
          <h2>Questions</h2>
          <p>Write to <a href={`mailto:${EMAIL}`}>{EMAIL}</a> or <SupportLink message={helpMessage}>message us on WhatsApp</SupportLink> with your order number. FASTXHORIZON (PRIVATE) LIMITED.</p>
        </section>
      </article>
    </div>
  );
}
