import React from 'react';
import PolicyPage from '../components/PolicyPage';

// Keep these rules the same as backend/services/marketplace/policies.js.
const sections = [
  {
    title: 'Delivery',
    points: [
      'We deliver across Pakistan.',
      'The delivery charge and tax are shown before you place the order. Delivery costs less when you pay online than with Cash on Delivery.',
      'Independent sellers must hand your parcel to the courier within 3 days. The delivery time after that depends on the courier and your city.',
      'If an order has products of several sellers, they arrive in separate parcels.',
    ],
  },
  {
    title: 'When you can return or exchange',
    id: 'returns',
    text: ['Ask within 7 days of delivery. After 7 days the request is closed. Please do not send anything back before we have confirmed your request.'],
  },
  {
    title: 'Damaged, wrong or not as described',
    points: [
      'Send your order number, a short description and clear photos.',
      'This also covers clothing whose colour runs or fades, if it has not been washed.',
      'If the problem is confirmed, you return the product and get a refund.',
    ],
  },
  {
    title: 'The product is fine, but you want another one',
    points: [
      'Only an exchange is possible, for example for another size or colour.',
      'The product must come back exactly as we sent it: unused, with its tags and packing.',
    ],
  },
  {
    title: 'If the report was not correct',
    text: ['There is no return or refund. If the product has already come back to us in its original condition, its price is added to your FXH Wallet.'],
  },
  {
    title: 'Who pays the courier',
    text: ['The side that made the mistake pays. For a damaged, wrong or wrongly described product that is us or the seller. In every other case it is the customer.'],
  },
  {
    title: 'Refund time',
    text: ['We check the returned product first. Your refund is added to your FXH Wallet within 3 working days after the check. If a paid order is cancelled, its money goes to your FXH Wallet straight away.'],
  },
  {
    title: 'FXH Wallet',
    text: ['The FXH Wallet is in your account. Refunds go into it, and you can top it up yourself by bank or mobile wallet transfer. Use its balance to pay for any order, in full or in part. If that order is cancelled, the money goes back to the wallet.'],
  },
  {
    title: 'What cannot be returned',
    text: ['Used, washed or altered products, opened beauty and personal care products, and products made specially for you (such as a custom mug), unless they arrived damaged or wrong.'],
  },
  {
    title: 'How to ask',
    points: [
      'Product from an independent seller: open your account, find the order under “My orders” and choose “Sellers and returns”.',
      'Product from the FASTXHORIZON Official Store: message us with your order number and photos.',
    ],
  },
];

export default function ShippingReturns() {
  return (
    <PolicyPage
      eyebrow="Shipping & Returns"
      title="Shipping, returns and refunds"
      lead="7 days to return or exchange, and a refund within 3 working days after we have checked the product."
      updated="21 December 2026"
      sections={sections}
      helpMessage="Assalam o Alaikum, I need help with a return or exchange."
    />
  );
}
