/**
 * stripeService.js — Stripe checkout, billing portal, and webhook handling
 *
 * Plans (set price IDs in backend/.env):
 *   STRIPE_PRICE_MONTHLY   — e.g. price_xxx  (~$9.99/mo)
 *   STRIPE_PRICE_ANNUAL    — e.g. price_yyy  ($79.99/yr)
 *   STRIPE_WEBHOOK_SECRET  — whsec_xxx from Stripe Dashboard
 */

import Stripe from 'stripe';

const STRIPE_SECRET = process.env.STRIPE_SECRET_KEY;
const WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET;

let stripe = null;
if (STRIPE_SECRET) {
  stripe = new Stripe(STRIPE_SECRET, { apiVersion: '2024-06-20' });
  console.log('[Stripe] Initialized');
} else {
  console.warn('[Stripe] STRIPE_SECRET_KEY not set — payments disabled');
}

export function isStripeEnabled() {
  return stripe !== null;
}

/**
 * Create or retrieve a Stripe Customer for a user.
 * Reuses existing stripe_customer_id if already stored in profile.
 */
export async function getOrCreateCustomer(userId, email, existingCustomerId) {
  if (!stripe) throw new Error('Stripe not configured');
  if (existingCustomerId) {
    try {
      const customer = await stripe.customers.retrieve(existingCustomerId);
      if (!customer.deleted) return customer;
    } catch { /* customer not found, create new */ }
  }
  return stripe.customers.create({
    email,
    metadata: { supabase_user_id: userId },
  });
}

/**
 * Create a Stripe Checkout Session for a subscription.
 * @param {string} userId
 * @param {string} email
 * @param {string} priceId   — STRIPE_PRICE_MONTHLY or STRIPE_PRICE_ANNUAL
 * @param {string|null} existingCustomerId
 * @param {string} successUrl
 * @param {string} cancelUrl
 */
export async function createCheckoutSession({ userId, email, priceId, existingCustomerId, successUrl, cancelUrl }) {
  if (!stripe) throw new Error('Stripe not configured');

  const customer = await getOrCreateCustomer(userId, email, existingCustomerId);

  const session = await stripe.checkout.sessions.create({
    customer: customer.id,
    mode: 'subscription',
    line_items: [{ price: priceId, quantity: 1 }],
    success_url: successUrl,
    cancel_url: cancelUrl,
    allow_promotion_codes: true,
    subscription_data: {
      metadata: { supabase_user_id: userId },
    },
    metadata: { supabase_user_id: userId },
  });

  return { sessionId: session.id, url: session.url, customerId: customer.id };
}

/**
 * Create a Stripe Billing Portal session so users can manage their subscription.
 */
export async function createPortalSession({ customerId, returnUrl }) {
  if (!stripe) throw new Error('Stripe not configured');
  const session = await stripe.billingPortal.sessions.create({
    customer: customerId,
    return_url: returnUrl,
  });
  return session.url;
}

/**
 * Verify and parse a Stripe webhook event from raw body + signature header.
 */
export function constructWebhookEvent(rawBody, sig) {
  if (!stripe || !WEBHOOK_SECRET) throw new Error('Stripe webhook not configured');
  return stripe.webhooks.constructEvent(rawBody, sig, WEBHOOK_SECRET);
}

/**
 * Determine plan tier and expiry from a Stripe subscription object.
 * Returns { plan, subscription_status, plan_expires_at, stripe_price_id }
 */
export function planFromSubscription(sub) {
  if (!sub) return { plan: 'free', subscription_status: 'inactive', plan_expires_at: null, stripe_price_id: null };

  const status = sub.status; // active | trialing | past_due | canceled | unpaid | incomplete
  const priceId = sub.items?.data?.[0]?.price?.id || null;
  // Webhook payloads follow the endpoint's API version, not this client's:
  // from 2025-03-31 on, current_period_end lives on the subscription item.
  const periodEndTs = sub.current_period_end ?? sub.items?.data?.[0]?.current_period_end;
  const periodEnd = periodEndTs
    ? new Date(periodEndTs * 1000).toISOString()
    : null;

  // past_due = a renewal charge failed and Stripe is retrying (Smart Retries,
  // days). Keep Pro meanwhile; once retries run out the subscription moves to
  // unpaid/canceled and the webhook downgrades it.
  const isPaid = ['active', 'trialing', 'past_due'].includes(status);
  const plan = isPaid ? 'pro' : 'free';

  return { plan, subscription_status: status, plan_expires_at: periodEnd, stripe_price_id: priceId };
}

// ── Stripe as the source of truth when the profile row is missing ───────────
// The plan normally reaches Supabase through the webhook. Webhooks that failed
// (e.g. while the profiles table did not exist) or customers who signed up in a
// previous Supabase project leave paying users without a Pro profile. These
// helpers find their subscription by email so access.js can restore it.

const PAID_STATUSES = ['active', 'trialing', 'past_due'];

