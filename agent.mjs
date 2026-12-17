export const HTML_LIMIT = 200 * 1024;
export const IDEA_LIMIT = 1_000;
export const STAGES = ['plan', 'build', 'edit', 'repair'];

const htmlRules = `Return only a complete compact HTML document starting with <!doctype html>.
Inline CSS and JS. No network, dependencies, remote assets or other files.
Use one page with working client-side controls. Use Chinese unless asked otherwise.
Prefer concise code. Use localStorage for application records or progress and restore it on load.
Use stable storage keys and tolerate empty or malformed data. Use textContent for user-entered text.
Handle invalid input and give controls accessible labels. Make the main action and its result visible.
Before returning, check that each JavaScript selector targets an element you actually define and that
every requested control is wired to its handler. Use explicit DOM lookups instead of implicit ID globals.
Avoid mock buttons, placeholder copy, fake data sources and unnecessary marketing sections.
Make the first screen usable. Use a consistent visual hierarchy, body text contrast of 4.5:1,
and layouts that fit 375px and 1280px without overlap. Show empty, invalid-input and success feedback.
Controls must have visible labels and be keyboard accessible. In a multi-step flow keep submitted values
in app state when changing views. Each final action must render its requested result in the page itself.
If confirmation requires user-entered values, render them in the confirmation view; do not hide them
with the previous step or rely on an alert. Honor any exact result text and IDs from the requirement.`;
const planSchema = {
  type: 'object', additionalProperties: false, required: ['name', 'features', 'checks'],
  properties: {
    name: { type: 'string' },
    features: { type: 'array', items: { type: 'string' } },
    checks: { type: 'array', items: { type: 'string' } },
  },
};

const stageRules = {
  plan: 'Plan the smallest useful standalone browser app. Output only JSON with name (string), features (array of short strings), checks (array of short strings). Use the user’s language. At most 3 features and 3 checks. No reasoning or Markdown.',
  build: `Build the requested app. A plan, if present, is advisory. Implement the main behaviors completely. ${htmlRules}`,
  edit: `Change the supplied app according to the requested edit. Preserve unrelated working features, design, and all existing localStorage keys and data shape. ${htmlRules}`,
  repair: `Fix the supplied candidate using the reported error and the user’s requirements. Preserve existing features and storage keys where possible. If the candidate is unusable, regenerate the requested app. ${htmlRules}`,
};

export function normalizePlan(value) {
  if (!value || typeof value.name !== 'string' || !value.name.trim()) return null;
  const list = (items) => Array.isArray(items)
    ? items.filter((item) => typeof item === 'string' && item.trim()).slice(0, 3).map((item) => item.trim().slice(0, 140))
    : [];
  const features = list(value.features);
  const checks = list(value.checks);
  if (!features.length || !checks.length) return null;
  return { name: value.name.trim().slice(0, 60), features, checks };
}

