/**
 * LegalModal – full-screen modal for Privacy Policy, Cookie Policy and Terms of Use.
 * Opens via CookieBanner links or FooterLinks component.
 * Styled to match the LiveWar3D dark military HUD aesthetic.
 */

import React from 'react';
import { useDialog } from '../hooks/useDialog.js';
import { openCookieSettings } from '../utils/consent.js';

const SITE = 'livewar3d.com';
const DATE = 'March 9, 2026';            // Terms of Use
const PRIVACY_DATE = 'December 4, 2026';  // Privacy and Cookie policies
const EMAIL = 'legal@livewar3d.com';

// ── Content ───────────────────────────────────────────────────────────────────

const PRIVACY_CONTENT = () => (
  <>
    <Section title="1. Who We Are">
      <P>LiveWar3D (<b>livewar3d.com</b>) is a public military situation-awareness platform. We aggregate publicly available data from open sources (ADS-B feeds, AIS transponders, news, NASA FIRMS) and present it on an interactive 3D globe.</P>
      <P>Contact: <a href={`mailto:${EMAIL}`} className="underline" style={{ color: '#00e5ff' }}>{EMAIL}</a></P>
    </Section>
    <Section title="2. Data We Collect">
      <ul className="list-disc list-inside space-y-1 mt-1">
        <Li><b>Account (optional)</b> — if you create an account we store your email address and, unless you sign in with Google, a password handled by our authentication provider (Supabase; we never see the password). We also keep your plan (free or Pro) and when the account was created.</Li>
        <Li><b>Payments (Pro)</b> — processed by Stripe. We never see or store card details. Stripe tells us your customer ID, the name and email given at checkout, your subscription status and the payments made, so we can turn Pro on and off.</Li>
        <Li><b>Newsletter</b> — your email address, if you subscribe.</Li>
        <Li><b>Preferences in your browser</b> — map filters, map style, tracked aircraft and ships, watch zones and your cookie choice are kept in your browser's <code>localStorage</code>. They are not sent to us.</Li>
        <Li><b>Analytics (only if you allow it)</b> — Google Analytics records the pages you view and the features you use (for example opening an aircraft card or starting a checkout), your approximate location (country, city) and your device and browser. If you do not allow it, Google Analytics runs without cookies.</Li>
        <Li><b>Advertising (free accounts, only if you allow it)</b> — ads are served by Monetag, which may use cookies or similar identifiers and receives your IP address and device details to show and count ads. Pro accounts never load ads.</Li>
        <Li><b>Spam protection</b> — when you create an account, Google reCAPTCHA checks that you are not a bot, using information about your device and how you use the page.</Li>
        <Li><b>Server logs</b> — our backend (hosted on Railway) may log IP addresses in standard access logs for security and debugging purposes. Logs are retained for a maximum of 30 days.</Li>
      </ul>
    </Section>
    <Section title="3. What We Do Not Do">
      <ul className="list-disc list-inside space-y-1">
        <Li>The live map works without an account.</Li>
        <Li>We do not sell your personal data. We share it only with the service providers below, to run the site.</Li>
        <Li>We do not load analytics or advertising cookies unless you allow them.</Li>
      </ul>
    </Section>
    <Section title="4. Service Providers">
      <ul className="list-disc list-inside space-y-1 mt-1">
        <Li><b>Supabase</b> — accounts, sign-in and database</Li>
        <Li><b>Stripe</b> — payments for Pro</Li>
        <Li><b>Google</b> — Analytics (if you allow it), reCAPTCHA, optional sign-in with Google</Li>
        <Li><b>Monetag</b> — ads for free accounts (if you allow advertising)</Li>
        <Li><b>Railway</b> and <b>Vercel</b> — hosting of our server and website</Li>
        <Li><b>YouTube / EarthCam</b> — live video, only when you open a camera or our channel</Li>
      </ul>
      <P>The map shows data from public sources: ADS-B (<b>adsb.lol</b>, <b>adsb.fi</b>), AIS (<b>aisstream.io</b> and public coastal authorities), news (<b>GDELT</b> and news outlets' RSS feeds) and fire data (<b>NASA FIRMS</b>). We do not control these sources and are not responsible for their content or availability.</P>
    </Section>
    <Section title="5. Your Rights (GDPR / CCPA)">
      <P>You have the right to: access any data we hold about you; request correction or deletion, including of your account; withdraw analytics or advertising consent at any time (Cookie Policy → "Change my cookie choice"); lodge a complaint with your local data protection authority.</P>
      <P>To exercise any of these rights, contact us at <a href={`mailto:${EMAIL}`} className="underline" style={{ color: '#00e5ff' }}>{EMAIL}</a>.</P>
    </Section>
    <Section title="6. Data Retention">
      <P>Browser-stored preferences are kept until you clear them or uninstall the app. Server access logs are deleted after 30 days. Account data is kept while the account exists and for 30 days after it is deleted. Payment records are kept by Stripe and for as long as tax law requires. Newsletter addresses are kept until you ask us to remove them.</P>
    </Section>
    <Section title="7. Security">
      <P>All traffic is encrypted via HTTPS/WSS. The backend implements CORS restrictions, rate limiting, and input validation. We follow OWASP best practices.</P>
    </Section>
    <Section title="8. Changes to This Policy">
      <P>We may update this Privacy Policy. The "Last updated" date at the top of this page will reflect any changes. Continued use of the service constitutes acceptance.</P>
    </Section>
  </>
);

const COOKIES_CONTENT = ({ onClose }) => (
  <>
    <Section title="1. What Are Cookies">
      <P>Cookies and similar technologies (such as <code>localStorage</code>) are small pieces of data stored in your browser. LiveWar3D itself keeps its settings in <code>localStorage</code>; Google Analytics and Monetag set cookies only if you allow them.</P>
    </Section>
    <Section title="2. Essential Storage (Always Active)">
      <P>These are required for the application to function correctly:</P>
      <table className="w-full text-xs mt-2 border-collapse">
        <thead>
          <tr style={{ color: '#00ff88', borderBottom: '1px solid rgba(0,255,136,0.2)' }}>
            <Th>Key</Th><Th>Purpose</Th><Th>Retention</Th>
          </tr>
        </thead>
        <tbody style={{ color: '#8a9bb0' }}>
          <tr><Td><code>milt_filters</code>, <code>milt_basemap</code></Td><Td>Map filters and map style</Td><Td>Until cleared</Td></tr>
          <tr><Td><code>milt_tracked</code>, <code>lw3d_watch_v1</code></Td><Td>Tracked aircraft and ships, watch zones</Td><Td>Until cleared</Td></tr>
          <tr><Td><code>sb-…-auth-token</code></Td><Td>Keeps you signed in (only with an account)</Td><Td>Until you sign out</Td></tr>
          <tr><Td><code>lw3d_cookie_consent</code></Td><Td>Your cookie choice</Td><Td>Until cleared</Td></tr>
        </tbody>
      </table>
    </Section>
    <Section title="3. Analytics (Optional)">
      <P>Only if you allow analytics: Google Analytics sets <code>_ga</code> and <code>_ga_*</code> cookies, kept for up to 2 years, to count visits and the features used. Without your permission it runs without cookies.</P>
    </Section>
    <Section title="4. Advertising (Optional, Free Accounts)">
      <P>Only if you allow advertising: free accounts load ads from Monetag, which may set its own cookies or use similar identifiers. Pro accounts never load ads.</P>
    </Section>
    <Section title="5. Third-Party Embeds">
      <P>When you open a live camera feed or our channel (YouTube, EarthCam), that service may set its own cookies subject to its own privacy policy. These feeds only load when you open them.</P>
    </Section>
    <Section title="6. Change Your Choice">
      <P>You can change or withdraw your choice at any time.</P>
      <button
        type="button"
        onClick={() => { onClose?.(); openCookieSettings(); }}
        className="mt-1 font-sans text-[13px] font-medium px-4 py-2 rounded-lg border transition-all hover:opacity-80"
        style={{ color: '#e6edf5', borderColor: 'rgba(0,229,255,0.4)', background: 'rgba(0,229,255,0.08)' }}
      >
        Change my cookie choice
      </button>
    </Section>
  </>
);

const TERMS_CONTENT = () => (
  <>
    <Section title="1. Acceptance">
      <P>By accessing or using LiveWar3D (<b>livewar3d.com</b>) you agree to these Terms of Use. If you do not agree, do not use the service.</P>
    </Section>
    <Section title="2. Description of Service">
      <P>LiveWar3D is a free, read-only situational-awareness tool that aggregates publicly available data from open sources. It is intended for informational and educational purposes only. The service is not affiliated with any government, military organisation, intelligence agency, or defence contractor.</P>
    </Section>
    <Section title="3. Permitted Use">
      <ul className="list-disc list-inside space-y-1">
        <Li>Personal, non-commercial situational awareness and research.</Li>
        <Li>Journalism, academic research, and open-source intelligence (OSINT) analysis.</Li>
        <Li>Educational use in schools, universities, and training institutions.</Li>
      </ul>
    </Section>
    <Section title="4. Prohibited Use">
      <ul className="list-disc list-inside space-y-1">
        <Li>Using the service to plan, facilitate, or support any illegal activity.</Li>
        <Li>Automated scraping or bulk extraction of data without prior written consent.</Li>
        <Li>Re-publishing or commercialising our data aggregation without attribution.</Li>
        <Li>Attempting to disrupt the service, its infrastructure, or backend systems.</Li>
        <Li>Presenting LiveWar3D data as authoritative or official military intelligence.</Li>
      </ul>
    </Section>
    <Section title="5. Data Accuracy Disclaimer">
      <P><b>IMPORTANT:</b> All data displayed is sourced from public, cooperative networks and may be delayed, incomplete, or inaccurate. ADS-B and AIS transponder coverage is not global. Aircraft and vessels may not broadcast their true identity or position. <b>LiveWar3D makes no warranty as to the accuracy, completeness, or fitness for any purpose of the data displayed.</b></P>
      <P>Do not use this service for navigation, operational planning, or any safety-critical decision-making.</P>
    </Section>
    <Section title="6. Intellectual Property">
      <P>The LiveWar3D application code, UI design, and branding are protected by copyright. The underlying tracking data belongs to its respective public-domain or open-license sources. You may share screenshots with attribution to <b>livewar3d.com</b>.</P>
    </Section>
    <Section title="7. Limitation of Liability">
      <P>To the maximum extent permitted by law, LiveWar3D and its operators shall not be liable for any direct, indirect, incidental, or consequential damages arising from use of, or inability to use, this service.</P>
    </Section>
    <Section title="8. Availability">
      <P>We make no guarantee of uptime or continuous availability. The service may be suspended or terminated at any time without notice.</P>
    </Section>
    <Section title="9. Governing Law">
      <P>These terms are governed by applicable law. Disputes shall be resolved in the jurisdiction of the service operator.</P>
    </Section>
    <Section title="10. Contact">
      <P>Questions about these terms: <a href={`mailto:${EMAIL}`} className="underline" style={{ color: '#00e5ff' }}>{EMAIL}</a></P>
    </Section>
  </>
);

// ── Micro-components ──────────────────────────────────────────────────────────

const Section = ({ title, children }) => (
  <div className="mb-6">
    <h3 className="font-sans font-bold text-sm mb-2" style={{ color: '#00ff88' }}>{title}</h3>
    <div className="space-y-2">{children}</div>
  </div>
);

const P = ({ children }) => (
  <p className="font-sans text-xs leading-relaxed" style={{ color: '#c0cfe0' }}>{children}</p>
);

const Li = ({ children }) => (
  <li className="font-sans text-xs leading-relaxed" style={{ color: '#c0cfe0' }}>{children}</li>
);

const Th = ({ children }) => (
  <th className="text-left py-1 px-2 font-sans text-xs font-bold">{children}</th>
);

const Td = ({ children }) => (
  <td className="py-1 px-2 font-sans text-xs border-b" style={{ borderColor: 'rgba(255,255,255,0.05)' }}>{children}</td>
);

// ── Config ────────────────────────────────────────────────────────────────────

const PAGES = {
  privacy: {
    title: 'Privacy Policy',
    subtitle: `Last updated: ${PRIVACY_DATE}`,
    content: PRIVACY_CONTENT,
  },
  cookies: {
    title: 'Cookie Policy',
    subtitle: `Last updated: ${PRIVACY_DATE}`,
    content: COOKIES_CONTENT,
  },
  terms: {
    title: 'Terms of Use',
    subtitle: `Last updated: ${DATE}`,
    content: TERMS_CONTENT,
  },
};

// ── Modal ─────────────────────────────────────────────────────────────────────

const LegalModal = ({ page, onClose }) => {
  const cfg = PAGES[page];

  // Escape, focus trap and focus return (only while a known page is open)
  const dialogRef = useDialog(onClose, { open: !!cfg });

  if (!cfg) return null;
  const Content = cfg.content;

  return (
    <div
      className="fixed inset-0 z-[400] flex items-center justify-center p-4"
      style={{ background: 'rgba(0,0,0,0.80)', backdropFilter: 'blur(8px)' }}
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={cfg.title || 'Legal information'}
        tabIndex={-1}
        className="relative flex flex-col rounded-xl overflow-hidden w-full outline-none"
        style={{
          maxWidth: 720,
          maxHeight: '88vh',
          background: 'rgba(5,8,16,0.98)',
          border: '1px solid rgba(0,255,136,0.2)',
          boxShadow: '0 0 48px rgba(0,229,255,0.06)',
        }}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between px-5 py-3 shrink-0"
          style={{ borderBottom: '1px solid rgba(0,255,136,0.15)', background: 'rgba(0,0,0,0.4)' }}
        >
          <div>
            <div className="font-sans font-bold text-sm tracking-widest" style={{ color: '#00ff88' }}>
              ⬡ LIVEWAR3D — {cfg.title.toUpperCase()}
            </div>
            <div className="font-sans text-xs mt-0.5" style={{ color: '#4a6080' }}>
              {cfg.subtitle}
            </div>
          </div>
          <button
            onClick={onClose}
            className="font-sans text-xl leading-none transition-colors hover:text-white ml-4"
            style={{ color: '#4a6080' }}
            title="Close"
          >&times;</button>
        </div>

        {/* Scrollable content */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          <Content onClose={onClose} />
        </div>

        {/* Footer */}
        <div
          className="shrink-0 flex items-center justify-between px-5 py-2.5"
          style={{ borderTop: '1px solid rgba(0,255,136,0.1)', background: 'rgba(0,0,0,0.3)' }}
        >
          <span className="font-sans text-xs" style={{ color: '#2a3a50' }}>
            {SITE}
          </span>
          <button
            onClick={onClose}
            className="font-sans text-xs px-4 py-1 rounded font-bold transition-all hover:opacity-90"
            style={{ background: '#00ff88', color: '#050810' }}
          >
            CLOSE
          </button>
        </div>
      </div>
    </div>
  );
};

export default LegalModal;
