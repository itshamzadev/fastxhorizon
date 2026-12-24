import React from 'react';
import PolicyPage from '../components/PolicyPage';

const sections = [
  {
    title: 'What we collect',
    points: [
      'Your name, email, phone number and delivery addresses.',
      'Your orders, returns, reviews, wallet entries and messages to us.',
      'The transaction ID, sender account name and (if you add one) the receipt you send for a bank or mobile wallet payment.',
      'Your chat messages with stores. Our staff can read them to keep the chat safe and to settle complaints.',
      'Pictures you upload, for example for a custom mug.',
      'From sellers also their CNIC, documents, business details and bank account.',
    ],
  },
  {
    title: 'Why we need it',
    text: ['To deliver your orders, confirm payments, answer you, handle returns and prevent fraud. We send offers only if you signed up for them, and each of those emails has an unsubscribe link.'],
  },
  {
    title: 'How it is kept',
    points: [
      'Your password is stored only in a scrambled form (hashed) that we cannot read.',
      'The CNIC and bank account numbers of sellers are stored encrypted.',
      'Payment receipts and seller documents are private. Only authorised staff can open them.',
    ],
  },
  {
    title: 'Who receives it',
    points: [
      'The courier, and the independent seller of your product: your name, phone number and address, to deliver the order.',
      'Companies that run our website and send our emails, as far as they need it for that work.',
      'Authorities, if the law requires it.',
    ],
  },
  {
    title: 'We do not sell your data',
    text: ['We never sell or rent your personal details.'],
  },
  {
    title: 'Advertising tools',
    text: ['We may use tools of Meta and TikTok to see which ads lead to visits and orders. The Meta tool starts only after you agree in the notice on our website.'],
  },
  {
    title: 'Your choices',
    points: [
      'You can change your saved addresses in your account.',
      'Write to us to see, correct or delete your data. We first check that the request is really from you, and answer within 30 days.',
      'Records of orders and payments are kept for our accounts.',
    ],
  },
];

export default function Privacy() {
  return (
    <PolicyPage
      eyebrow="Privacy Policy"
      title="Privacy Policy"
      lead="What we know about you, why we need it and what you can do about it."
      updated="21 December 2026"
      sections={sections}
      helpMessage="Assalam o Alaikum, I have a question about my data."
    />
  );
}
