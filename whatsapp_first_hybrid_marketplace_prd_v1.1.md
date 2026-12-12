# WakaTrade --- WhatsApp-First Hybrid Marketplace

## Product Requirements Document (PRD) --- Version 1.1

**Working product name:** WakaTrade (subject to brand decision, §25)\
**Document status:** Draft for product and engineering review\
**Product type:** Nigeria-first, multi-vendor marketplace\
**Primary customer channel:** WhatsApp\
**Supporting channel:** Web marketplace\
**Operational portals:** Merchant portal and administrator portal\
**Initial release:** MVP\
**Date:** 6 November 2026

### Revision history

  -----------------------------------------------------------------------
  Version   Date          Summary
  --------- ------------- -----------------------------------------------
  1.0       6 Nov 2026    Initial consolidated draft.

  1.1       6 Nov 2026    Review revision: split order state into
                          independent payment, sub-order, and delivery
                          state machines (§10.2); added pay-on-delivery
                          and transfer-timing rules (§10.3, §11.1);
                          partial cancellation and refund allocation
                          (§10.5); multi-merchant delivery fees (§6.5,
                          §12); merchant acceptance SLA (§8.4); WhatsApp
                          cost, policy, and identity rules (§6.2, §7.1,
                          §7.6); merchant notifications (§15); WhatsApp
                          metrics (§3.2); named regulatory references
                          (§16.2); WhatsApp moved earlier in roadmap
                          (§24); new open decisions (§25).
  -----------------------------------------------------------------------

------------------------------------------------------------------------

## 1. Executive Summary

The product is a Nigeria-first, multi-vendor commerce marketplace that
combines conversational shopping through WhatsApp with a conventional
web marketplace. Customers can discover products, compare options, build
carts, place orders, pay, and track fulfilment through either channel.

WhatsApp is a first-class commerce channel rather than a
notification-only bot. The web marketplace provides a richer browsing
and checkout experience, while merchant and administrator portals
support marketplace operations. All channels use one shared commerce
backend and consistent customer, catalogue, cart, order, payment, and
fulfilment records.

The initial product will not include a native customer mobile
application. The MVP should establish reliable marketplace operations,
prove customer demand, and validate the WhatsApp shopping experience
before advanced intelligence and growth features are expanded.

## 2. Product Vision

Make online shopping more accessible to Nigerian customers by allowing
them to shop through a familiar messaging channel or a standard website,
while giving merchants the tools to manage and grow their online sales.

### 2.1 Product principles

1.  **WhatsApp-first, not WhatsApp-only:** Customers can shop
    conversationally and switch to the web without losing their cart or
    order context.
2.  **One commerce engine:** Website, WhatsApp, merchant portal, and
    admin portal use the same authoritative backend.
3.  **Trust by design:** Merchant verification, accurate stock and
    pricing, transparent payment status, fulfilment visibility, and
    dispute handling are core capabilities.
4.  **Operational reliability before AI:** AI may assist discovery and
    support, but deterministic services control prices, stock, orders,
    payments, refunds, and settlements.
5.  **Nigeria-first:** Design for local payment habits, phone-number
    identity, local delivery realities, and relevant customer
    communication.
6.  **Incremental architecture:** Start with a modular backend and
    extract services only when scale or operational needs justify it.

## 3. Goals and Success Measures

### 3.1 Product goals

-   Enable customers to discover and purchase products from multiple
    independent merchants.
-   Support product discovery, cart management, checkout, and order
    tracking through WhatsApp.
-   Provide a responsive web marketplace for browsing and purchasing.
-   Give merchants self-service tools to manage products, inventory,
    orders, and store information.
-   Give administrators control over merchants, catalogue quality,
    orders, payments, settlements, disputes, and platform configuration.
-   Support multi-vendor checkout with a parent order and independently
    fulfilled merchant sub-orders.
-   Establish auditable payment, commission, and settlement records.

### 3.2 Initial success metrics

  -----------------------------------------------------------------------
  Metric                              Definition
  ----------------------------------- -----------------------------------
  Active merchants                    Merchants with an approved store
                                      and at least one active product

  Active products                     Approved, published products
                                      available for purchase

  Shopping conversations              WhatsApp conversations with at
                                      least one shopping interaction

  Product engagement                  Product views or product-detail
                                      interactions

  Add-to-cart rate                    Carts created or items added
                                      relative to product engagement

  Checkout conversion                 Orders created relative to checkout
                                      starts

  Paid-order rate                     Orders with verified successful
                                      payment

  Fulfilment rate                     Paid orders successfully delivered
                                      or collected

  GMV                                 Total value of successfully
                                      completed merchandise sales

  Repeat purchase rate                Customers completing more than one
                                      order in the measurement period

  Refund/dispute rate                 Orders with refund or dispute
                                      activity relative to orders placed

  WhatsApp conversation-to-cart       WhatsApp shopping conversations
                                      that result in at least one cart
                                      item

  WhatsApp-originated order share     Paid orders whose checkout began in
                                      WhatsApp, relative to all paid
                                      orders

  Bot containment rate                WhatsApp conversations resolved
                                      without human handover

  Human handover rate and time        Conversations escalated to a human,
                                      and median time to first human
                                      response

  Merchant acceptance time            Median time from paid sub-order to
                                      merchant acceptance

  Merchant rejection / timeout rate   Sub-orders rejected or auto-
                                      cancelled for non-response

  Pay-on-delivery failure rate        POD sub-orders refused or not paid
                                      at delivery (if POD is enabled)

  WhatsApp messaging cost per order   Meta messaging charges divided by
                                      paid orders
  -----------------------------------------------------------------------

Targets should be agreed after baseline data is available. Do not treat
illustrative targets as committed business forecasts.

## 4. Users and Roles

### 4.1 Customer

A person shopping through WhatsApp or the website. A customer can browse
without registering where appropriate, but must provide the required
contact and delivery details before order placement.

### 4.2 Merchant

A business or individual seller approved to list products and fulfil
orders on the marketplace.

### 4.3 Merchant staff

A user invited by a merchant to perform permitted tasks such as product
management, order processing, or customer support.

### 4.4 Marketplace administrator

An internal operator responsible for marketplace governance,
verification, moderation, payments oversight, disputes, and
configuration.

### 4.5 Support agent

An authorised staff member who handles customer or merchant support and
can access only the information required for the support task.

### 4.6 System services

Background workers, payment integrations, WhatsApp integration, search
indexing, notification services, and AI orchestration components.

## 5. Scope

### 5.1 MVP scope

The MVP should include:

-   Customer-facing responsive web marketplace.
-   Customer identity and phone-number verification.
-   Merchant registration and admin verification.
-   Merchant storefronts.
-   Product catalogue, categories, variants, images, and inventory.
-   Product search and basic filters.
-   Cart and checkout.
-   Multi-vendor order splitting.
-   Payment-provider integration with verified payment status.
-   Merchant order management.
-   Basic fulfilment and delivery status.
-   WhatsApp Cloud API integration for shopping conversations and
    transactional updates.