/** Newest paid subscription of any Stripe customer with this email, or null. */
export async function findPaidSubscriptionByEmail(email) {
  if (!stripe || !email) return null;
  // Stripe's email filter is case-sensitive
  const emails = [...new Set([String(email).trim(), String(email).trim().toLowerCase()])];
  let best = null;
  for (const e of emails) {
    const { data: customers } = await stripe.customers.list({ email: e, limit: 10 });
    for (const c of customers) {
      const { data: subs } = await stripe.subscriptions.list({ customer: c.id, status: 'all', limit: 10 });
      for (const s of subs) {
        if (PAID_STATUSES.includes(s.status) && (!best || s.created > best.created)) best = s;
      }
    }
  }
  return best;
}

/**
 * Point a subscription (and its customer) at this Supabase user, so the next
 * webhooks (renewal, cancellation) update the right profile.
 */
export async function linkSubscriptionToUser(sub, userId) {
  if (!stripe || !sub || !userId) return;
  const customerId = typeof sub.customer === 'string' ? sub.customer : sub.customer?.id;
  await stripe.subscriptions.update(sub.id, { metadata: { supabase_user_id: userId } });
  if (customerId) await stripe.customers.update(customerId, { metadata: { supabase_user_id: userId } });
}

const toIso = (sec) => (sec ? new Date(sec * 1000).toISOString() : null);

function subscriptionRow(s) {
  const item = s.items?.data?.[0];
  const unit = item?.price?.unit_amount;
  return {
    subscriptionId: s.id,
    status: s.status,
    email: s.customer?.email || null,
    interval: item?.price?.recurring?.interval || null,
    intervalCount: item?.price?.recurring?.interval_count || 1,
    amount: unit != null ? (unit * (item.quantity || 1)) / 100 : null,
    currency: item?.price?.currency || null,
    created: toIso(s.created),
    periodEnd: planFromSubscription(s).plan_expires_at,
    cancelAtPeriodEnd: !!s.cancel_at_period_end,
    canceledAt: toIso(s.canceled_at),
    endedAt: toIso(s.ended_at),
    linkedUserId: s.metadata?.supabase_user_id || null,
  };
}

/** Every subscription, any status, with its customer email (admin panel). */
export async function listSubscriptions() {
  if (!stripe) return [];
  const out = [];
  for await (const s of stripe.subscriptions.list({ status: 'all', limit: 100, expand: ['data.customer'] })) {
    out.push(subscriptionRow(s));
  }
  return out;
}

/** Every paid subscription with its customer email (admin report). */
export async function listPaidSubscriptions() {
  return (await listSubscriptions()).filter(s => PAID_STATUSES.includes(s.status));
}

const sinceFilter = (since) => (since ? { created: { gte: Math.floor(new Date(since).getTime() / 1000) } } : {});

/** Paid invoices since a date: what customers were actually charged. */
export async function listPaidInvoices(since) {
  if (!stripe) return [];
  const out = [];
  for await (const inv of stripe.invoices.list({ status: 'paid', limit: 100, ...sinceFilter(since) })) {
    if (!inv.amount_paid) continue;
    out.push({
      id: inv.id,
      number: inv.number || null,
      amount: inv.amount_paid / 100,
      // Tax is null when Stripe Tax is off; subtotal is before tax and discounts
      subtotal: inv.subtotal != null ? inv.subtotal / 100 : null,
      tax: inv.tax != null ? inv.tax / 100 : null,
      currency: inv.currency,
      paidAt: toIso(inv.status_transitions?.paid_at || inv.created),
      email: inv.customer_email || null,
      name: inv.customer_name || null,
      country: inv.customer_address?.country || null,
      reason: inv.billing_reason || null,
      subscriptionId: typeof inv.subscription === 'string' ? inv.subscription : inv.subscription?.id || null,
      pdf: inv.invoice_pdf || null,
      url: inv.hosted_invoice_url || null,
    });
  }
  return out;
}

/** Refunds since a date (subtracted from the monthly revenue). */
export async function listRefunds(since) {
  if (!stripe) return [];
  const out = [];
  for await (const r of stripe.refunds.list({ limit: 100, ...sinceFilter(since) })) {
    if (r.status !== 'succeeded' && r.status !== 'pending') continue;
    out.push({ id: r.id, amount: r.amount / 100, currency: r.currency, created: toIso(r.created) });
  }
  return out;
}

// Money movements that are not income or costs: moving the balance to the bank
const NOT_REVENUE = new Set(['payout', 'payout_reversal', 'transfer', 'transfer_reversal', 'topup', 'topup_reversal']);

/**
 * Balance transactions since a date, in the currency they settle in (what
 * reaches the Stripe balance): charges with their fee, refunds, disputes,
 * Stripe's own fees (Billing, Tax…). Payouts and transfers are left out.
 */
export async function listBalanceTransactions(since) {
  if (!stripe) return [];
  const out = [];
  for await (const t of stripe.balanceTransactions.list({ limit: 100, ...sinceFilter(since) })) {
    const category = t.reporting_category || t.type;
    if (NOT_REVENUE.has(category) || NOT_REVENUE.has(t.type)) continue;
    out.push({
      id: t.id,
      created: toIso(t.created),
      category,
      amount: t.amount / 100,
      fee: t.fee / 100,
      net: t.net / 100,
      currency: t.currency,
    });
  }
  return out;
}
