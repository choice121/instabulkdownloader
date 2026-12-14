import crypto from 'node:crypto';

export interface EncryptedVaultPayload {
  v: 1;
  alg: 'aes-256-gcm-scrypt';
  salt: string;
  iv: string;
  tag: string;
  data: string;
}

const SCRYPT_OPTIONS: crypto.ScryptOptions = {
  N: 16384,
  r: 8,
  p: 1,
};

export function parseTokenList(raw: string): string[] {
  const seen = new Set<string>();
  const tokens: string[] = [];
  for (const part of String(raw || '').split(/[\s,;]+/)) {
    const trimmed = part.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      tokens.push(trimmed);
    }
  }
  return tokens;
}

export function encryptTokenVault(tokensRaw: string, passphrase: string): EncryptedVaultPayload {
  const pass = String(passphrase || '');
  if (pass.length < 12) {
    throw new Error('Passphrase must be at least 12 characters long.');
  }

  const tokens = parseTokenList(tokensRaw);
  if (tokens.length === 0) {
    throw new Error('At least one token is required to create a vault.');
  }

  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(pass, salt, 32, SCRYPT_OPTIONS);

  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = JSON.stringify({ tokens });
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return {
    v: 1,
    alg: 'aes-256-gcm-scrypt',
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: encrypted.toString('base64'),
  };
}

export function decryptTokenVault(payloadInput: string | EncryptedVaultPayload, passphrase: string): string[] {
  const pass = String(passphrase || '');
  if (pass.length < 12) {
    throw new Error('VAULT_PASSPHRASE must be at least 12 characters long.');
  }

  const payload: EncryptedVaultPayload =
    typeof payloadInput === 'string' ? (JSON.parse(payloadInput) as EncryptedVaultPayload) : payloadInput;

  if (!payload || payload.v !== 1 || payload.alg !== 'aes-256-gcm-scrypt') {
    throw new Error('Unsupported encrypted vault format.');
  }

  const salt = Buffer.from(payload.salt, 'base64');
  const iv = Buffer.from(payload.iv, 'base64');
  const tag = Buffer.from(payload.tag, 'base64');
  const ciphertext = Buffer.from(payload.data, 'base64');

  const key = crypto.scryptSync(pass, salt, 32, SCRYPT_OPTIONS);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);

  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  const parsed = JSON.parse(decrypted) as { tokens?: unknown };
  if (!Array.isArray(parsed.tokens)) {
    throw new Error('Decrypted vault payload is malformed.');
  }

  return parsed.tokens.map((t) => String(t).trim()).filter(Boolean);
}

export async function loadTokensFromRemoteVault(): Promise<string[]> {
  const passphrase = process.env.VAULT_PASSPHRASE;
  if (!passphrase) return [];

  // Option A: Inline encrypted vault JSON in APIFY_VAULT_DATA env var
  const inlineVault = process.env.APIFY_VAULT_DATA;
  if (inlineVault) {
    return decryptTokenVault(inlineVault, passphrase);
  }

  // Option B: Encrypted vault file stored in a Private/Secret GitHub Gist
  const gistId = process.env.APIFY_VAULT_GIST_ID;
  const gistToken = process.env.GITHUB_GIST_TOKEN;
  if (!gistId || !gistToken) return [];

  if (!/^[a-f0-9]+$/i.test(gistId.trim())) {
    throw new Error('Invalid APIFY_VAULT_GIST_ID format.');
  }

  const res = await fetch(`https://api.github.com/gists/${gistId.trim()}`, {
    headers: {
      Authorization: `Bearer ${gistToken.trim()}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'InstaBulkDownloader-Vault',
    },
  });

  if (!res.ok) {
    throw new Error(`Failed to fetch encrypted vault Gist (HTTP ${res.status}).`);
  }

  const gist = (await res.json()) as {
    files?: Record<string, { content?: string }>;
  };

  const files = gist.files || {};
  const targetFile =
    files['apify-vault.json'] ||
    Object.values(files).find((f) => f?.content && f.content.includes('"aes-256-gcm-scrypt"'));

  if (!targetFile?.content) {
    throw new Error('Encrypted vault file (apify-vault.json) not found in Gist.');
  }

  return decryptTokenVault(targetFile.content, passphrase);
}
