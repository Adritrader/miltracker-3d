/**
 * authFetch — fetch() that sends the Supabase access token, for the Pro
 * endpoints the backend now checks itself (history, analytics, cameras, AI intel).
 */
import { supabase } from './supabaseClient.js';

/** Current Supabase access token, or null when logged out. */
export async function getAccessToken() {
  try {
    const { data } = (await supabase?.auth.getSession()) || {};
    return data?.session?.access_token || null;
  } catch { return null; /* not logged in / storage blocked */ }
}

export async function authFetch(url, options = {}) {
  const token = await getAccessToken();
  const headers = { ...(options.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  return fetch(url, { ...options, headers });
}
