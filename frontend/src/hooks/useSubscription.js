/**
 * useSubscription.js — Fetches the authenticated user's subscription plan.
 *
 * Reads the plan directly from Supabase (profiles table, RLS "read own profile")
 * using the client-side session. Whether the user is an admin (permanent Pro) is
 * answered by the backend (/api/profile → isAdmin, from the server-only
 * ADMIN_EMAILS variable) so the admin list is never shipped in the bundle.
 *
 * Returns: { profile, plan, isPro, isAdmin, loading, refresh }
 */

import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../utils/supabaseClient.js';
import { BACKEND } from '../utils/config.js';

// The server answers the plan: it checks Stripe when the profile row is missing
// (failed webhooks, customers from the previous Supabase project) and restores
// it. The direct Supabase read below is only a fallback if the API is down.
async function fetchServerProfile() {
  const { data } = await supabase.auth.getSession();
  const token = data?.session?.access_token;
  if (!token) return null;
  const res = await fetch(`${BACKEND}/api/profile`, { headers: { Authorization: `Bearer ${token}` } });
  // isAdmin also comes with a 500 (profiles table unavailable): admin access
  // does not depend on the database
  const body = await res.json().catch(() => null);
  return { ok: res.ok, body };
}

export function useSubscription(authUser) {
  const [profile, setProfile]   = useState(null);
  const [isAdmin, setIsAdmin]   = useState(false);
  const [loading, setLoading]   = useState(false);

  const fetchProfile = useCallback(async (user) => {
    if (!user || !supabase) { setProfile(null); setIsAdmin(false); return; }
    setLoading(true);
    try {
      const server = await fetchServerProfile().catch(() => null);
      setIsAdmin(server?.body?.isAdmin === true);
      if (server?.ok && server.body?.id) { setProfile(server.body); return; }

      const { data, error } = await supabase
        .from('profiles')
        .select('id, plan, stripe_customer_id, stripe_subscription_id, stripe_price_id, subscription_status, plan_expires_at, created_at')
        .eq('id', user.id)
        .single();
      if (error) {
        // Profile row may not exist yet for brand-new users — treat as free
        console.warn('[useSubscription]', error.message);
        setProfile({ id: user.id, plan: 'free', subscription_status: 'inactive' });
      } else {
        setProfile(data);
      }
    } catch (err) {
      console.warn('[useSubscription] fetch error:', err.message);
      setProfile(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchProfile(authUser);
  }, [authUser, fetchProfile]);

  const plan  = profile?.plan || 'free';
  // Dev server only (`vite`): localStorage lw3d_dev_pro=1 previews the Pro UI.
  // import.meta.env.DEV is false in production builds, so this is removed there.
  const devPro = import.meta.env.DEV && (() => { try { return localStorage.getItem('lw3d_dev_pro') === '1'; } catch { return false; } })();
  const isPro = devPro || isAdmin || profile?.isPro === true ||
    (plan === 'pro' && ['active', 'trialing', 'past_due'].includes(profile?.subscription_status || ''));

  return { profile, plan, isPro, isAdmin, loading, refresh: () => fetchProfile(authUser) };
}
