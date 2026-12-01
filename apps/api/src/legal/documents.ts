import type { LegalBlock, LegalDocument, LegalDocumentId } from '@installment/api-types';

/**
 * The wording of Ejua's legal documents, served by GET /storefront/legal/:document.
 *
 * DRAFTS. Written from what the code does, checked file by file, so a lawyer
 * starts from an accurate description rather than a template. They are not
 * legal advice and have not been reviewed. Each document's `status` stays
 * `draft` — and the apps say so above the text — until a lawyer has checked it.
 *
 * To put a document in force: replace the wording with the reviewed text,
 * clear its entry in LEGAL_REVIEW_NOTES, set `status: 'in_force'` and an
 * `effective_date`, and change `version` and `updated`. documents.spec.ts
 * refuses `in_force` while review notes remain.
 *
 * Every figure below is the code's own: change the code and this together.
 * Spelling follows CONTRIBUTING.md ("instalment"); the spec checks it.
 */

const p = (text: string): LegalBlock => ({ kind: 'p', text });
const list = (...items: string[]): LegalBlock => ({ kind: 'list', items });

const UPDATED = '2026-12-01';
const VERSION = '2026-12-01-draft';
const CONTACT =
  'You can reach us using the contact details on the Help & support screen of the Ejua app.';

const privacy: LegalDocument = {
  document: 'privacy',
  title: 'Privacy policy',
  version: VERSION,
  status: 'draft',
  effective_date: null,
  updated: UPDATED,
  summary:
    'This explains what information Ejua keeps about shoppers and sellers, why, who else sees it, ' +
    'and what you can ask us to do with it. It covers the Ejua shop app, the Ejua Sell app and ' +
    'their websites.',
  sections: [
    {
      heading: 'Who we are',
      blocks: [
        p(
          'Ejua is an online marketplace in Ghana where shops sell to shoppers, who can pay in full ' +
            'or in instalments. Ejua is run by Nesisoft, in Accra. Nesisoft decides how the ' +
            'information described here is used.',
        ),
        p(CONTACT),
      ],
    },
    {
      heading: 'What we keep about shoppers',
      blocks: [
        list(
          'Your phone number, which is how you sign in, and the codes we text to it. We keep a code ' +
            'only in scrambled form, and only for five minutes.',
          'Your name and date of birth. You must be 18 or over to have an account.',
          'An email address, if you give us one.',
          'Your Ghana Card number and a photo of the front of the card, if you add them to pay in ' +
            'instalments.',
          'Your delivery addresses, including the name and phone number of whoever receives the ' +
            'order.',
          'Your Mobile Money number and network, if you add one or pay with one.',
          'For cards you pay with: the card type, bank, last four digits and expiry date, and a ' +
            'code from Paystack that lets us charge the card again. We never see or keep your full ' +
            'card number or security code: you type those on Paystack’s page, not ours.',
          'Your orders, baskets, saved items, reviews, return requests and payments.',
          'Your instalment plans: every instalment, payment attempt, late fee and refund.',
          'The result of every instalment application, with the information it was based on.',
          'Your employer, staff number, salary band, start date and any payroll consent, if a ' +
            'member of Ejua’s staff records them for you.',
          'The phone or browser you use for notifications: its notification address, its name and ' +
            'the app version.',
          'When you agreed to Ejua’s terms and to credit checks, and whether you asked for offers.',
        ),
      ],
    },
    {
      heading: 'What we keep about sellers',
      blocks: [
        list(
          'The shop phone number, which signs in with texted codes, and the email and password used ' +
            'to sign in. We keep a password only in a form that cannot be turned back into it.',
          'Your business name, registered name and, if you give them, its tax and registration ' +
            'numbers.',
          'Photos of the front and back of the owner’s Ghana Card, a photo of the shop and, if you ' +
            'add one, the business registration document. We keep documents we turned down, too.',
          'Your payout account: the Mobile Money or bank account number, the bank and the account ' +
            'name the bank confirms.',
          'Your shop’s public details: name, description, pictures, location and support contacts. ' +
            'Shoppers can see these.',
          'Your listings, orders, payouts, statements and returns.',
        ),
      ],
    },
    {
      heading: 'What we do not collect',
      blocks: [
        list(
          'Your location. The apps do not ask for it.',
          'Your contacts, photos or messages, other than the pictures you choose to upload.',
          'Selfies, fingerprints or other biometric data.',
          'Advertising or analytics trackers. The apps contain none.',
          'Information about you from credit bureaus, mobile networks or banks.',
        ),
      ],
    },
    {
      heading: 'Why we use it',
      blocks: [
        list(
          'To run your account, take your orders and deliver them.',
          'To take payments, collect instalments, pay sellers and handle refunds.',
          'To decide whether you can pay in instalments, and how much (see the next section).',
          'To send you texts and notifications about your orders and payments: reminders before a ' +
            'payment is taken, receipts, and notices when a payment is late.',
          'To prevent fraud, keep the money right, and keep the records the law asks of us.',
          'To send you offers, only if you ticked “Send me offers and deals”.',
        ),
      ],
    },
    {
      heading: 'How instalment decisions are made',
      blocks: [
        p(
          'When you choose to pay in instalments, Ejua’s system decides straight away whether to ' +
            'approve the order. It is a credit check, but it uses only what Ejua already knows: ' +
            'whether your Ghana Card is verified, how long you have had your account, your age, how ' +
            'you have paid Ejua before, what you already owe, how many plans you have open and, if ' +
            'recorded, your job. It does not look at credit bureaus, mobile network records or bank ' +
            'statements.',
        ),
        p(
          'Some applications go to a member of staff to decide. A Ghana Card is checked by a person ' +
            'looking at the photo you send.',
        ),
        p(
          'If you think a decision about you was wrong, contact us and a member of staff will look ' +
            'at how it was made.',
        ),
      ],
    },
    {
      heading: 'Who else sees it',
      blocks: [
        p('We share only what each of these needs to do its job for us:'),
        list(
          'Paystack, which processes payments and pays sellers. It receives your phone number, ' +
            'Mobile Money details, amounts and order or plan references. Paystack needs an email ' +
            'address for every payment; if you have not given us one, we give it a stand-in address ' +
            'made from your phone number, and receipts Paystack sends to it do not reach you.',
          'Hubtel or Arkesel, which send our text messages. They receive your phone number and the ' +
            'message.',
          'Expo, which delivers app notifications. It receives your phone’s notification address ' +
            'and the message.',
          'Cloudflare, which stores pictures and documents. Ghana Card photos and seller documents ' +
            'are stored privately; staff see them only through links that expire after two minutes.',
          'Supabase, Upstash and Render, which run our database, short-lived data such as sign-in ' +
            'codes, and our servers.',
          'Sentry, which receives reports of errors in our systems. A report can include details of ' +
            'the request that failed.',
        ),
        p(
          'Sellers see what they need to deliver your order: your name, phone number, delivery ' +
            'address and the items. For an order paid in instalments, the seller also sees the ' +
            'payment dates and whether payments are on time. Sellers do not see your Ghana Card, ' +
            'date of birth, email or credit information.',
        ),
        p(
          'Reviews you write are public, with your first name and the first letter of your last name.',
        ),
        p(
          'We do not share your information with your employer, credit bureaus or the National ' +
            'Identification Authority. We may share it where the law requires us to.',
        ),
      ],
    },
    {
      heading: 'Where it is stored',
      blocks: [
        p(
          'Our servers and the services above are outside Ghana, mainly in the European Union. Your ' +
            'information is sent to them over encrypted connections.',
        ),
      ],
    },
    {
      heading: 'How long we keep it',
      blocks: [
        p(
          'We keep your account, orders, payments and plans while your account is open, and ' +
            'afterwards for as long as the law requires us to keep financial records. Sign-in codes ' +
            'are kept for five minutes.',
        ),
      ],
    },
    {
      heading: 'How we protect it',
      blocks: [
        list(
          'Every connection to Ejua is encrypted.',
          'Passwords and sign-in codes are never stored as they were typed.',
          'Ghana Card photos and seller documents are private files, not public links.',
          'Staff see only what their role needs, and a staff account can require a code from an ' +
            'authenticator app as well as a password.',
          'Card numbers never reach Ejua.',
        ),
      ],
    },
    {
      heading: 'Your choices and rights',
      blocks: [
        list(
          'See your information: your details, plans, statements and receipts are in the app.',
          'Correct it: change your addresses in the app, or contact us to correct anything else.',
          'Stop offers: contact us. Texts about your orders and payments are part of the service.',
          'Ask for a copy of your information, ask us to stop using it, or ask us to delete it. ' +
            'Some records, such as payments and plans, we must keep by law. Without your consent ' +
            'to credit checks we cannot offer you instalments.',
        ),
        p(
          'If you are unhappy with how we handle your information, contact us first. You can also ' +
            'complain to the Data Protection Commission of Ghana.',
        ),
      ],
    },
    {
      heading: 'Changes to this policy',
      blocks: [
        p(
          'When this policy changes, the date at the top changes with it. The version in the app is ' +
            'always the current one.',
        ),
      ],
    },
  ],
};

