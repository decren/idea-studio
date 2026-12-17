import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { createModel, modelProfile } from './agent.mjs';

const digest = (value) => createHash('sha256').update(value).digest();

export class ModelSettingsError extends Error {}

function gatewayUrl(value) {
  const url = URL.parse(value);
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new ModelSettingsError('网关必须是已授权的 HTTPS API 地址。');
  }
  return url.href.replace(/\/+$/, '');
}

export function createModelAdmin({
  token = process.env.ADMIN_TOKEN,
  path = process.env.ADMIN_CONFIG_PATH || '.private/model-settings.json',
  allowlist = process.env.ADMIN_GATEWAY_URLS?.split(',') || [],
  baseline = {},
  fetchModel,
} = {}) {
  if (!token || token.length < 32) return null;
  const authorization = digest(`Bearer ${token}`);
  const defaults = {
    provider: baseline.provider || process.env.MODEL_PROVIDER || (baseline.baseUrl || process.env.OPENAI_BASE_URL ? 'openai' : 'ollama'),
    baseUrl: baseline.baseUrl || process.env.OPENAI_BASE_URL,
    apiKey: baseline.apiKey ?? process.env.OPENAI_API_KEY,
    model: baseline.model || process.env.OPENAI_MODEL,
    contextBudget: baseline.contextBudget,
    outputBudget: baseline.outputBudget,
  };
  const allowed = new Set(allowlist.filter((value) => value.trim()).map((value) => gatewayUrl(value.trim())));
  if (defaults.provider === 'openai' && defaults.baseUrl?.startsWith('https://')) {
    allowed.add(gatewayUrl(defaults.baseUrl));
  }
  let stored = readFile(path, 'utf8').then((value) => parse(JSON.parse(value), null)).catch((error) => {
    if (error.code !== 'ENOENT') console.error('Model settings unavailable; using environment.');
    return defaults;
  });
  let writes = Promise.resolve();

  function parse(input, current) {
    if (!input || typeof input.baseUrl !== 'string' || input.baseUrl.length > 500) throw new ModelSettingsError('请输入网关地址。');
    const baseUrl = gatewayUrl(input.baseUrl);
    if (!allowed.has(baseUrl)) throw new ModelSettingsError('该网关未加入部署环境的允许列表。');
    const model = typeof input.model === 'string' ? input.model.trim() : '';
    if (!model || model.length > 180 || /\s/.test(model)) throw new ModelSettingsError('请输入有效的模型 ID。');
    const contextBudget = input.contextBudget;
    const outputBudget = input.outputBudget;
    if (!Number.isSafeInteger(contextBudget) || !Number.isSafeInteger(outputBudget) ||
      outputBudget < 1 || contextBudget <= outputBudget || contextBudget > 10_000_000) {
      throw new ModelSettingsError('请检查上下文和输出上限。');
    }
    const typed = input.apiKey ?? '';
    if (typeof typed !== 'string' || typed.length > 4096 || /[\r\n]/.test(typed)) throw new ModelSettingsError('API Key 格式无效。');
    const sameGateway = current?.baseUrl?.replace(/\/+$/, '') === baseUrl && current.provider === 'openai';
    // Gateway changes never forward the old gateway's credential.
    const apiKey = input.clearKey === true ? '' : typed.trim() || (sameGateway ? current.apiKey || '' : '');
    return { provider: 'openai', baseUrl, model, contextBudget, outputBudget, apiKey };
  }

  function redact(config) {
    const profile = modelProfile(config);
    return {
      provider: config.provider,
      baseUrl: config.provider === 'openai' ? config.baseUrl || '' : '',
      model: profile.model, contextBudget: profile.context, outputBudget: profile.output,
      keyConfigured: Boolean(config.apiKey), allowedGateways: [...allowed],
    };
  }

  return {
    authorize(header) {
      return typeof header === 'string' && timingSafeEqual(digest(header), authorization);
    },
    current: () => stored,
    async view() { return redact(await stored); },
    save(input) {
      const operation = writes.then(async () => {
        const next = parse(input, await stored);
        await mkdir(dirname(path), { recursive: true, mode: 0o700 });
        const temporary = `${path}.${randomUUID()}.tmp`;
        try {
          await writeFile(temporary, JSON.stringify(next), { mode: 0o600, flag: 'wx' });
          await rename(temporary, path);
        } finally {
          await rm(temporary, { force: true });
        }
        stored = Promise.resolve(next);
        return redact(next);
      });
      writes = operation.catch(() => {});
      return operation;
    },
    async probe(input) {
      const config = parse(input, await stored);
      const requestModel = createModel({ ...config, fetchModel, planTimeout: 15_000 });
      const result = await requestModel('plan', [{ role: 'user', content: 'Reply with OK.' }], new AbortController().signal);
      if (typeof result !== 'string' || !result.trim()) throw new Error('The gateway did not return a text response.');
    },
  };
}
