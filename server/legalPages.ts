const APP_NAME = 'Property Video Vault';
const UPDATED_DATE = 'December 25, 2026';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getContactLine(): string {
  const email = (process.env.SUPPORT_EMAIL || process.env.CONTACT_EMAIL || '').trim();
  if (email) {
    const safe = escapeHtml(email);
    return `For questions or deletion requests, contact <a href="mailto:${safe}">${safe}</a>.`;
  }
  return 'For questions or deletion requests, contact the administrator of this deployment directly.';
}

function wrapPage(title: string, bodyHtml: string): string {
  const safeTitle = escapeHtml(`${title} — ${APP_NAME}`);
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${safeTitle}</title>
  <style>
    :root { color-scheme: light dark; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      line-height: 1.6;
      background: Canvas;
      color: CanvasText;
    }
    main {
      max-width: 720px;
      margin: 0 auto;
      padding: 48px 20px 64px;
    }
    h1 { font-size: 1.75rem; margin: 0 0 6px; letter-spacing: -0.02em; }
    h2 { font-size: 1.1rem; margin: 28px 0 8px; }
    p, li { font-size: 0.96rem; opacity: 0.9; }
    ul { padding-left: 20px; }
    .meta { font-size: 0.85rem; opacity: 0.65; margin-bottom: 28px; }
    nav { margin-top: 40px; padding-top: 20px; border-top: 1px solid rgba(128,128,128,0.25); font-size: 0.9rem; display: flex; gap: 18px; }
    a { color: inherit; text-underline-offset: 3px; }
  </style>
</head>
<body>
  <main>
    <h1>${escapeHtml(title)}</h1>
    <p class="meta">${escapeHtml(APP_NAME)} · Last updated ${escapeHtml(UPDATED_DATE)}</p>
    ${bodyHtml}
    <nav>
      <a href="/">Back to App</a>
      <a href="/terms">Terms of Service</a>
      <a href="/privacy">Privacy Policy</a>
    </nav>
  </main>
</body>
</html>`;
}

export function renderTermsOfServiceHtml(): string {
  return wrapPage(
    'Terms of Service',
    `
    <p>These Terms of Service govern your use of <strong>${escapeHtml(APP_NAME)}</strong>, a private media library and draft management workspace designed to organize video assets and send authorized uploads to connected accounts.</p>

    <h2>1. Authorized Use</h2>
    <ul>
      <li>You may only connect social media accounts that you own or are explicitly authorized to manage.</li>
      <li>You are solely responsible for ensuring you have the rights and permissions to store, organize, and publish any videos you manage through this application.</li>
      <li>You agree to comply with all applicable laws and the terms and community guidelines of connected third-party platforms, including TikTok.</li>
    </ul>

    <h2>2. Third-Party Integrations</h2>
    <p>When you connect a TikTok account, authentication is handled directly through TikTok&rsquo;s official OAuth flow. We do not collect or store your TikTok password. Features such as draft/inbox uploads depend on TikTok&rsquo;s API availability, rate limits, and platform policies.</p>

    <h2>3. Storage &amp; Availability</h2>
    <p>Media stored in the private cloud vault is maintained for your convenience and deduplication tracking. You remain responsible for keeping backups of any critical files. Service availability may change without prior notice.</p>

    <h2>4. Disconnection &amp; Termination</h2>
    <p>You may disconnect any linked account at any time inside the application or directly from your TikTok account&rsquo;s security and app-permissions settings.</p>

    <h2>5. Disclaimer</h2>
    <p>This service is provided &ldquo;as is&rdquo; without warranties of any kind. To the maximum extent permitted by law, the operator is not liable for indirect damages, platform enforcement actions, or lost content.</p>

    <h2>6. Contact</h2>
    <p>${getContactLine()}</p>
    `
  );
}

export function renderPrivacyPolicyHtml(): string {
  return wrapPage(
    'Privacy Policy',
    `
    <p><strong>${escapeHtml(APP_NAME)}</strong> respects your privacy. This policy explains what data is processed when you use the application and connect a TikTok account.</p>

    <h2>1. Information We Access</h2>
    <ul>
      <li><strong>Basic account details (<code>user.info.basic</code>):</strong> Your connected account&rsquo;s display name, handle, avatar URL, and unique platform identifier so you can tell multiple connected accounts apart.</li>
      <li><strong>Draft/Inbox upload permission (<code>video.upload</code>):</strong> Used solely to send videos that you explicitly select from your private cloud vault into your connected TikTok account&rsquo;s Inbox/Drafts.</li>
      <li><strong>Vault metadata:</strong> File titles, captions, thumbnails, storage keys, duplicate-prevention hashes (SHA-256), and posting workflow status.</li>
    </ul>
    <p>We <strong>never</strong> receive or store your TikTok password, and we do not sell, rent, or share your data with advertisers or data brokers.</p>

    <h2>2. How Data Is Stored &amp; Protected</h2>
    <ul>
      <li>Connected account tokens and API credentials are stored strictly server-side in a private, access-controlled database and environment configuration.</li>
      <li>Uploaded video files are stored in private cloud object storage and streamed only through authenticated server routes.</li>
    </ul>

    <h2>3. Data Retention &amp; Deletion</h2>
    <ul>
      <li>You can delete stored video files from the cloud vault at any time while optionally keeping a lightweight hash record to prevent duplicate downloads.</li>
      <li>To disconnect TikTok and stop all API access immediately, remove the app from your TikTok account under <em>Settings &amp; privacy &rarr; Security &rarr; Manage app permissions</em>, or disconnect it inside the app&rsquo;s Settings page.</li>
    </ul>

    <h2>4. Third-Party Services</h2>
    <p>Depending on deployment configuration, the application uses Supabase (database and private fallback storage) and Cloudflare R2 (private object storage) to persist vault metadata and video files.</p>

    <h2>5. Changes &amp; Contact</h2>
    <p>This policy may be updated as features evolve. ${getContactLine()}</p>
    `
  );
}