const shopperTerms: LegalDocument = {
  document: 'shopper-terms',
  title: 'Terms for shoppers',
  version: VERSION,
  status: 'draft',
  effective_date: null,
  updated: UPDATED,
  summary:
    'These are the terms for using Ejua to shop, and for paying in instalments. Shops on Ejua sell ' +
    'their own goods; Ejua runs the marketplace, takes the payments and offers the instalment ' +
    'plans. The privacy policy explains what we do with your information.',
  sections: [
    {
      heading: 'Your account',
      blocks: [
        list(
          'You must be 18 or over.',
          'Your account belongs to your phone number. You sign in with a code we text to it, so ' +
            'keep your phone and SIM safe, and never share a code. Ejua will never ask for a code or ' +
            'your Ghana Card by text or on a call.',
          'We may suspend an account that we believe is being used for fraud, or that owes money ' +
            'Ejua has had to recover.',
        ),
      ],
    },
    {
      heading: 'Buying',
      blocks: [
        list(
          'Prices are in Ghana cedis and are set by each shop. Checkout shows the delivery fee and ' +
            'the total before you pay.',
          'Each shop delivers its own orders, by courier or for pickup at a hub, and marks them ' +
            'delivered.',
          'You can cancel an order until it is paid for or approved. After that, see “Returns and ' +
            'refunds”.',
          'Payments are made through Paystack, by Mobile Money or card.',
        ),
      ],
    },
    {
      heading: 'Paying in instalments',
      blocks: [
        p(
          'Some products can be paid for in instalments. Checkout shows the plan before you agree ' +
            'to it: the deposit, the number of instalments, every date and amount, any interest and ' +
            'fees, the grace period and any late fee. Those terms are fixed when you apply and do not ' +
            'change afterwards. Delivery is part of the amount you pay off.',
        ),
        p(
          'Ejua decides whether to approve each instalment order, at checkout. How it decides is in ' +
            'the privacy policy. Among other things, you need a verified Ghana Card, and an account ' +
            'that has been open for a while. New shoppers start with a lower limit. We tell you the ' +
            'outcome; the app does not show the reasons for it. Some orders go to a member of staff ' +
            'to decide.',
        ),
        p('You pay the deposit at checkout.'),
      ],
    },
    {
      heading: 'How instalments are paid',
      blocks: [
        list(
          'Automatic payment is on when a plan starts. On each due date we charge your saved card if ' +
            'you have one, or send a prompt to your Mobile Money wallet for you to approve. If the ' +
            'card is declined, the next try uses Mobile Money.',
          'We text you the evening before a payment is due, so you can keep your wallet funded.',
          'You can turn automatic payment off for a plan. You still owe each instalment on its date, ' +
            'and can pay it from My instalments.',
          'You can pay an instalment before its date. Paying early does not reduce the interest or ' +
            'fees on the plan.',
          'If a payment fails, we may try again about 4 hours later and again a day later, then text ' +
            'you a link to pay.',
        ),
      ],
    },
    {
      heading: 'If you miss a payment',
      blocks: [
        list(
          'Your plan’s grace period gives you time to pay after the due date without a late fee.',
          'After the grace period, the late fee set out in your plan’s terms may be added, and the ' +
            'amount due includes it.',
          'We will send reminders. If the debt stays unpaid, Ejua’s staff may contact you, and we may ' +
            'pass the debt on for legal recovery.',
          'While a payment is overdue, or after a plan goes into default, you may not be able to buy ' +
            'in instalments. A plan in default stops you from using instalments again for at least ' +
            '12 months.',
          'A plan in default does not cancel what you owe.',
        ),
      ],
    },
    {
      heading: 'Returns and refunds',
      blocks: [
        list(
          'An order paid in full can be returned from its page while it is on its way, or within 7 ' +
            'days of delivery unless the order says otherwise. You return the whole order.',
          'The shop decides whether to accept a return. If it refuses, it must say why.',
          'If a return is accepted, you are refunded the full amount you paid, including delivery, ' +
            'the way you paid.',
          'Orders paid in instalments cannot be returned in the app. Contact us about one.',
        ),
      ],
    },
    {
      heading: 'Reviews',
      blocks: [
        p(
          'You can review what you bought. Reviews are public, with your first name and the first ' +
            'letter of your last name. Keep them honest and about the product; we may remove reviews ' +
            'that are not.',
        ),
      ],
    },
    {
      heading: 'The shops and Ejua',
      blocks: [
        p(
          'Each shop is responsible for what it sells, its listings and its deliveries. Ejua checks ' +
            'the owner and premises of every new shop before it can sell, and can remove listings ' +
            'and close shops that break our rules.',
        ),
      ],
    },
    {
      heading: 'Changes and contact',
      blocks: [
        p(
          'When these terms change, the date at the top changes with it. Changes do not alter a plan ' +
            'you have already agreed to. These terms are governed by the laws of Ghana.',
        ),
        p(CONTACT),
      ],
    },
  ],
};

