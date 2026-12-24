/**
 * Seller agreements, version 1.0. They describe what the website really does;
 * change the rule in code and the text together. The owner decided the rules
 * on 2026-12-21. No lawyer has reviewed them, so legallyReviewed stays false
 * until a Super Admin ticks it.
 */
const VERSION = '1.0';
const RETURN_DAYS = 7;
const DISPATCH_DAYS = 3;
const REFUND_WORKING_DAYS = 3;
const COUNTERFEIT_STEPS = Object.freeze({ warning: 3, lastWarning: 5, suspension: 7 });

const TEXTS = [
  ['seller_agreement', 'Seller Agreement', `This is the agreement between you (the seller) and FASTXHORIZON (PRIVATE) LIMITED (FASTXHORIZON, we). You accept it by ticking it in your seller application.

1. Your account
- You must be at least 18 and give your real name, CNIC and mobile number.
- Your seller account is created when you send your application. You can add your business, store and document details afterwards.
- You can list products only after we have verified your identity, documents, business and store details.
- Your bank account is needed only for withdrawing money. You can add it at any time.
- One person or business may have one seller account. Do not lend or sell it.

2. What you must do
- Sell only products that you own or are allowed to sell, and that match your photos and description.
- Hand every order to the courier as soon as you can, and within ${DISPATCH_DAYS} days at the latest.
- Keep your prices and stock correct.
- Answer customers and our team honestly and politely.
- Do not ask customers to pay you or order from you outside FASTXHORIZON.

3. What we do
- We show your products, take the order and the payment, and pay you your share.
- We check applications and products, and we decide return and refund cases after looking at the proof from both sides.

4. Fake products
Selling a copy as a real product is the most serious breach. See the Prohibited Products Policy.

5. If the rules are broken
We may remove a product, hold the money of an order that is in dispute, or restrict or suspend a store. We tell you the reason in your seller account, and you can reply through Seller Support.

6. Leaving
You can stop selling at any time by writing to Seller Support. Orders already placed must be completed, and money you have earned is paid after the return time has ended.

7. Changes
If an agreement changes, its version number changes and the new text is shown in your seller application.`],

  ['marketplace_terms', 'Marketplace Terms and Conditions', `1. Who sells
Each product shows who sells it: the FASTXHORIZON Official Store or an independent seller. The seller is responsible for the product and its description.

2. Orders and prices
- An order can contain products of several sellers. Each seller sends their own parcel.
- The customer pays the price shown at checkout, with delivery and tax.
- An order can be cancelled if a product is not available or its price was clearly a mistake. Money already paid is then returned.

3. Fair use
- No fake orders, fake reviews, false reports or copied photos.
- No contact with customers for anything except their order. Customer details must not be saved for marketing or shared.
- Do not use the name or logo of FASTXHORIZON, or of another brand, as your own.

4. Decisions
When a customer and a seller disagree, both send their proof through the website and FASTXHORIZON decides.`],

  ['privacy_policy', 'Privacy Policy', `1. What we collect from sellers
Name, CNIC number and photos, date of birth, mobile number, email, address, business and store details, documents and bank account.

2. Why
To check who you are, prevent fraud, send you orders, pay you and answer you.

3. How it is kept
- Your CNIC number, bank account number and IBAN are stored encrypted.
- Your documents are stored privately and are never shown on your store.
- Only authorised FASTXHORIZON staff can open them.

4. What others see
Customers see your store name, logo, description, badge, products and reviews. They do not see your CNIC, bank account or documents.

5. Sharing
We share only what is needed to deliver an order or make a payment, or what the law requires us to give. We do not sell your data.

6. Customer data
You receive a customer's name, phone and address only to deliver the order. You must not use them for anything else.

7. Your data
Write to Seller Support to correct your data or ask for deletion. Records of orders and payments, and of accounts suspended for fake products, are kept.`],

  ['commission_policy', 'Commission Policy', `1. The rate
FASTXHORIZON keeps 10% of the price the customer paid for the product. Example: a product sold for Rs 1,000 gives Rs 100 commission and Rs 900 for you.

2. No other fees
Registration, listing, store and withdrawal are free.

3. When it is charged
Commission is taken only when an order is delivered. A cancelled order has no commission.

4. Refunds
If a customer is refunded, the commission on the refunded amount is returned to you.

5. Changes
The rate is saved with each order. If it ever changes, orders already placed keep their old rate.`],

  ['listing_policy', 'Product Listing Policy', `1. When you can list
After your seller account has been verified. Our team also checks each new product before customers can see it.

2. Photos
Use clear photos of the real product. No other website's logo or watermark, and no phone numbers or links.

3. Description
Write the correct material, size, colour, brand and condition. Say clearly what is in the packet. Do not promise anything that is not true.

4. Price and stock
Show the real price. Do not raise the old price to make a discount look bigger. Set the stock to zero when a product is finished.

5. Brands
Use a brand name only if the product is really from that brand. We may ask for the purchase invoice or the brand's permission.

6. Removal
We may ask for a change or remove a product that breaks these rules, and we tell you why.`],

  ['prohibited_products', 'Prohibited Products Policy', `1. Never allowed
- Fake, copied or replica products sold as real, or using a brand's name or logo without permission.
- Stolen goods.
- Weapons, ammunition and explosives.
- Narcotics, alcohol, tobacco and vapes.
- Prescription medicines, and any product that promises to cure an illness.
- Adult products.
- Anything that spreads hatred or insults a religion.
- Expired or unsafe products, live animals, and anything the law of Pakistan does not allow to be sold.

2. Reports of fake products
Customers can report a product as fake. Our team checks every report with the proof from both sides. Only reports that we confirm are counted:
- ${COUNTERFEIT_STEPS.warning} confirmed reports: warning.
- ${COUNTERFEIT_STEPS.lastWarning} confirmed reports: last warning.
- ${COUNTERFEIT_STEPS.suspension} confirmed reports: your account is suspended, and your CNIC and business cannot be used for another seller account.

3. What happens to the product
A product confirmed as fake is removed, and the customer is refunded at the seller's cost.

4. False reports
Reports made to harm a seller are rejected and are not counted.`],

  ['return_refund_policy', 'Return and Refund Policy', `1. Time
A customer can ask for a return or exchange within ${RETURN_DAYS} days of delivery. After that the request is closed.

2. Damaged, wrong or not as described
The customer sends the order number, a short description and clear photos. If the problem is confirmed, the product is returned and the customer is refunded.

3. The product is fine
If the product is correct but the customer wants another size, colour or product, only an exchange is possible. It must come back exactly as it was sent: unused, with its tags and packing.

4. Wrong reports
If the report was not true, there is no return or refund. If such a product has already come back to us in its original condition, its price is added to the customer's FXH Wallet.

5. Delivery cost of a return
The side that made the mistake pays: the seller for a damaged, wrong or wrongly described product, the customer in every other case.

6. Refund time
We check the returned product first. The refund is added to the customer's FXH Wallet within ${REFUND_WORKING_DAYS} working days after the check. A customer who checked out without an account is paid back to the payment account.

7. Not returnable
Used, washed or altered products, opened beauty and personal care products, and products made specially for the customer, unless they arrived damaged or wrong.

8. For sellers
Answer a return request with your proof. The refunded amount is taken from your earnings and its commission is returned to you. Your own store rules cannot give customers fewer rights than this policy.`],

  ['settlement_policy', 'Settlement Policy', `1. When you are paid
Your money becomes available ${RETURN_DAYS} days after the order is delivered, when the time for returns has ended, provided we have received the customer's payment. For Cash on Delivery this means after the courier has given us the cash.

2. Open returns
If a return is open, the money of that order waits until the return is decided.

3. Withdrawal
Add a bank account in your own name or your business name with its proof. When it is verified you can withdraw your available balance. We record the bank reference of every payment.

4. Changing your account
A new bank account must be verified before money is sent to it.

5. Your statement
Sales, commission, refunds and withdrawals are shown in Finance in your seller account. Tell Seller Support if something looks wrong.

6. Suspended accounts
Withdrawals stop while an account is suspended. Refunds owed to customers are taken from the balance first.`],

  ['tax_obligations', 'Tax Obligations Acknowledgement', `1. Your own taxes
You are responsible for your own income tax, sales tax and returns to the tax authorities.

2. NTN
A registered business must give its correct NTN, and its sales tax number if it has one. A seller who is not registered confirms that in the application. Tell us when you register.

3. Deductions
If the law requires us to deduct tax from your payment, we deduct it and show it in your statement.

4. True information
You confirm that the tax information you give is correct. FASTXHORIZON does not give tax advice.`],
];

const POLICIES = TEXTS.map(([key, title, body]) => ({ key, title, version: VERSION, body, legallyReviewed: false }));

module.exports = { POLICIES, RETURN_DAYS, DISPATCH_DAYS, REFUND_WORKING_DAYS, COUNTERFEIT_STEPS };
