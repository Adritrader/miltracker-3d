/**
 * authFetch — fetch() that sends the Supabase access token, for the Pro
 * endpoints the backend now checks itself (history, analytics, cameras, AI intel).
 */
import { supabase } from './supabaseClient.js';

export async function authFetch(url, options = {}) {
  let token = null;
  try {
    const { data } = (await supabase?.auth.getSession()) || {};
    token = data?.session?.access_token || null;
  } catch { /* not logged in / storage blocked */ }
  const headers = { ...(options.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  return fetch(url, { ...options, headers });
}
