import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { encryptTokenVault } from '../server/tokenVault';

async function main() {
  const rl = readline.createInterface({ input, output });
  try {
    console.log('\nInstaBulkDownloader — Encrypted Apify Token Vault Builder (AES-256-GCM + scrypt)\n');

    const tokensRaw = await rl.question('1. Paste Apify tokens (comma or space separated): ');
    const passphrase = await rl.question('2. Choose a strong passphrase (min 12 chars): ');
    const vault = encryptTokenVault(tokensRaw, passphrase);
    const jsonString = JSON.stringify(vault);

    const ghToken = await rl.question(
      '3. Optional: Paste a GitHub token with "gist" scope to save to a Secret Gist (or press Enter to print JSON): '
    );

    if (!ghToken.trim()) {
      console.log('\nEncrypted vault JSON (copy into APIFY_VAULT_DATA):\n');
      console.log(jsonString);
      return;
    }

    const res = await fetch('https://api.github.com/gists', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${ghToken.trim()}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'InstaBulkDownloader-VaultCLI',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        description: 'InstaBulkDownloader Encrypted Apify Token Vault',
        public: false,
        files: {
          'apify-vault.json': {
            content: JSON.stringify(vault, null, 2),
          },
        },
      }),
    });

    const data = (await res.json()) as { id?: string; html_url?: string; message?: string };
    if (!res.ok || !data.id) {
      throw new Error(data.message || `GitHub Gist creation failed (HTTP ${res.status})`);
    }

    console.log('\nSecret GitHub Gist created successfully!');
    console.log('Add these 3 secrets in Settings -> Secrets on any AI Studio project:');
    console.log(`  APIFY_VAULT_GIST_ID=${data.id}`);
    console.log('  GITHUB_GIST_TOKEN=<your gist-scoped GitHub token>');
    console.log('  VAULT_PASSPHRASE=<your passphrase>');
  } finally {
    rl.close();
  }
}

main().catch((err) => {
  console.error('Error:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
