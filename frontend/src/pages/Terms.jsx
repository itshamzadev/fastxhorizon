import React from 'react';
import PolicyPage from '../components/PolicyPage';

const sections = [
  {
    title: 'Who sells',
    text: ['Each product shows who sells it: the FASTXHORIZON Official Store or an independent seller. An independent seller is responsible for the product and its description. We check sellers and their products, and we help you if something goes wrong.'],
  },
  {
    title: 'Your account',
    points: [
      'You need an account to order. Give your correct name, phone number and address.',
      'Keep your password to yourself, and tell us if someone else has used your account.',
    ],
  },
  {
    title: 'Orders and prices',
    points: [
      'The full amount, with delivery and tax, is shown before you place the order.',
      'We may cancel an order if a product is not available or its price was clearly a mistake. Money you have already paid is then returned in full.',
    ],
  },
  {
    title: 'Payment',
    points: [
      'You can use the payment options shown at checkout.',
      'For a bank or mobile wallet transfer, your order waits until our team has confirmed that the money arrived. Do not send a false transaction ID or receipt.',
      'Never send money for a FASTXHORIZON order to an account that is not shown at checkout.',
    ],
  },
  {
    title: 'FXH Wallet',
    text: ['Refunds are added to your FXH Wallet. You can also top it up by bank or mobile wallet transfer; a top-up is added once our team has confirmed that the money arrived. The balance is for paying orders on this website. It is not paid out as cash and cannot be transferred to another customer.'],
  },
  {
    title: 'Returns and refunds',
    text: ['You have 7 days after delivery to ask for a return or exchange. The full rules are on the Shipping & Returns page.'],
  },
  {
    title: 'Fake products',
    text: ['Selling a copy as a real product is not allowed. You can report such a product on its page. We check every report, and a seller with 7 confirmed reports is suspended together with their CNIC and business.'],
  },
  {
    title: 'Fair use',
    points: [
      'No fake orders, fake reviews or false reports.',
      'Do not share phone numbers, emails, links or social media in a store chat. Such messages are not sent, and we may close the chat.',
      'Do not copy our photos or texts for your own business.',
      'We may block an account that is misused.',
    ],
  },
  {
    title: 'Changes',
    text: ['If these terms change, the new text and its date are shown here. An order keeps the terms that applied when you placed it.'],
  },
];

export default function Terms() {
  return (
    <PolicyPage
      eyebrow="Terms of Service"
      title="Terms of Service"
      lead="The rules for shopping on FASTXHORIZON, in plain words. By placing an order you accept them."
      updated="21 December 2026"
      sections={sections}
      helpMessage="Assalam o Alaikum, I have a question about your terms."
    />
  );
}
