import fs from 'node:fs';
import path from 'node:path';
import {
  isSupabaseConfigured,
  loadApifyTokensFromCloud,
  saveApifyTokensToCloud,
} from './supabaseSync';
import { loadTokensFromRemoteVault, parseTokenList } from './tokenVault';

export type TokenStatus = 'active' | 'exhausted' | 'cooldown' | 'invalid';

export interface PoolTokenState {
  index: number;
  token: string;
  masked: string;
  status: TokenStatus;
  cooldownUntil: number;
  exhaustedAt: number | null;
  successCount: number;
  failCount: number;
  lastError?: string;
}

export interface RunStartInfo {
  runId: string;
  token: string;
  actorId: string;
}

function maskToken(token: string): string {
  if (token.length <= 12) return '***';
  return `${token.slice(0, 10)}...${token.slice(-5)}`;
}

function createAbortError(message = 'Operation aborted'): Error {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

function collectTokensFromEnv(extraTokens: string[] = []): string[] {
  const seen = new Set<string>();
  const ordered: string[] = [];

  const pushToken = (raw?: string) => {
    if (!raw) return;
    for (const trimmed of parseTokenList(raw)) {
      if (!seen.has(trimmed)) {
        seen.add(trimmed);
        ordered.push(trimmed);
      }
    }
  };

  pushToken(process.env.APIFY_API_TOKENS);
  pushToken(process.env.APIFY_API_TOKEN);
  pushToken(process.env.APIFY_TOKEN);

  const numberedKeys = Object.keys(process.env)
    .filter((key) => /^APIFY_(?:API_)?TOKEN_\d+$/i.test(key))
    .sort((a, b) => {
      const na = parseInt(a.match(/\d+$/)?.[0] || '0', 10);
      const nb = parseInt(b.match(/\d+$/)?.[0] || '0', 10);
      return na - nb;
    });

  for (const key of numberedKeys) {
    pushToken(process.env[key]);
  }

  for (const t of extraTokens) {
    if (t && !seen.has(t)) {
      seen.add(t);
      ordered.push(t);
    }
  }

  return ordered;
}

function classifyApifyError(
  status: number,
  bodyText: string
): { isExhausted: boolean; isInvalid: boolean; isRateLimit: boolean } {
  const lower = bodyText.toLowerCase();

  if (status === 401 || lower.includes('user-or-token-not-found') || lower.includes('invalid token')) {
    return { isExhausted: false, isInvalid: true, isRateLimit: false };
  }

  if (
    status === 402 ||
    lower.includes('not-enough-usage') ||
    lower.includes('usage-limit-exceeded') ||
    lower.includes('monthly-usage-exceeded') ||
    lower.includes('platform-feature-disabled') ||
    lower.includes('insufficient') ||
    lower.includes('out of credits') ||
    lower.includes('exceeded') ||
    lower.includes('payment') ||
    (lower.includes('limit') && status === 403)
  ) {
    return { isExhausted: true, isInvalid: false, isRateLimit: false };
  }

  if (status === 429 || lower.includes('rate-limit') || lower.includes('too many requests')) {
    return { isExhausted: false, isInvalid: false, isRateLimit: true };
  }

  return { isExhausted: false, isInvalid: false, isRateLimit: false };
}

class ApifyTokenPool {
  private states: PoolTokenState[] = [];
  private vaultTokens: string[] = [];
  private cloudTokens: string[] = [];
  private runtimeTokens: string[] = [];
  private vaultLoaded = false;
  private vaultError: string | null = null;
  private activeCursor = 0;

  constructor() {
    this.reloadFromEnv();
  }

  private persistTokensLocally(tokens: string[]): void {
    try {
      const envPath = path.resolve(process.cwd(), '.env');
      const existing = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
      const lines = existing
        .split(/\r?\n/)
        .filter((l) => l.trim() && !l.startsWith('APIFY_API_TOKENS='));
      lines.push(`APIFY_API_TOKENS=${tokens.join(',')}`);
      fs.writeFileSync(envPath, `${lines.join('\n')}\n`, 'utf8');
      process.env.APIFY_API_TOKENS = tokens.join(',');
    } catch {
      // ignore if filesystem is read-only
    }
  }

  async addRuntimeToken(token: string): Promise<void> {
    const trimmed = String(token || '').trim();
    if (trimmed && !this.runtimeTokens.includes(trimmed)) {
      this.runtimeTokens.push(trimmed);
      this.reloadFromEnv();
      const all = this.states.map((s) => s.token);
      this.persistTokensLocally(all);
      if (isSupabaseConfigured()) {
        await saveApifyTokensToCloud(all).catch(() => {});
      }
    }
  }

  async initVault(forceReload = false): Promise<void> {
    if (this.vaultLoaded && !forceReload) return;
    this.vaultLoaded = true;
    try {
      const unlocked = await loadTokensFromRemoteVault();
      if (unlocked.length > 0) {
        this.vaultTokens = unlocked;
        this.vaultError = null;
      }
    } catch (err) {
      this.vaultError = err instanceof Error ? err.message : 'Failed to unlock encrypted vault.';
    }

    if (isSupabaseConfigured()) {
      try {
        const fromCloud = await loadApifyTokensFromCloud();
        if (fromCloud.length > 0) {
          this.cloudTokens = fromCloud;
        }
        this.reloadFromEnv();
        const mergedAll = this.states.map((s) => s.token);
        const cloudSet = new Set(fromCloud);
        const hasNewLocalTokens = mergedAll.some((t) => !cloudSet.has(t));
        if (mergedAll.length > 0 && hasNewLocalTokens) {
          await saveApifyTokensToCloud(mergedAll);
        }
        return;
      } catch {
        // non-fatal if Supabase is temporarily unreachable
      }
    }

    this.reloadFromEnv();
  }

  reloadFromEnv(): void {
    const tokens = collectTokensFromEnv([
      ...this.vaultTokens,
      ...this.cloudTokens,
      ...this.runtimeTokens,
    ]);
    const existingMap = new Map(this.states.map((s) => [s.token, s]));
    this.states = tokens.map((token, idx) => {
      const prev = existingMap.get(token);
      if (prev) {
        return { ...prev, index: idx };
      }
      return {
        index: idx,
        token,
        masked: maskToken(token),
        status: 'active',
        cooldownUntil: 0,
        exhaustedAt: null,
        successCount: 0,
        failCount: 0,
      };
    });
    if (this.activeCursor >= this.states.length) {
      this.activeCursor = 0;
    }
  }

  resetPoolStatuses(): void {
    for (const s of this.states) {
      if (s.status !== 'invalid') {
        s.status = 'active';
        s.cooldownUntil = 0;
        s.exhaustedAt = null;
        s.lastError = undefined;
      }
    }
    this.activeCursor = 0;
  }

  hasTokens(): boolean {
    if (this.states.length === 0) {
      this.reloadFromEnv();
    }
    return this.states.length > 0;
  }

  getSummary(): {
    configured: boolean;
    vaultConfigured: boolean;
    vaultError: string | null;
    totalTokens: number;
    activeTokens: number;
    exhaustedTokens: number;
    tokens: Array<{
      index: number;
      masked: string;
      status: TokenStatus;
      successCount: number;
      failCount: number;
      cooldownUntil?: number;
      lastError?: string;
    }>;
  } {
    this.reloadFromEnv();
    const now = Date.now();
    for (const s of this.states) {
      if (s.status === 'cooldown' && s.cooldownUntil <= now) {
        s.status = 'active';
      }
    }
    const vaultConfigured = Boolean(
      process.env.VAULT_PASSPHRASE &&
        (process.env.APIFY_VAULT_DATA || (process.env.APIFY_VAULT_GIST_ID && process.env.GITHUB_GIST_TOKEN))
    );
    return {
      configured: this.states.length > 0,
      vaultConfigured,
      vaultError: this.vaultError,
      totalTokens: this.states.length,
      activeTokens: this.states.filter((s) => s.status === 'active').length,
      exhaustedTokens: this.states.filter((s) => s.status === 'exhausted' || s.status === 'invalid').length,
      tokens: this.states.map((s) => ({
        index: s.index + 1,
        masked: s.masked,
        status: s.status,
        successCount: s.successCount,
        failCount: s.failCount,
        cooldownUntil: s.cooldownUntil > now ? s.cooldownUntil : undefined,
        lastError: s.lastError,
      })),
    };
  }

  async abortRun(runId: string, token: string): Promise<void> {
    if (!runId || !token) return;
    try {
      await fetch(
        `https://api.apify.com/v2/actor-runs/${encodeURIComponent(runId)}/abort?token=${encodeURIComponent(token)}`,
        { method: 'POST' }
      );
    } catch {
      // best-effort abort on Apify
    }
  }

  private getNextCandidate(triedIndices: Set<number>): PoolTokenState | null {
    this.reloadFromEnv();
    if (this.states.length === 0) return null;

    const now = Date.now();
    for (const state of this.states) {
      if (state.status === 'cooldown' && state.cooldownUntil <= now) {
        state.status = 'active';
      }
    }

    for (let offset = 0; offset < this.states.length; offset++) {
      const idx = (this.activeCursor + offset) % this.states.length;
      if (triedIndices.has(idx)) continue;
      const candidate = this.states[idx];
      if (candidate.status === 'active') {
        this.activeCursor = idx;
        return candidate;
      }
    }

    const cooldownCandidates = this.states
      .filter((s) => s.status === 'cooldown' && !triedIndices.has(s.index))
      .sort((a, b) => a.cooldownUntil - b.cooldownUntil);

    if (cooldownCandidates.length > 0) {
      this.activeCursor = cooldownCandidates[0].index;
      return cooldownCandidates[0];
    }

    return null;
  }

  private markFailure(state: PoolTokenState, status: number, message: string): boolean {
    state.failCount += 1;
    state.lastError = message;

    const classification = classifyApifyError(status, message);
    if (classification.isInvalid) {
      state.status = 'invalid';
      this.advanceCursor(state.index);
      return true;
    }
    if (classification.isExhausted) {
      state.status = 'exhausted';
      state.exhaustedAt = Date.now();
      this.advanceCursor(state.index);
      return true;
    }
    if (classification.isRateLimit) {
      state.status = 'cooldown';
      state.cooldownUntil = Date.now() + 60_000;
      this.advanceCursor(state.index);
      return true;
    }
    return false;
  }

  private advanceCursor(failedIdx: number): void {
    if (this.states.length > 1) {
      this.activeCursor = (failedIdx + 1) % this.states.length;
    }
  }

  async runActor<T = Record<string, unknown>>(
    actorId: string,
    input: Record<string, unknown>,
    options: {
      timeoutSecs?: number;
      memoryMbytes?: number;
      onItems?: (items: T[]) => void;
      signal?: AbortSignal;
      onRunStart?: (info: RunStartInfo) => void;
    } = {}
  ): Promise<T[]> {
    if (options.signal?.aborted) {
      throw createAbortError('Job cancelled');
    }

    await this.initVault();
    if (!this.hasTokens()) {
      throw new Error(
        this.vaultError ||
          'APIFY_NOT_CONFIGURED: No Apify API tokens found. Add APIFY_API_TOKENS (or VAULT_PASSPHRASE + encrypted vault settings) in Settings → Secrets.'
      );
    }

    const timeoutSecs = options.timeoutSecs ?? 120;
    const memoryMbytes = options.memoryMbytes ?? 1024;
    const tried = new Set<number>();
    let lastErr: Error | null = null;

    while (tried.size < this.states.length) {
      if (options.signal?.aborted) {
        throw createAbortError('Job cancelled');
      }
      const candidate = this.getNextCandidate(tried);
      if (!candidate) break;
      tried.add(candidate.index);

      try {
        const items = await this.executeActorWithToken<T>(
          candidate,
          actorId,
          input,
          timeoutSecs,
          memoryMbytes,
          options.onItems,
          options.signal,
          options.onRunStart
        );
        candidate.successCount += 1;
        candidate.status = 'active';
        return items;
      } catch (err: unknown) {
        if (options.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
          throw err instanceof Error ? err : createAbortError();
        }
        const errorObj = err instanceof Error ? err : new Error(String(err));
        lastErr = errorObj;
        const httpStatus = (err as { status?: number })?.status ?? 0;
        const rotated = this.markFailure(candidate, httpStatus, errorObj.message);

        if (!rotated && tried.size >= this.states.length) {
          throw errorObj;
        }
      }
    }

    throw lastErr || new Error('All configured Apify API tokens are out of credits or unavailable.');
  }

  private async executeActorWithToken<T>(
    state: PoolTokenState,
    actorId: string,
    input: Record<string, unknown>,
    timeoutSecs: number,
    memoryMbytes: number,
    onItems?: (items: T[]) => void,
    signal?: AbortSignal,
    onRunStart?: (info: RunStartInfo) => void
  ): Promise<T[]> {
    const startUrl = `https://api.apify.com/v2/acts/${encodeURIComponent(actorId)}/runs?token=${encodeURIComponent(state.token)}&memory=${memoryMbytes}&timeout=${timeoutSecs}&waitForFinish=3`;

    const startRes = await fetch(startUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
      signal,
    });

    if (!startRes.ok) {
      const errText = await startRes.text();
      const err = new Error(`Apify HTTP ${startRes.status}: ${errText.slice(0, 300)}`) as Error & { status?: number };
      err.status = startRes.status;
      throw err;
    }

    const startJson = (await startRes.json()) as {
      data?: {
        id: string;
        status: string;
        defaultDatasetId: string;
        statusMessage?: string;
      };
    };

    let run = startJson.data;
    if (!run?.id) {
      throw new Error('Invalid Apify run response');
    }

    onRunStart?.({ runId: run.id, token: state.token, actorId });

    if (signal?.aborted) {
      void this.abortRun(run.id, state.token);
      throw createAbortError('Job cancelled');
    }

    const onAbort = () => {
      void this.abortRun(run!.id, state.token);
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    try {
      const deadline = Date.now() + (timeoutSecs + 30) * 1000;
      let lastCount = 0;

      const fetchDatasetItems = async (): Promise<T[]> => {
        const itemsRes = await fetch(
          `https://api.apify.com/v2/datasets/${encodeURIComponent(run!.defaultDatasetId)}/items?token=${encodeURIComponent(state.token)}&clean=true&format=json`,
          { signal }
        );
        if (!itemsRes.ok) {
          const errText = await itemsRes.text();
          const err = new Error(`Apify dataset HTTP ${itemsRes.status}: ${errText.slice(0, 300)}`) as Error & {
            status?: number;
          };
          err.status = itemsRes.status;
          throw err;
        }
        const data = (await itemsRes.json()) as T[];
        return Array.isArray(data) ? data : [];
      };

      while (run.status === 'READY' || run.status === 'RUNNING') {
        if (signal?.aborted) {
          throw createAbortError('Job cancelled');
        }
        if (Date.now() > deadline) {
          void this.abortRun(run.id, state.token);
          throw new Error('Apify actor run timed out waiting for completion.');
        }

        if (onItems && run.defaultDatasetId) {
          try {
            const partial = await fetchDatasetItems();
            if (partial.length > lastCount) {
              lastCount = partial.length;
              onItems(partial);
            }
          } catch (e) {
            if (signal?.aborted || (e instanceof Error && e.name === 'AbortError')) throw e;
          }
        }

        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => {
            signal?.removeEventListener('abort', abortSleep);
            resolve();
          }, 1600);
          const abortSleep = () => {
            clearTimeout(timer);
            reject(createAbortError('Job cancelled'));
          };
          signal?.addEventListener('abort', abortSleep, { once: true });
        });

        const pollRes = await fetch(
          `https://api.apify.com/v2/actor-runs/${encodeURIComponent(run.id)}?token=${encodeURIComponent(state.token)}`,
          { signal }
        );
        if (!pollRes.ok) {
          const errText = await pollRes.text();
          const err = new Error(`Apify poll HTTP ${pollRes.status}: ${errText.slice(0, 300)}`) as Error & {
            status?: number;
          };
          err.status = pollRes.status;
          throw err;
        }
        const pollJson = (await pollRes.json()) as { data?: typeof run };
        if (pollJson.data) run = pollJson.data;
      }

      if (run.status === 'ABORTED' || run.status === 'ABORTING') {
        throw createAbortError('Run aborted');
      }

      if (run.status === 'TIMED-OUT') {
        try {
          const partialOnTimeout = await fetchDatasetItems();
          if (partialOnTimeout.length > 0) {
            if (onItems && partialOnTimeout.length > lastCount) {
              onItems(partialOnTimeout);
            }
            return partialOnTimeout;
          }
        } catch {
          // fall through to error
        }
      }

      if (run.status !== 'SUCCEEDED') {
        const reason = run.statusMessage || `Run finished with status ${run.status}`;
        const classification = classifyApifyError(0, reason);
        const err = new Error(reason) as Error & { status?: number };
        if (classification.isExhausted) err.status = 402;
        else if (classification.isRateLimit) err.status = 429;
        throw err;
      }

      const finalItems = await fetchDatasetItems();
      if (onItems && finalItems.length > lastCount) {
        onItems(finalItems);
      }
      return finalItems;
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  }
}

export const apifyPool = new ApifyTokenPool();