const sellerTerms: LegalDocument = {
  document: 'seller-terms',
  title: 'Terms for sellers',
  version: VERSION,
  status: 'draft',
  effective_date: null,
  updated: UPDATED,
  summary:
    'These are the terms for selling on Ejua: opening a shop, the fees, when you are paid, returns, ' +
    'and what happens when a shopper does not pay. The privacy policy explains what we do with ' +
    'your information and your customers’.',
  sections: [
    {
      heading: 'Opening a shop',
      blocks: [
        list(
          'You sign up with the shop’s phone number and your business details.',
          'Before your shop goes live, Ejua reviews photos of the front and back of the owner’s ' +
            'Ghana Card and a photo of the shop. Until then your shop stays private.',
          'Ejua can suspend a shop, take down a listing (with a reason) or close a shop that breaks ' +
            'these terms. A listing Ejua has taken down cannot be put back by the shop.',
        ),
      ],
    },
    {
      heading: 'Listing and delivering',
      blocks: [
        list(
          'You sell your own goods, at your own prices, in Ghana cedis. Listings must be accurate.',
          'You deliver each order, by courier or for pickup at a hub, and mark it delivered. ' +
            'Delivery fees come from Ejua’s rate card, the same for every shop.',
          'For an instalment order, Ejua tells you when to pack it.',
        ),
      ],
    },
    {
      heading: 'Fees',
      blocks: [
        p(
          'Orders paid in full: a commission of 5% of the goods, not the delivery fee, unless Ejua ' +
            'has agreed a different rate with you.',
        ),
        p(
          'Orders paid in instalments carry no commission. Instead Ejua takes a fee and holds back a ' +
            'reserve from the order, depending on the type of plan, unless Ejua has agreed different ' +
            'rates with you:',
        ),
        list(
          'Buy now, pay later: a 4% fee and a 5% reserve.',
          'Layaway: a 3% fee and a 2% reserve.',
          'Hybrid: a 4% fee and a 7% reserve.',
          'Rent to own: a 5% fee and a 12% reserve.',
        ),
        p('The rates in force when an order’s plan starts apply to that order for its whole life.'),
      ],
    },
    {
      heading: 'When you are paid',
      blocks: [
        list(
          'Orders paid in full: credited to your balance when the shopper pays.',
          'Buy now, pay later and rent to own: the whole order, less the fee and reserve, when the ' +
            'plan is approved.',
          'Hybrid: 40% when the shopper pays the deposit, the rest when the plan is paid off.',
          'Layaway: when the plan is paid off.',
          'Payouts run every morning at 6am, by Paystack, to your Mobile Money or bank account, once ' +
            'your balance is at least GHS 100.',
          'When you change your payout account, we confirm it with a code to the shop phone and ' +
            'hold payouts for 24 hours.',
        ),
      ],
    },
    {
      heading: 'The reserve',
      blocks: [
        p(
          'The reserve covers losses on the order and is paid to you later: 14 days after the plan ' +
            'is paid off for buy now, pay later and hybrid; 7 days after delivery for layaway; and in ' +
            'monthly parts over 12 months for rent to own.',
        ),
      ],
    },
    {
      heading: 'When a shopper does not pay',
      blocks: [
        list(
          'A late payment alone takes nothing from you.',
          'If a plan goes into default, its reserve covers the loss first.',
          'Beyond the reserve, Ejua carries the loss for buy now, pay later, layaway and rent to own. ' +
            'For hybrid plans, the rest of the loss comes from your balance.',
        ),
      ],
    },
    {
      heading: 'Returns',
      blocks: [
        list(
          'Shoppers can ask to return an order paid in full, while it is on its way or within 7 days ' +
            'of delivery.',
          'You decide each request. If you refuse one, you must give a reason.',
          'If you accept, the shopper is refunded the full order, including delivery. The refund ' +
            'comes from your balance, and the commission on it is returned to you.',
        ),
      ],
    },
    {
      heading: 'If your balance goes negative',
      blocks: [
        p(
          'Refunds can take your balance below zero. A negative balance is taken from your future ' +
            'payouts. If you stop selling on Ejua while you owe money, you must repay it.',
        ),
      ],
    },
    {
      heading: 'Your customers’ information',
      blocks: [
        p(
          'For each order you see the shopper’s name, phone number and delivery address, and for an ' +
            'instalment order its payment dates and whether payments are on time. Use them only to ' +
            'fulfil and support that order. Do not use them for marketing, and do not share them.',
        ),
      ],
    },
    {
      heading: 'Changes and contact',
      blocks: [
        p(
          'When these terms change, the date at the top changes with it. These terms are governed by ' +
            'the laws of Ghana.',
        ),
        p(CONTACT),
      ],
    },
  ],
};