export function parsePlan(output) {
  if (typeof output !== 'string') return null;
  try {
    return normalizePlan(JSON.parse(output.trim().replace(/^\`\`\`(?:json)?\s*/i, '').replace(/\s*\`\`\`$/, '')));
  } catch {
    return null;
  }
}

export function extractHtml(output) {
  if (typeof output !== 'string') return null;
  const start = output.search(/<!doctype\s+html\b|<html[\s>]/i);
  const end = output.toLowerCase().lastIndexOf('</html>');
  if (start < 0 || end <= start) return null;
  const html = output.slice(start, end + 7);
  return Buffer.byteLength(html) <= HTML_LIMIT &&
    /^\s*(?:<!doctype\s+html[^>]*>\s*)?<html[\s>]/i.test(html) &&
    /<body[\s>]/i.test(html) && /<\/body\s*>/i.test(html) ? html : null;
}

export function validateRequest(value) {
  if (!value || !STAGES.includes(value.stage) || typeof value.idea !== 'string') return null;
  const { stage, html, issue, originalIdea, plan, demo } = value;
  const idea = value.idea.trim();
  if (!idea || idea.length > IDEA_LIMIT) return null;
  if (html !== undefined && (typeof html !== 'string' || Buffer.byteLength(html) > HTML_LIMIT)) return null;
  if (stage === 'edit' && !extractHtml(html)) return null;
  if (stage === 'repair' && (typeof issue !== 'string' || !issue.trim() || issue.length > 800)) return null;
  if (originalIdea !== undefined && (typeof originalIdea !== 'string' || originalIdea.length > IDEA_LIMIT)) return null;
  const history = value.history || [];
  if (!Array.isArray(history) || history.length > 5 ||
    history.some((item) => typeof item !== 'string' || item.length > IDEA_LIMIT)) return null;
  return { stage, idea, html, issue, originalIdea, history, plan: normalizePlan(plan), demo };
}

export function modelMessages({ stage, idea, plan, html, issue, originalIdea, history }) {
  const context = { idea, ...(plan && { plan }), ...(originalIdea && { originalIdea }), ...(issue && { issue }),
    ...(history?.length && { previousUserInstructions: history }) };
  const description = JSON.stringify(context);
  return [
    { role: 'system', content: stageRules[stage] },
    { role: 'user', content: html ? `${description}\nCurrent HTML:\n${html}` : description },
  ];
}

function parseExtraBody(text) {
  if (!text) return {};
  let value;
  try { value = JSON.parse(text); } catch { /* 下面统一报错，不输出变量内容 */ }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('OPENAI_EXTRA_BODY must be a JSON object');
  return value;
}

export function modelProfile(options = {}) {
  const baseUrl = options.baseUrl || process.env.OPENAI_BASE_URL;
  const provider = options.provider || process.env.MODEL_PROVIDER || (baseUrl ? 'openai' : 'ollama');
  if (!['ollama', 'openai'].includes(provider)) throw new Error('MODEL_PROVIDER must be ollama or openai');
  const native = provider === 'ollama';
  const model = options.model || process.env.OPENAI_MODEL || (native ? 'qwen3:8b' : '');
  const context = Number(options.contextBudget ?? (native ? process.env.OLLAMA_CONTEXT_TOKENS || 16_384 : process.env.OPENAI_CONTEXT_TOKENS));
  const output = Number(options.outputBudget ?? (native ? process.env.OLLAMA_OUTPUT_TOKENS || 3_800 : process.env.OPENAI_OUTPUT_TOKENS));
  const outputParameter = process.env.OPENAI_OUTPUT_PARAMETER || 'max_completion_tokens';
  if (!model || !Number.isSafeInteger(context) || !Number.isSafeInteger(output) || output < 1 || context <= output ||
    (!native && !['max_tokens', 'max_completion_tokens'].includes(outputParameter))) {
    throw new Error('Configure the selected model name, context and output limits. Cloud requires OPENAI_MODEL, OPENAI_CONTEXT_TOKENS and OPENAI_OUTPUT_TOKENS.');
  }
  return { native, model, context, output, planOutput: Math.min(output, 350), outputParameter,
    extraBody: native ? {} : parseExtraBody(process.env.OPENAI_EXTRA_BODY) };
}

export function createModel(options = {}) {
  const { native, model, context, output, planOutput, outputParameter, extraBody } = options.profile || modelProfile(options);
  // Cloud settings may stay in .env while Ollama is selected; they must not redirect local requests.
  const baseUrl = options.baseUrl || (native ? '' : process.env.OPENAI_BASE_URL);
  if (!native && !baseUrl) throw new Error('OPENAI_BASE_URL is required for the cloud model.');
  const host = (baseUrl || process.env.OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/+$/, '');
  const apiKey = options.apiKey ?? (native ? '' : process.env.OPENAI_API_KEY);
  const planTimeout = options.planTimeout || Number(process.env.PLAN_TIMEOUT_MS) || 20_000;
  const buildTimeout = options.timeout || Number(process.env.OPENAI_REQUEST_TIMEOUT_MS) || 240_000;
  const fetchModel = options.fetchModel || fetch;
  return async (stage, messages, signal) => {
    const plan = stage === 'plan';
    const request = {
      ...extraBody, model, messages, stream: false,
      ...(native ? { think: false, options: { num_ctx: context, num_predict: plan ? planOutput : output, temperature: 0.2 } }
        : { [outputParameter]: plan ? planOutput : output }),
    };
    if (native && plan) request.format = planSchema;
    if (!native && plan && process.env.MODEL_JSON_SCHEMA === '1') {
      request.response_format = { type: 'json_schema', json_schema: { name: 'app_plan', strict: true, schema: planSchema } };
    }
    const reply = await fetchModel(`${host}${native ? '/api/chat' : '/chat/completions'}`, {
      method: 'POST',
      redirect: 'error',
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify(request),
      signal: AbortSignal.any([signal, AbortSignal.timeout(plan ? planTimeout : buildTimeout)]),
    });
    if (!reply.ok) {
      const result = await reply.json().catch(() => null);
      if (reply.status === 400 && /context.length|maximum context|context window/i.test(
        `${result?.error?.code || ''} ${result?.error?.message || result?.error || ''}`)) {
        throw Object.assign(new Error('Model context exceeded'), { code: 'context' });
      }
      throw new Error(`Model HTTP ${reply.status}`);
    }
    const result = await reply.json();
    if (result.done_reason === 'length' || result.choices?.[0]?.finish_reason === 'length') return null;
    return native ? result.message?.content : result.choices?.[0]?.message?.content;
  };
}
