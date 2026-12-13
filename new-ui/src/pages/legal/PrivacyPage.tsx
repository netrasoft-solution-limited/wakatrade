import { COMPANY, CONTACT_EMAIL } from '../../data/company';
import { LegalPage } from './LegalPage';

const mail = <a href={`mailto:${CONTACT_EMAIL}`} className="underline">{CONTACT_EMAIL}</a>;

/**
 * Privacy policy. Describes what the platform actually collects and who it shares
 * it with; update it in the same change as any new data use or service provider.
 */
export function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy policy"
      intro={<>
          <p>WakaTrade is a marketplace where you buy from independent Nigerian sellers on WhatsApp or on this website. It is run by {COMPANY} (“WakaTrade”, “we”), which is responsible for your personal data under the Nigeria Data Protection Act 2023.</p>
          <p>This policy explains what we collect, why, who we share it with, and the choices you have. If anything is unclear, email {mail}.</p>
        </>}
      sections={[
      {
        id: 'collect',
        heading: 'What we collect',
        body: <>
            <p><strong>If you shop with us:</strong></p>
            <ul>
              <li>Your name and email address (you sign in with a code sent to it), and the phone number you give for delivery.</li>
              <li>Delivery details you enter at checkout: state, area, street address and instructions.</li>
              <li>Your orders, what you bought, from whom, and their payment, delivery and refund status.</li>
              <li>Messages you send to sellers through WakaTrade, and reviews you write.</li>
              <li>Messages you send to the WakaTrade WhatsApp number, including to our shopping assistant.</li>
            </ul>
            <p><strong>If you sell with us:</strong> your name, email and phone; your business name, address, what you sell and CAC number if you give it; your payout bank account and the account name the bank confirms; your team members’ names and emails; your listings and photos; and your orders, customers’ order details, earnings and support conversations.</p>
            <p><strong>From every visitor:</strong> technical details needed to keep accounts secure, such as your IP address and browser type when you sign in. We don’t collect your card details: payments are made on Paystack’s secure page and we only receive the result.</p>
          </>
      },
      {
        id: 'use',
        heading: 'How we use it',
        body: <ul>
            <li><strong>To run your orders:</strong> take payment, pass your order and delivery details to the seller, send order updates, and process refunds. We rely on this being necessary for our contract with you.</li>
            <li><strong>To keep accounts secure:</strong> sign-in codes, fraud and abuse checks, and limits on repeated attempts (our legitimate interest in a safe marketplace).</li>
            <li><strong>To give you support</strong> when you contact us or ask for a person on WhatsApp.</li>
            <li><strong>To meet legal duties,</strong> for example keeping financial records.</li>
            <li><strong>To verify sellers</strong> before they can sell, and to pay them.</li>
          </ul>
      },
      {
        id: 'sellers',
        heading: 'What sellers see',
        body: <p>When you order, the seller sees what you bought and the name and delivery address you entered. They see your phone number once they accept the order, so they can deliver. Messages between you and a seller go through WakaTrade, so neither side sees the other’s phone number in the chat. Each seller is responsible for using your details only to fulfil your order.</p>
      },
      {
        id: 'share',
        heading: 'Who we share it with',
        body: <>
            <p>We don’t sell your personal data. We share it only with service providers who help us run WakaTrade, and only what each one needs:</p>
            <ul>
              <li><strong>Paystack</strong>: payments and refunds, and confirming sellers’ bank account names.</li>
              <li><strong>Meta (WhatsApp)</strong>: messages you exchange with the WakaTrade number.</li>
              <li><strong>Anthropic</strong>: when our WhatsApp assistant is switched on, your messages to it are processed by Anthropic’s AI to write replies.</li>
              <li><strong>Resend</strong>: sending emails such as sign-in codes and order notices.</li>
              <li><strong>Publitio</strong>: storing product photos uploaded by sellers.</li>
              <li><strong>Render, Vercel and Neon</strong>: hosting our website, servers and database.</li>
            </ul>
            <p>We may also share information when the law requires it, or to protect our users or WakaTrade from fraud or harm.</p>
          </>
      },
      {
        id: 'abroad',
        heading: 'Data stored outside Nigeria',
        body: <p>Some of these providers store or process data outside Nigeria, including in the European Union and the United States. We use providers that protect personal data with appropriate safeguards, as the Nigeria Data Protection Act requires for transfers abroad.</p>
      },
      {
        id: 'keep',
        heading: 'How long we keep it',
        body: <ul>
            <li>Order, payment and refund records: as long as Nigerian tax and accounting law requires.</li>
            <li>Your account and saved details: while your account is active. Ask us to delete your account at any time (see below).</li>
            <li>Seller photos that aren’t used in any listing or order are deleted automatically after about a day.</li>
            <li>Sign-in sessions end after 30 days for shoppers and 12 hours for seller and staff accounts.</li>
          </ul>
      },
      {
        id: 'rights',
        heading: 'Your rights',
        body: <>
            <p>You can ask us to give you a copy of your personal data, correct it, delete it, or stop using it for a particular purpose. You can also object to how we use it, or withdraw consent you gave. Email {mail} from the email address on your account, and we’ll respond as quickly as we can and within the time the law allows.</p>
            <p>Some records, such as completed orders and payments, we must keep for legal reasons even if you close your account; we’ll tell you if that applies.</p>
            <p>You can stop WhatsApp order updates for future orders by unticking the option at checkout. If you’re unhappy with how we handle your data, you can complain to the Nigeria Data Protection Commission.</p>
          </>
      },
      {
        id: 'cookies',
        heading: 'Cookies',
        body: <p>We use two small cookies that the site needs to work: one keeps you signed in, and one remembers your cart before you sign in. We don’t use advertising or tracking cookies.</p>
      },
      {
        id: 'security',
        heading: 'Security',
        body: <p>We protect your data with encrypted connections, sign-in codes, limits on repeated attempts, and access only for staff who need it; staff actions on accounts and money are logged. No system is perfectly secure, so please keep your email account and sign-in codes to yourself. If we learn of a breach that puts you at risk, we’ll tell you and the regulator as the law requires.</p>
      },
      {
        id: 'children',
        heading: 'Children',
        body: <p>WakaTrade is for people aged 18 and over. We don’t knowingly collect data from children.</p>
      },
      {
        id: 'changes',
        heading: 'Changes to this policy',
        body: <p>If we change this policy, we’ll update the date at the top. For important changes we’ll also tell you on the site or by message.</p>
      }]
      } />);

}