export const LEGAL_TEXT: Record<LegalDocumentId, LegalDocument> = {
  privacy,
  'shopper-terms': shopperTerms,
  'seller-terms': sellerTerms,
};

/**
 * The served ids, from the wording itself. Not `LEGAL_DOCUMENTS` from
 * api-types: that package ships TypeScript source, so the compiled API can
 * import only its types (see eslint.config.mjs). documents.spec.ts checks the
 * two lists agree.
 */
export const LEGAL_DOCUMENT_IDS = Object.keys(LEGAL_TEXT) as LegalDocumentId[];

/**
 * What a lawyer must settle before each document can be in force. Kept here,
 * beside the wording, and never served. documents.spec.ts refuses
 * `status: 'in_force'` while a document still has notes.
 */
export const LEGAL_REVIEW_NOTES: Record<LegalDocumentId, readonly string[]> = {
  privacy: [
    'Name the legal entity in full (company name, registration number, registered address) and give a postal address and email for data requests.',
    'Add the Data Protection Commission registration number once registered (Data Protection Act, 2012 (Act 843)).',
    'Confirm what Act 843 requires for storing data outside Ghana: Render runs in Frankfurt; confirm the Supabase, Upstash and Cloudflare regions.',
    'Set real retention periods. Nothing deletes data today: not notifications, audit records, payment provider payloads or stored files.',
    'Requests for a copy, correction, objection or deletion have no tooling and would be handled by hand; deletion conflicts with append-only audit and credit records.',
    'Decide what "a member of staff will look at how it was made" means: a declined application cannot be re-decided in the system.',
    'Consent: signup records data-processing and credit-check consent from the "By continuing you agree" line, with no tick box, and nothing records which version was agreed to. Scoring does not check the credit-check consent.',
    'Cards are saved for reuse automatically after any card payment Paystack marks reusable; there is no opt-in, and no screen to remove a card.',
    'Staff opening a Ghana Card photo is not recorded in the audit log; Ghana Card numbers are stored in plain text in audit records.',
    'Register ejua.gh with a null MX before publishing: Paystack emails receipts to stand-in addresses on customers.ejua.gh, which is unregistered.',
    'Sentry is only used when SENTRY_DSN is set, and nothing strips personal data from its reports.',
  ],
  'shopper-terms': [
    'Name the legal entity and give an address for notices.',
    'Confirm whether offering instalment plans needs a Bank of Ghana licence or other authorisation, and add any required credit disclosures (for example a total cost of credit).',
    'Decide when ownership of goods passes for each plan type (buy now pay later, hybrid, layaway, rent to own). The code does not model ownership or repossession, and layaway goods can be packed before they are paid for.',
    'Accounts must be 30 days old before an instalment is approved (gate.phone_age); the draft says only "open for a while". Decide whether to state it, or change it for the pilot.',
    'Late fees as wired stop growing once an instalment enters collections, which happens the morning after the grace period ends, so in practice about one week of fee accrues. Settle the policy, then state it.',
    'Plans in default keep being charged automatically for their remaining instalments; decide whether that is intended before describing default.',
    'Counter-offers are scored but a shopper cannot accept one in the app.',
    'Add limitation of liability, dispute resolution and consumer-protection wording.',
  ],
  'seller-terms': [
    'Name the legal entity, and the seller agreement this replaces or supplements for sellers with negotiated rates.',
    'The seller app does not show support contacts; give sellers a contact route in this document.',
    'Layaway orders are not held back until paid off: sellers are told to pack on approval. Settle layaway delivery before offering it.',
    'A return request still open when the return window closes can no longer be approved; decide what the terms promise.',
    'Add limitation of liability, prohibited goods, tax responsibilities and dispute resolution.',
  ],
};