-   Admin portal for merchants, products, orders, payments, and support.
-   Basic commissions and settlement records.
-   Audit logging, access control, and operational monitoring.

### 5.2 Post-MVP scope

The following should be designed for but need not block the first
release:

-   Advanced AI shopping recommendations and product comparisons.
-   Hausa and Nigerian Pidgin conversational support.
-   Merchant-owned WhatsApp number connectivity.
-   Advanced promotions, coupons, loyalty, and affiliate programmes.
-   Sponsored listings and advertising.
-   Advanced logistics-provider integrations and route optimisation.
-   Merchant subscriptions and premium analytics.
-   Native customer mobile application.
-   Expansion to additional countries.

### 5.3 Out of scope for initial MVP

-   A native customer app.
-   Unverified peer-to-peer listings.
-   Uncontrolled AI-generated order or payment actions.
-   Direct custody of customer funds by the platform without an approved
    legal and payment-provider structure.
-   Complex international shipping and cross-border tax handling.

## 6. Customer Experience Requirements

### 6.1 Web marketplace

The web marketplace shall provide:

-   Homepage with featured categories, products, and promotions.
-   Category and subcategory browsing.
-   Search with filters and sorting.
-   Product detail pages showing images, description, price,
    availability, variants, merchant, delivery information, and relevant
    policies.
-   Merchant storefront pages.
-   Cart with quantity and variant management.
-   Checkout with contact, delivery, and payment details.
-   Order confirmation and order-detail pages.
-   Customer account, order history, and saved addresses.
-   Wishlist and product reviews --- **MVP priority: Should-have
    (P2).** They may be deferred to post-pilot without blocking pilot
    acceptance (§21). Confirm in §25.
-   Customer support and complaint entry points.

### 6.2 Customer identity

-   Phone number shall be a primary customer identifier for WhatsApp
    commerce.
-   Phone numbers must be stored in a consistent international format.
-   Verification should use an appropriate OTP or supported verification
    flow.
-   **WhatsApp-originated identity:** An inbound message received from a
    WhatsApp number through the Cloud API establishes possession of that
    number for the conversation. A customer who starts on WhatsApp may
    place orders without a separate SMS OTP; the account is marked
    `phone_verified_via: whatsapp`.
-   **Web-originated identity — "Continue with WhatsApp" (decided 8
    Nov 2026):** The website shows a link (wa.me deep link, or a QR
    code on desktop) that opens a chat with the central marketplace
    number with a pre-filled message containing a one-time token. When
    the customer sends it, the webhook receives the message from their
    number, which verifies the phone and signs in the waiting web
    session. Requirements:
    -   Token is random, single-use, bound to the waiting web session,
        and expires after 5 minutes (proposed).
    -   The reply in WhatsApp asks the customer to confirm the sign-in
        (interactive Yes/No button), so a customer can't be tricked
        into sending someone else's token and logging that person in.
    -   The web page waits for confirmation (polling or server-sent
        events) and never trusts anything the browser claims about the
        number.
    -   Fallback: SMS one-time code for customers without WhatsApp, or
        when WhatsApp is unavailable.
    -   Confirm before build that Meta's webhooks still include the
        sender's phone number for all users (Meta has announced
        WhatsApp usernames and business-scoped user IDs).
-   A customer who moves from WhatsApp to the website should be able to
    link the same account through a secure verification process, for
    example a short-lived, single-use sign-in link sent inside the
    WhatsApp conversation, or an OTP to the same number.
-   Signed links sent in WhatsApp must expire (proposed: 15 minutes),
    be single-use, and must not on their own grant access to saved
    payment methods or allow address or phone changes without
    re-verification.
-   The system must not merge accounts solely because unverified contact
    details match.
-   Consent and communication preferences must be recorded.

### 6.3 Product discovery

Customers shall be able to:

-   Search by product name, category, brand, keyword, or
    natural-language description.
-   Browse categories and featured collections.
-   Filter by price range, availability, merchant, and relevant product
    attributes.
-   View product details and merchant information.
-   Compare products where comparable structured attributes exist.

Search results must be based on the current approved catalogue. The
system must not present unpublished, suspended, or out-of-stock products
as purchasable.

### 6.4 Cart

-   Customers can add, remove, and update product quantities.
-   Variant selection is required where a product has variants.
-   The backend must validate current price and stock before checkout.
-   A cart must be associated with the customer or a secure guest
    session.
-   Cart contents must be available across WhatsApp and web after
    identity is securely linked.
-   If a price or stock level changes, the customer must be shown the
    updated information before placing the order.

### 6.5 Checkout

Checkout shall collect:

-   Customer name.
-   Verified or confirmable phone number.
-   Delivery address and relevant location details.
-   Delivery or pickup preference where supported.
-   Payment method.
-   Any necessary delivery instructions.

Before order creation, the system must show an order summary including
item totals, delivery fees where known, discounts, and grand total. The
customer must explicitly confirm the order.

**Multi-merchant delivery fees:** Because each merchant sub-order ships
separately, delivery is quoted **per merchant sub-order**. The summary
must:

-   Group items by merchant, showing each group's delivery method, fee,
    and expected timeframe.
-   Show the total delivery charge as the sum of sub-order fees.
-   Clearly state, before confirmation, that items from different
    merchants may arrive separately.
-   If a delivery fee cannot be quoted for a sub-order (for example,
    merchant-managed delivery without a configured rate), either block
    that sub-order at checkout or show it explicitly as "to be confirmed
    by merchant" --- the chosen rule is an open decision (§25). A fee
    must never be added after payment without fresh customer consent.

Any platform-subsidised or combined-shipping discount must be modelled
as a separate, auditable discount line rather than by altering
sub-order fees.

### 6.6 Order history and tracking

Customers shall be able to view:

-   Order reference.
-   Merchant and item details.
-   Payment status.
-   Fulfilment status.
-   Delivery or pickup details.
-   Relevant timestamps.
-   Support or dispute entry point.

The platform must distinguish payment status from fulfilment status.

## 7. WhatsApp Commerce Requirements

### 7.1 Integration

-   Integrate with the official Meta WhatsApp Business Platform / Cloud
    API.
-   Maintain secure webhook endpoints for inbound messages and delivery
    events.
-   Verify webhook authenticity according to Meta's requirements.
-   Handle message templates, opt-in, messaging windows, and other
    applicable WhatsApp policies.
-   Store message identifiers and delivery statuses for traceability.
-   Support retries and idempotent processing of inbound events.
-   Respect the 24-hour customer-service window: free-form replies only
    inside an open window; outside it, use approved templates only.
-   Classify every outbound template as utility, authentication, or
    marketing, and record the category against each message for cost
    tracking. Transactional updates (§15) must use utility templates;
    marketing templates require separate marketing opt-in.
-   Track Meta messaging charges per message and expose cost per order
    (§3.2). Messaging cost must be included in the unit-economics model
    before pilot.
-   The pilot category list (§25) must be checked against Meta's
    Commerce Policy and WhatsApp Business Messaging Policy; categories
    that Meta restricts must not be sold through WhatsApp, even if they
    are permitted on the web.
-   The assistant must remain a business-specific shopping and support
    assistant scoped to this marketplace, consistent with Meta's
    current policies on AI use within the WhatsApp Business Platform.
    Policy terms must be re-checked before launch.

### 7.2 Core shopping journeys

The WhatsApp assistant shall support these journeys:

1.  Welcome and explain available shopping actions.
2.  Search for a product using natural language or keywords.
3.  Browse categories and product lists.
4.  Display product details, price, merchant, and availability.
5.  Ask for variant and quantity where needed.
6.  Add products to the customer's cart.
7.  Show, update, and clear the cart.
8.  Initiate checkout and collect required information.
9.  Present a secure payment link or supported payment action.
10. Confirm an order only after the backend verifies successful order
    creation and payment status.
11. Provide order tracking and status updates.
12. Route complaints, returns, and complex questions to human support.

### 7.3 Conversational behaviour

-   Use concise, clear language suitable for messaging.
-   Support menu-based navigation as a reliable fallback to
    natural-language input.
-   Provide product options using supported WhatsApp interactive message
    types where appropriate.
-   Offer a web link when a journey is better completed on the website.
-   Preserve conversation and cart context when the customer switches
    channels.
-   Provide a clear human-agent handover route.
-   Do not expose internal system errors, credentials, or sensitive
    operational data.

### 7.4 AI shopping assistant

AI may interpret customer intent, extract product requirements,
recommend catalogue items, summarise comparisons, and answer approved
policy questions.

AI must call controlled backend functions for catalogue, stock, cart,
order, payment, and tracking information. It must never invent:

-   Product names or attributes.
-   Prices or discounts.
-   Stock availability.
-   Merchant verification status.
-   Order references or order status.
-   Payment success or refund completion.

Actions that create orders, initiate payments, cancel orders, or modify
customer data must follow deterministic validation and explicit
confirmation rules.

### 7.5 Human handover

-   Customers can request a human agent.
-   The system can escalate when confidence is low, a dispute is raised,
    or an unsupported issue is detected.
-   The support agent should receive the conversation context and
    relevant customer/order references.
-   The system must record the handover and subsequent resolution
    status.
-   Outside published support hours, the customer must be told when a
    human will respond; the conversation must remain queued, not lost.
-   While a human agent owns a conversation, the bot must not send
    automated replies in that conversation except system notifications.

### 7.6 WhatsApp payment and checkout path

-   The default MVP payment path from WhatsApp is a provider-hosted
    payment link (or a dedicated virtual account for bank transfer)
    generated for the specific parent order.
-   Payment links must be bound to one parent order and amount, expire
    in line with the stock-reservation window (§10.3), and be
    regenerated rather than reused if the order is re-quoted.
-   After the payment provider confirms payment server-to-server, the
    customer receives a utility-template or in-window confirmation
    message. The bot must not infer payment from the customer saying
    "I have paid" or sending a screenshot; it may instead trigger a
    status re-check and explain that confirmation is pending.

## 8. Merchant Portal Requirements

### 8.1 Registration and verification

Merchant onboarding shall collect the information required by the
platform's approved KYC policy, which may include:

-   Business or trading name.
-   Contact person and contact details.
-   Business address and operating location.
-   Business registration details where applicable.
-   Identity and verification documents where legally and operationally
    appropriate.
-   Settlement account details.
-   Product categories and fulfilment preferences.

A merchant must not publish products or receive orders until the
required approval state is reached.

### 8.2 Store management

Merchants shall be able to:

-   Configure store name, description, logo, banner, contact details,
    and operating information.
-   View their public storefront.
-   Manage permitted store settings.
-   View store approval and suspension status.

### 8.3 Product management

Merchants shall be able to:

-   Create, edit, archive, and submit products for moderation.
-   Add product titles, descriptions, categories, images, attributes,
    variants, SKU, and pricing.
-   Set stock quantities and availability.
-   Upload products in bulk using a validated template where included in
    MVP.
-   View moderation feedback and publication status.

The platform shall validate required fields, image constraints, category
rules, price formats, and variant consistency.

**Editing a published listing (decided 8 Nov 2026):**

-   Stock quantities and the low-stock alert apply to the live listing
    immediately and do not need moderation.
-   Changes to content (title, description, category, images, variant
    names, SKUs, and prices) are saved as a pending revision and
    submitted for moderation.
-   Customers continue to see the current published version until the
    revision is approved. A listing is never hidden just because it is
    being edited.
-   A merchant can keep editing a pending revision; reverting all
    content changes withdraws it. Approval replaces the live content
    while keeping live stock.

### 8.4 Order management

Merchants shall be able to:

-   View orders assigned to their store.
-   Accept or reject orders within platform rules.
-   Confirm preparation and dispatch.
-   Update fulfilment status.
-   Provide tracking or delivery information where available.
-   View cancellations and support cases relevant to their orders.

A merchant must not access another merchant's private orders or customer
data except where a specific shared operational permission is granted.

**Merchant acceptance SLA:**

-   A newly paid (or POD-confirmed) sub-order must be accepted or
    rejected by the merchant within a configurable acceptance window
    (proposed default: 4 business hours, with an overnight rule tied to
    the merchant's operating hours).
-   The merchant receives an immediate new-order alert (§15) and a
    reminder before the window expires.
-   If the window expires without a response, the sub-order is
    automatically cancelled with reason `merchant_timeout`, reserved
    stock is released, and the refund for that sub-order is initiated
    (§10.5).
-   Merchant rejections must carry a reason code (out of stock, cannot
    deliver to location, pricing error, other).
-   Timeouts and rejections count towards merchant performance metrics
    and may trigger warnings or suspension under marketplace policy.
-   Dispatch must also have a configurable deadline after acceptance;
    a missed dispatch deadline creates an operations alert rather than
    an automatic cancellation in the MVP.

### 8.5 Finance and analytics

The portal should provide:

-   Gross sales and order summaries.
-   Commission deductions.
-   Refund and adjustment records.
-   Settlement history and status.
-   Downloadable transaction reports where included in MVP.

Merchant-visible balances must be clearly labelled and must not imply
funds are available for withdrawal until settlement rules confirm
availability.

## 9. Administrator Portal Requirements

Administrators shall have role-based access to:

-   Merchant applications, KYC review, approval, rejection, suspension,
    and reinstatement.
-   Product moderation, category management, and listing removal.
-   Customer account support and account restrictions.
-   Parent orders and merchant sub-orders.
-   Payment records, webhook events, reconciliation exceptions, and
    refunds.
-   Commission rules and settlement oversight.
-   Delivery methods, fulfilment statuses, and logistics configuration.
-   Disputes, complaints, returns, and support assignments.
-   Promotions and platform content.
-   Platform settings, user roles, permissions, and audit logs.
-   Operational dashboards and exportable reports.

High-impact actions such as merchant suspension, manual payment
adjustment, refund approval, and settlement changes must require
appropriate permissions and create immutable audit events.

## 10. Marketplace Commerce Engine

### 10.1 Multi-vendor order model

A single customer checkout may contain items from multiple merchants.
The platform shall create:

-   One **parent order** representing the customer's overall purchase.
-   One **merchant sub-order** for each merchant represented in the
    cart.
-   Order items assigned to the appropriate merchant sub-order.

Each merchant sub-order can have its own acceptance, preparation,
dispatch, delivery, cancellation, and return lifecycle. The parent order
presents the consolidated customer view.

### 10.2 Order state model

Order state is represented by **three independent state machines**,
each stored in its own field with its own transition history. No single
field combines payment, merchant processing, and delivery.

**A. Payment status --- on the parent order**

  -----------------------------------------------------------------------
  State                   Meaning
  ----------------------- -----------------------------------------------
  `awaiting_payment`      Order created; prepaid payment not yet
                          confirmed

  `pay_on_delivery`       Order uses POD; nothing collected yet (§11.1)

  `paid`                  Provider confirmed full payment
                          server-to-server

  `payment_failed`        Payment attempt failed or link expired with no
                          successful payment

  `partially_refunded`    One or more sub-orders refunded; others remain
                          paid

  `refunded`              Full amount refunded and reconciled

  `late_payment_review`   Payment confirmed after the order expired;
                          requires resolution (§10.3)
  -----------------------------------------------------------------------

Refunds in progress are tracked on refund records, not as a payment
status, so that a parent order can be `paid` with a pending refund on
one sub-order.

**B. Fulfilment status --- on each merchant sub-order**

  -----------------------------------------------------------------------
  State                   Meaning
  ----------------------- -----------------------------------------------
  `pending_acceptance`    Awaiting merchant decision (SLA, §8.4)

  `accepted`              Merchant committed to fulfil

  `preparing`             Items being packed

  `ready_for_pickup`      Ready for customer or courier collection

  `dispatched`            Handed to delivery party

  `delivered`             Delivery or pickup confirmed

  `completed`             Return/dispute window closed; eligible for
                          settlement

  `rejected`              Merchant declined (with reason)

  `cancelled`             Cancelled by customer, admin, or timeout (with
                          reason and actor)

  `return_requested`,     Return flow states
  `returned`

  `disputed`              Open case blocks completion and settlement
  -----------------------------------------------------------------------

A sub-order enters `pending_acceptance` only once the parent order is
`paid` or `pay_on_delivery`.

**C. Delivery status --- on each delivery record**

`not_started → assigned → picked_up → in_transit → out_for_delivery →
delivered`, with exception states `failed_attempt`, `returned_to_sender`,
and `lost`. Each event records timestamp, actor or source, and
optional proof (photo, recipient name, or code).

**D. Derived parent summary**

The customer-facing parent status (for example "Partially delivered")
is **computed** from A and B and is never stored as the source of
truth. Derivation rules will be specified in the technical design.

All transitions must be validated against an allowed-transition table,
recorded in `order_status_history` with actor and reason, and be
idempotent.

### 10.3 Inventory

-   Stock must be updated through controlled inventory operations.
-   Stock is **reserved at order creation** (not at add-to-cart) and
    committed on payment confirmation or POD confirmation.
-   Reservation windows depend on payment method (proposed defaults,
    configurable):
    -   Card / payment link: 30 minutes.
    -   Bank transfer / virtual account: 60 minutes.
    -   Pay on delivery: held until merchant acceptance deadline.
-   The payment link or virtual account must expire no later than the
    reservation.
-   Reservations must expire safely if payment is not completed, and
    the order moves to `payment_failed`.
-   **Late payment:** If a verified payment arrives after the
    reservation has expired, the system must attempt to re-reserve
    stock. If stock is available, the order proceeds as `paid`. If not,
    the order enters `late_payment_review`, the customer is notified,
    and an automatic full refund is initiated unless an agent resolves
    it otherwise within a configured time. Late payments must never be
    silently dropped.
-   Concurrent purchases must not oversell stock; reservation must use
    an atomic database operation or equivalent lock.
-   Inventory adjustments must be traceable to a user or system event.

### 10.4 Pricing

-   Product price and applicable discounts must be validated
    server-side.
-   The checkout calculation must be reproducible and auditable.
-   Store the price snapshot used for each order item so later catalogue
    price changes do not rewrite historical orders.
-   Delivery charges, platform fees, discounts, taxes, and commissions
    must be separately represented where applicable.
-   Platform-wide discounts applied to a multi-merchant cart must be
    allocated to sub-orders and order items by a defined, stored rule
    (proposed: pro-rata by item value) so that partial refunds and
    commissions can be calculated exactly.

### 10.5 Partial cancellation and refund allocation

A customer pays once for the parent order, but sub-orders can be
cancelled, rejected, or returned independently. The platform must:

-   Calculate the refundable amount for a cancelled or rejected
    sub-order as: its item totals, minus its allocated share of
    discounts, plus its delivery fee (if not yet dispatched), plus any
    platform fee attributable to it under policy.
-   Initiate a partial refund against the original payment through the
    provider, and record it as a refund linked to the specific
    sub-order and items.
-   Reverse that sub-order's commission and merchant proceeds with
    reversing ledger entries; the original entries are never edited.
-   Define who bears provider fees on refunded amounts (platform,
    merchant, or customer) in commercial policy (§25); the rule must be
    applied consistently and recorded on each refund.
-   Leave other sub-orders unaffected and continue their lifecycle.
-   Notify the customer of the refund amount and expected timing, and
    mark the refund complete only after provider confirmation and
    reconciliation.
-   For pay-on-delivery sub-orders, cancellation before delivery
    involves no refund; only stock release and status change.
## 11. Payments, Commissions, and Settlements

### 11.1 Payment methods

Potential payment methods include:

-   Bank transfer through a supported provider or verified collection
    workflow.
-   Debit cards.
-   Provider-generated payment links.
-   Supported wallets or other locally available payment methods.
-   USSD, where supported by the selected provider.
-   **Pay on delivery (POD)** --- see below.

**Pay on delivery.** POD is a widely used payment habit in Nigeria and
its inclusion is an open decision (§25). If enabled:

-   POD must be configurable per merchant, per category, per delivery
    zone, and with a maximum order value.
-   POD should be restricted to verified customers and may be disabled
    for customers with prior refused deliveries.
-   POD collection should preferably be cashless at the door (transfer
    to a provider virtual account or card via a courier device) so that
    payment is still verified server-to-server. Cash collection by a
    merchant or courier, if allowed, must be recorded as a
    merchant-attested payment with a separate reconciliation flow, and
    commission collection from the merchant must be defined.
-   Refused POD deliveries must be recorded, and repeated refusals must
    affect POD eligibility.
-   The bot and web must clearly show that a POD order is unpaid until
    delivery.

**Payment provider (decided 8 Nov 2026): Paystack.** Integration uses
Paystack transaction initialise/verify and signed webhooks
(`x-paystack-signature`, HMAC-SHA512). An order is marked paid only
after a server-to-server verify confirms success and the exact amount.
Still to confirm with Paystack: marketplace settlement (subaccounts or
split payments), settlement timing, fees on refunds, and the email
address used for phone-only customers (Paystack requires an email).

### 11.2 Payment requirements

-   Initiate payments through an approved provider integration.
-   Verify payment status server-to-server.
-   Validate webhook signatures and event authenticity.
-   Make webhook processing idempotent.
-   Store provider references and raw event metadata securely.
-   Reconcile provider transactions against platform orders.
-   Never mark an order paid based solely on a browser redirect or
    customer screenshot.
-   Provide clear handling for pending, failed, successful, reversed,
    and refunded transactions.

### 11.3 Ledger and settlement

The platform shall maintain an auditable transaction ledger covering
customer payments, merchant proceeds, platform commissions, provider
charges, refunds, adjustments, and settlements.

The platform must not assume it can hold or custody customer funds. The
marketplace payment structure, split settlement, timing, and account
arrangements must be approved with the selected payment provider and
reviewed for applicable Nigerian regulatory requirements.

### 11.4 Commission rules

-   Commission may vary by category, merchant agreement, or promotional
    arrangement.
-   Commission rules must have effective dates and an audit trail.
-   The applied commission rate and amount must be snapshotted at order
    time.
-   Refunds and cancellations must reverse or adjust commissions
    consistently.
-   Merchants must be able to understand gross sales, deductions, and
    net settlement.

Illustrative commission rates discussed during concept planning (such as
5--10%) are not approved commercial terms.

## 12. Fulfilment and Logistics

The platform should support a configurable combination of:

1.  Merchant-managed delivery.
2.  Platform-arranged delivery through a logistics partner.
3.  Customer pickup from a merchant location or agreed collection point.

The initial MVP may begin with merchant-managed delivery and pickup if
that is operationally simplest. Platform-arranged delivery can be added
through integrations.

Requirements:

-   Delivery option and fee must be visible before order confirmation
    when known, quoted per merchant sub-order (§6.5).
-   Merchants using merchant-managed delivery must configure delivery
    zones and fees (flat or by zone) before they can receive orders for
    delivery; otherwise only pickup is offered for their products.
-   Fulfilment responsibility must be assigned to the correct merchant
    or logistics party.
-   Delivery status changes must be recorded with timestamps and
    actor/source.
-   Tracking details must be shared with the customer where available.
-   Failed delivery, return-to-sender, and delivery dispute cases must
    be supported.
-   The platform must define responsibility for lost, damaged, or
    delayed goods in its merchant and customer policies.

No logistics provider has been selected.

## 13. Reviews, Returns, Refunds, and Disputes

-   Only eligible customers with completed or otherwise qualifying
    orders may submit product or merchant reviews.
-   Reviews must be linked to the relevant order item or merchant
    transaction.
-   Administrators must be able to moderate abusive, fraudulent, or
    policy-violating reviews.
-   Return eligibility, time limits, product exclusions, and evidence
    requirements must be defined in marketplace policy.
-   Customers must be able to raise a complaint or dispute against an
    order or item.
-   Cases must have an owner, status, timeline, evidence, and
    resolution.
-   Refunds must be initiated through the payment provider or approved
    financial process and reconciled before being marked complete.
-   All manual adjustments and case resolutions must be auditable.

## 14. Search, Recommendations, and AI Architecture

### 14.1 Search

The search service should support keyword search, category filtering,
price range, merchant filtering, availability, and relevant product
attributes. Search indexing must exclude unpublished and suspended
listings.

### 14.2 AI orchestration

AI orchestration must be a separate application component from the core
commerce domain. It may:

-   Interpret customer messages.
-   Extract product intent, budget, location, and preferences.
-   Call catalogue search and product detail functions.
-   Summarise factual product comparisons.
-   Explain approved policies.
-   Draft merchant product descriptions for review.
-   Summarise support conversations for agents.

It must not own the source of truth for catalogue, price, stock,
payment, order, refund, or settlement data.

### 14.3 Multilingual support

English should be supported for the MVP. Hausa and Nigerian Pidgin are
proposed future capabilities and should be validated with real users,
native-language review, and safe fallback behaviour before launch.

## 15. Notifications and Communication

The system should support relevant transactional notifications through
WhatsApp and, where appropriate, email or SMS:

-   Account verification.
-   Order placed.
-   Payment confirmed or failed.
-   Merchant acceptance or rejection.
-   Order dispatched.
-   Delivery completed or pickup ready.
-   Cancellation and refund updates.
-   Support case updates.

Communication preferences, consent, provider policy, and applicable
messaging rules must be respected. Avoid sending duplicate notifications
when webhook retries occur.

**Merchant notifications.** Merchants (and permitted merchant staff)
shall receive operational alerts by WhatsApp, with email as a fallback:

-   New paid or POD-confirmed sub-order awaiting acceptance.
-   Acceptance-window reminder and auto-cancellation notice (§8.4).
-   Customer cancellation or return request.
-   New dispute or support case on their order.
-   Product moderation outcome.
-   Settlement processed.

Merchant alerts should link to the merchant portal. In the MVP, merchants
should not be able to accept or reject orders by WhatsApp reply alone;
a quick-action button may be added later if it uses the same validated
backend action and audit trail as the portal.

## 16. Non-Functional Requirements

### 16.1 Security

-   Enforce authentication and role-based authorisation.
-   Apply least-privilege access across customer, merchant, staff, and
    admin roles.
-   Use secure password hashing and appropriate session/token handling.
-   Encrypt sensitive data in transit and protect sensitive data at
    rest.
-   Store API keys, webhook secrets, and provider credentials in a
    secrets manager or secure environment configuration.
-   Validate and sanitise all external inputs.
-   Apply rate limits and abuse controls to public APIs and messaging
    endpoints.
-   Log security-relevant events without exposing passwords, tokens, or
    full payment credentials.

### 16.2 Privacy and compliance

-   Define lawful data collection, processing purposes, retention
    periods, and deletion procedures.
-   Provide clear privacy notices and terms.
-   Obtain and record required customer communication consent.
-   Review the platform against applicable Nigerian data protection,
    consumer protection, tax, and payment requirements with qualified
    advisers.
-   Collect only the personal information required for the service.
-   Restrict access to identity and verification documents.

Specific frameworks to review with advisers include, at minimum:

-   **Nigeria Data Protection Act 2023** and guidance from the Nigeria
    Data Protection Commission (lawful basis, data processing records,
    data subject rights, breach notification, and whether the platform
    must register as a data controller of major importance).
-   **Federal Competition and Consumer Protection Act 2018** (pricing
    transparency, returns, refunds, and consumer complaints).
-   **Value Added Tax** obligations under current Nigerian tax law,
    including whether the platform or merchants charge and remit VAT on
    goods, delivery, and commission, and how VAT appears on receipts.
-   **CBN** rules relevant to the chosen payment and settlement
    structure, which should be satisfied through the licensed payment
    provider.
-   Merchant KYC data such as BVN, NIN, or CAC registration, collected
    only as justified by the approved KYC policy and stored with
    restricted access.

This PRD is not legal advice or a compliance certification.

### 16.3 Reliability and performance

Initial engineering targets should be agreed before production launch.
Suggested targets for planning:

-   99.5% monthly availability for core customer-facing services during
    the initial production phase.
-   Typical catalogue and product API responses under 500 ms at the 95th
    percentile under the agreed test load, excluding external provider
    latency.
-   Background jobs must support retries, dead-letter handling, and
    operational visibility.
-   Payment and order operations must be idempotent.
-   Backups and restore procedures must be tested.
-   The system must degrade gracefully when WhatsApp, payment, search,
    or logistics providers are unavailable.

These are proposed targets, not measured current performance.

### 16.4 Accessibility and usability

-   Responsive layouts for common mobile screen sizes.
-   Clear form labels, validation messages, and error recovery.
-   Sufficient colour contrast and keyboard-accessible web controls.
-   Simple, low-friction customer journeys suitable for varying levels
    of digital literacy.

### 16.5 Observability

-   Centralised application logs.
-   Metrics for API latency, errors, queue depth, payment events,
    webhook failures, and order conversion.
-   Distributed tracing where appropriate.
-   Alerts for payment reconciliation exceptions, repeated webhook
    failures, queue backlogs, and service outages.
-   Audit logs for privileged business operations.

## 17. Proposed Technical Architecture

### 17.1 Architecture approach

Start with an **API-first modular monolith**. Organise the codebase into
clear domain modules with explicit interfaces and ownership. Extract
independently deployable services only when scaling, team boundaries, or
reliability requirements justify the added operational complexity.

### 17.2 Logical components

1.  **Web marketplace:** Customer browsing, account, cart, checkout, and
    order tracking.
2.  **Merchant portal:** Store, catalogue, inventory, order, and finance
    management.
3.  **Admin portal:** Governance, moderation, operations, finance
    oversight, and support.
4.  **API/application backend:** Authentication, business rules, and
    domain use cases.
5.  **Commerce domain:** Catalogue, pricing, cart, order, inventory,
    commission, and settlement logic.
6.  **WhatsApp gateway:** Meta webhook handling, outbound messaging,
    session context, and message templates.
7.  **AI orchestration:** Intent interpretation and controlled function
    calling.
8.  **Integration layer:** Payment, logistics, email/SMS, and other
    external providers.
9.  **Background workers:** Notifications, webhooks, reconciliation,
    search indexing, and scheduled tasks.
10. **Data and search:** Relational database, cache, object storage, and
    search index.

### 17.3 Candidate technology stack

The final stack remains an engineering decision. A practical candidate
stack is:

  -----------------------------------------------------------------------
  Layer                               Candidate
  ----------------------------------- -----------------------------------
  Backend                             **Decided (8 Nov 2026):** Node.js +
                                      TypeScript with NestJS, Prisma ORM,
                                      REST API under /api/v1. Money is
                                      stored as integer kobo.

  Database                            PostgreSQL

  Cache and queues                    Redis

  Web frontend                        **Decided (7 Nov 2026):** React +
                                      TypeScript + Vite + Tailwind
                                      (single-page app), starting from
                                      the `new-ui` template. Public
                                      storefront pages need a
                                      prerendering / meta-tag strategy
                                      for SEO and link previews
                                      (including WhatsApp link previews)

  Search                              Meilisearch initially; OpenSearch
                                      if scale and requirements justify
                                      it

  WhatsApp                            Meta WhatsApp Business Platform /
                                      Cloud API

  AI                                  LLM API with controlled
                                      tool/function calling

  File storage                        S3-compatible object storage

  Deployment                          Docker, Nginx, managed
                                      infrastructure or cloud VMs

  Monitoring                          OpenTelemetry with suitable
                                      metrics, logs, and dashboards
  -----------------------------------------------------------------------

The user's familiarity with PHP and Node.js may inform the framework
choice, but no backend framework has been formally selected.

### 17.4 Suggested domain modules

-   Identity and access
-   Customer profiles
-   Merchant onboarding and verification
-   Storefronts
-   Categories and catalogue
-   Product variants and media
-   Inventory
-   Search
-   Cart
-   Checkout and pricing
-   Orders and merchant sub-orders
-   Payments and payment events
-   Ledger, commissions, and settlements
-   Fulfilment and delivery
-   Promotions
-   Reviews
-   Returns, refunds, and disputes
-   Conversations and WhatsApp sessions
-   Notifications
-   Support
-   Administration and audit

## 18. Initial Data Model

The following are candidate entities for detailed ERD and schema design.
They are not final table definitions.

  -----------------------------------------------------------------------
  Domain                              Candidate entities
  ----------------------------------- -----------------------------------
  Identity                            `users`, `roles`, `permissions`,
                                      `user_roles`, `customer_profiles`,
                                      `addresses`

  Merchant                            `merchants`, `merchant_users`,
                                      `merchant_verifications`,
                                      `merchant_stores`,
                                      `merchant_settlement_accounts`

  Catalogue                           `product_categories`, `products`,
                                      `product_variants`,
                                      `product_images`,
                                      `product_attributes`

  Inventory                           `inventory_items`,
                                      `inventory_movements`,
                                      `stock_reservations`

  Cart                                `shopping_carts`, `cart_items`

  Orders                              `orders`, `order_items`,
                                      `merchant_orders`,
                                      `order_status_history`

  Payments                            `payments`, `payment_transactions`,
                                      `payment_webhook_events`

  Finance                             `ledger_accounts`,
                                      `ledger_entries`, `commissions`,
                                      `settlements`, `settlement_items`,
                                      `refunds`

  Fulfilment                          `deliveries`, `delivery_events`,
                                      `pickup_locations`,
                                      `delivery_zones`,
                                      `merchant_delivery_rates`

  Allocation (v1.1)                   `order_discount_allocations`,
                                      `refund_items`,
                                      `messaging_costs`

  Engagement                          `reviews`, `wishlists`,
                                      `promotions`, `coupons`

  WhatsApp                            `conversations`,
                                      `conversation_messages`,
                                      `whatsapp_sessions`,
                                      `whatsapp_webhook_events`

  Support                             `support_cases`, `disputes`,
                                      `case_messages`, `case_attachments`

  Platform                            `notifications`, `audit_logs`,
                                      `system_settings`,
                                      `integration_credentials`
  -----------------------------------------------------------------------

### 18.1 Key data relationships

-   A customer can have many carts and orders.
-   A merchant can have one or more stores, subject to business policy.
-   A merchant store can publish many products.
-   A product can have multiple variants and images.
-   A cart can contain items from multiple merchants.
-   A parent order can contain multiple merchant sub-orders.
-   A merchant sub-order belongs to one merchant and one parent order.
-   An order can have one or more payment attempts or payment
    transactions.
-   Ledger entries record financial movements and must be immutable or
    corrected through reversing entries.
-   A conversation belongs to a customer identity or an unlinked
    WhatsApp contact until securely linked.
-   Every privileged administrative action should be traceable to an
    actor.

## 19. API Requirements

The backend shall expose versioned APIs for web, merchant, admin, and
WhatsApp orchestration clients. Exact payload schemas and endpoint
contracts will be defined in the technical design.

Candidate endpoint groups:

  ---------------------------------------------------------------------------------
  Area                                Example endpoints
  ----------------------------------- ---------------------------------------------
  Authentication                      `POST /api/v1/auth/register`,
                                      `POST /api/v1/auth/login`,
                                      `POST /api/v1/auth/verify-phone`

  Catalogue                           `GET /api/v1/categories`,
                                      `GET /api/v1/products`,
                                      `GET /api/v1/products/{id}`

  Stores                              `GET /api/v1/stores/{slug}`,
                                      `GET /api/v1/stores/{slug}/products`

  Cart                                `GET /api/v1/cart`,
                                      `POST /api/v1/cart/items`,
                                      `PATCH /api/v1/cart/items/{id}`,
                                      `DELETE /api/v1/cart/items/{id}`

  Checkout                            `POST /api/v1/checkout/quote`,
                                      `POST /api/v1/checkout/orders`

  Orders                              `GET /api/v1/orders`,
                                      `GET /api/v1/orders/{id}`,
                                      `POST /api/v1/orders/{id}/cancel`

  Merchant                            `POST /api/v1/merchant/products`,
                                      `PATCH /api/v1/merchant/products/{id}`,
                                      `GET /api/v1/merchant/orders`

  Admin                               `/api/v1/admin/merchants`,
                                      `/api/v1/admin/products`,
                                      `/api/v1/admin/orders`,
                                      `/api/v1/admin/settlements`

  Payments                            `POST /api/v1/payments/initialize`,
                                      `POST /api/v1/webhooks/payments/{provider}`

  WhatsApp                            `GET/POST /api/v1/webhooks/whatsapp`,
                                      internal conversation and commerce action
                                      endpoints
  ---------------------------------------------------------------------------------

All state-changing endpoints must enforce authorisation, validation,
idempotency where applicable, and audit requirements. Public API
responses must not expose internal identifiers or sensitive information
unnecessarily.

## 20. Permissions and Access Control

-   Customers can access only their own profile, addresses, carts, and
    orders.
-   Merchant users can access only their merchant's stores, products,
    inventory, orders, and financial reports according to assigned
    roles.
-   Support agents receive scoped access for assigned cases.
-   Administrators receive permissions based on job responsibilities.
-   Finance permissions should be separate from catalogue moderation and
    general support where practical.
-   Sensitive actions require elevated permissions and audit records.
-   Service-to-service credentials must be scoped and rotated.

## 21. MVP Acceptance Criteria

The MVP is ready for controlled pilot when all critical criteria below
pass:

### Customer marketplace

-   A customer can browse categories and approved products on mobile and
    desktop.
-   A customer can search and view product details.
-   A customer can add products from more than one merchant to a cart.
-   The backend revalidates stock and price at checkout.
-   A customer can submit delivery details and place an order.
-   The customer can view the parent order and its merchant sub-orders.
-   A customer can view payment and fulfilment statuses separately.

### Merchant portal

-   A merchant can register and submit required verification
    information.
-   An administrator can approve or reject the merchant.
-   An approved merchant can create and submit products.
-   An authorised administrator can moderate and publish products.
-   A merchant can view and process only its own sub-orders.
-   A merchant can update permitted fulfilment statuses.

### Payments and finance

-   Payment initiation creates a traceable provider transaction.
-   A verified provider event updates payment status exactly once.
-   Duplicate webhooks do not duplicate payment or ledger effects.
-   Failed and pending payments are represented accurately.
-   Commission and settlement calculations can be reproduced from stored
    records.
-   Reconciliation exceptions are visible to authorised staff.

### WhatsApp

-   An inbound WhatsApp message is securely received and processed.
-   A customer can search for products and receive catalogue-backed
    results.
-   A customer can add an item to a cart and view the cart.
-   A customer can receive a secure checkout or payment path.
-   The bot does not claim payment success without verified backend
    status.
-   A customer can request human support.
-   Message retries do not create duplicate orders or actions.
-   Outside the 24-hour window, only approved templates are sent.
-   Messaging cost per order is visible to authorised staff.

### Order state and refunds

-   Payment, sub-order fulfilment, and delivery statuses are stored and
    displayed independently (§10.2).
-   A sub-order not accepted within the SLA is auto-cancelled and
    refunded (§8.4).
-   Cancelling one sub-order of a multi-merchant order refunds the
    correct allocated amount and reverses only that sub-order's
    commission (§10.5).
-   A payment confirmed after reservation expiry is handled by the
    late-payment rule and never dropped (§10.3).

### Administration and security

-   Administrators can review merchants and moderate products.
-   Role permissions prevent cross-merchant data access.
-   Privileged actions create audit records.
-   Secrets are not exposed in logs or client responses.
-   Backups and restore procedures are tested.
-   Critical error and payment events are observable.

## 22. Testing Strategy

-   Unit tests for pricing, commission, inventory, order transitions,
    and permissions.
-   Integration tests for payment providers, WhatsApp webhooks, and
    logistics adapters.
-   API contract tests for customer, merchant, admin, and internal
    endpoints.
-   End-to-end tests for single-merchant and multi-merchant checkout.
-   Duplicate webhook and idempotency tests.
-   Concurrency tests for stock reservation and checkout.
-   State-machine tests covering every allowed and disallowed
    transition, plus late-payment, merchant-timeout, and partial-refund
    scenarios.
-   Security testing for authentication, authorisation, injection, rate
    limits, and file uploads.
-   Mobile responsive and usability testing.
-   Pilot testing with a controlled set of merchants and customers.
-   Reconciliation and refund scenario testing before live financial
    operations.

## 23. Risks and Dependencies

  -----------------------------------------------------------------------
  Risk / dependency       Impact                  Mitigation
  ----------------------- ----------------------- -----------------------
  Payment provider        Delayed or constrained  Validate split-payment
  marketplace limitations settlements             and settlement model
                                                  before provider
                                                  selection

  WhatsApp policy or      Interrupted customer    Use approved templates,
  template restrictions   journeys                consent records, and
                                                  web fallback

  Merchant fulfilment     Poor customer           Clear service levels,
  inconsistency           experience              merchant onboarding,
                                                  status tracking, and
                                                  enforcement

  Incorrect catalogue or  Cancellations and       Stock validation,
  stock data              disputes                moderation, inventory
                                                  history, and merchant
                                                  accountability

  Fraudulent merchants or Financial and           Verification,
  customers               reputational loss       monitoring, limits,
                                                  reviews, and dispute
                                                  workflows

  AI hallucination        Incorrect purchase or   Tool-grounded responses
                          payment information     and deterministic
                                                  business rules

  Logistics coverage gaps Delivery delays         Start with limited
                                                  coverage and multiple
                                                  fulfilment modes

  Regulatory uncertainty  Operational or          Obtain qualified
                          financial exposure      Nigerian legal and
                                                  compliance review

  WhatsApp messaging      Unit economics eroded   Track cost per order,
  costs                   by template charges     prefer in-window
                                                  replies, limit
                                                  marketing templates

  Meta policy changes     Bot or categories       Keep the assistant
  (AI, commerce)          restricted on WhatsApp  business-scoped; keep
                                                  web fallback for all
                                                  journeys

  Pay-on-delivery         Wasted delivery cost    POD limits, customer
  refusals                and stock lock-up       eligibility rules,
                                                  cashless POD
  -----------------------------------------------------------------------

## 24. Proposed Delivery Roadmap

The following is a planning sequence, not a committed delivery schedule.

  -----------------------------------------------------------------------
  Phase                   Focus                   Key deliverables
  ----------------------- ----------------------- -----------------------
  0\. Product definition  Confirm business and    Approved PRD, user
                          MVP decisions           journeys, acceptance
                                                  criteria

  1\. Engineering         Architecture and        ERD, API conventions,
  foundation              platform setup          environments, CI/CD,
                                                  authentication, roles

  2\. Marketplace core    Catalogue and merchant  Merchant onboarding,
                          operations              stores, products,
                                                  inventory, search.
                                                  **WhatsApp track
                                                  starts:** Meta business
                                                  verification, number
                                                  and template approval,
                                                  webhook gateway,
                                                  catalogue search in
                                                  chat

  3\. Customer commerce   Cart and orders         Customer web
                                                  experience, cart,
                                                  checkout,
                                                  parent/sub-orders.
                                                  **WhatsApp track:**
                                                  cart in chat, identity
                                                  linking

  4\. Payments and        Financial and           Provider integration,
  operations              fulfilment flows        ledger, commissions,
                                                  admin operations.
                                                  **WhatsApp track:**
                                                  payment links,
                                                  confirmations

  5\. WhatsApp completion Conversational shopping Tracking, human
                                                  handover, merchant
                                                  alerts, cost reporting

  6\. Pilot and hardening Validate real usage     Security testing,
                                                  reconciliation,
                                                  operational dashboards,
                                                  pilot feedback

  7\. Intelligence and    Advanced capabilities   AI recommendations,
  growth                                          multilingual support,
                                                  promotions, analytics
  -----------------------------------------------------------------------

WhatsApp work runs as a parallel track from Phase 2 because it is the
product's main differentiator, and because Meta business verification,
display-name approval, and template approval have external lead times
that should not sit on the critical path at the end.

A previous high-level estimate of 12--16 weeks was discussed for an
initial build, but it should be re-estimated after scope, team capacity,
provider dependencies, and acceptance criteria are confirmed. Given the
v1.1 scope (three state machines, partial refunds, ledger, WhatsApp
track, and possible POD), 12--16 weeks is likely optimistic for a small
team; scope reduction options include deferring POD, wishlist, reviews,
and bulk upload.

## 25. Decisions Required Before Engineering Sign-off

The following remain open and must be confirmed by the product owner:

1.  **Fulfilment model:** Merchant-managed only, platform-managed only,
    or both.
2.  **Merchant onboarding:** Open registration with verification, admin
    approval before registration, or invitation-only.
3.  **WhatsApp account model:** One central marketplace number,
    merchant-connected numbers, or a phased combination.
4.  **Brand positioning:** Independent e-commerce brand, social-commerce
    brand, or commerce technology platform with its own marketplace.
5.  **Launch geography:** Initial city or cities and delivery coverage.
6.  **Initial categories:** Categories to include in the pilot.
7.  **Backend framework:** Laravel/PHP, Node.js framework, or another
    selected stack.
8.  **Payment provider and settlement model:** Provider, split
    settlement, settlement timing, and reconciliation ownership.
9.  **Logistics approach:** Initial delivery partners and merchant
    delivery rules.
10. **Commercial model:** Commission rates, merchant subscriptions, and
    other fees.
11. **Operational policy:** Returns, cancellations, refunds, disputes,
    merchant service levels, and customer support hours.
12. **Budget and team:** Delivery team, hosting budget, provider costs,
    and launch support.
13. **Pay on delivery:** Excluded from MVP, cashless POD only, or
    cash POD allowed (§11.1).
14. **Reservation and payment windows:** Confirm the proposed
    reservation times per payment method and the late-payment rule
    (§10.3).
15. **Unquoted delivery fees:** Block sub-orders without a configured
    fee, or allow "to be confirmed by merchant" (§6.5).
16. **Merchant acceptance SLA:** Acceptance window, overnight rules,
    and penalties (§8.4).
17. **Refund fee bearer:** Who bears provider fees on refunds and
    cancellations (§10.5).
18. **Wishlist and reviews:** In MVP or post-pilot (§6.1).
19. **Product name:** Confirm "WakaTrade" as the brand, subject to
    trademark and domain checks.

### Recommended starting positions (not yet approved)

-   Support both merchant-managed and platform-arranged fulfilment,
    introduced in phases.
-   Allow merchant registration but require verification and approval
    before selling.
-   Start with one central marketplace WhatsApp number; add
    merchant-connected numbers after the central journey is stable.
-   Build an independent consumer-facing marketplace brand.
-   Start with a limited city and category set, then expand based on
    fulfilment performance and demand.
-   Exclude cash POD from the MVP; consider cashless POD after the
    prepaid flow and reconciliation are stable.
-   Block checkout for sub-orders without a configured delivery fee
    (pickup remains available), to avoid post-payment fee changes.
-   Platform bears provider fees on refunds caused by merchant
    rejection or timeout, and recovers them from the merchant under
    the merchant agreement.
-   Defer wishlist and reviews to post-pilot.

These are recommendations for decision-making, not confirmed product
decisions.

## 26. Deliverables Required After PRD Approval

The next engineering artefacts should be produced as separate, linked
documents:

1.  **Solution Architecture Document:** deployment topology, module
    boundaries, integration patterns, security architecture, and
    infrastructure.
2.  **Database Design / ERD:** final entities, fields, indexes,
    constraints, and relationship diagrams.
3.  **API Specification:** endpoint contracts, request/response schemas,
    authentication, errors, and idempotency rules.
4.  **UX/UI Specification:** customer, merchant, admin, and WhatsApp
    conversation flows.
5.  **MVP Backlog:** epics, user stories, priorities, dependencies, and
    testable acceptance criteria.
6.  **Operational Runbooks:** payment reconciliation, webhook recovery,
    merchant moderation, refunds, and incident response.

## 27. Approval

  Role                    Name             Status / Date
  ----------------------- ---------------- ---------------
  Product Owner           To be assigned   Pending
  Technical Lead          To be assigned   Pending
  Business / Operations   To be assigned   Pending

------------------------------------------------------------------------

**Document note:** This PRD consolidates the product direction and
requirements discussed to date. It intentionally marks unconfirmed
choices as open decisions and candidate technologies as proposals. It is
a baseline for review, not evidence that the platform has already been
implemented or that provider, legal, or commercial arrangements have
been approved.
