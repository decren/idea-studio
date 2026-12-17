const hourMs = 60 * 60 * 1_000;
const dayMs = 24 * hourMs;
const redisScript = `
if tonumber(redis.call('GET', KEYS[2]) or '0') >= tonumber(ARGV[2]) then return 2 end
if tonumber(redis.call('GET', KEYS[1]) or '0') >= tonumber(ARGV[1]) then return 1 end
local hourly = redis.call('INCR', KEYS[1])
if hourly == 1 then redis.call('EXPIRE', KEYS[1], ARGV[3]) end
local daily = redis.call('INCR', KEYS[2])
if daily == 1 then redis.call('EXPIRE', KEYS[2], ARGV[4]) end
return 0`;

export function createLimiter({
  perHour = Number(process.env.RATE_HOURLY_LIMIT) || 60,
  perDay = Number(process.env.RATE_DAILY_LIMIT) || 500,
  redisUrl = process.env.RATE_REDIS_URL,
  redisToken = process.env.RATE_REDIS_TOKEN,
  namespace = process.env.RATE_NAMESPACE || 'idea-workshop',
  requireShared = process.env.PUBLIC_MODE === '1',
  now = Date.now,
  fetchRedis = fetch,
} = {}) {
  let lastHour = -1;
  let lastDay = -1;
  let daily = 0;
  const hourly = new Map();

  return async (visitor) => {
    const time = now();
    const hour = Math.floor(time / hourMs);
    const day = Math.floor(time / dayMs);
    if (redisUrl && redisToken) {
      const bucket = `{${namespace}}`;
      const response = await fetchRedis(redisUrl, {
        method: 'POST',
        headers: { Authorization: `Bearer ${redisToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(['EVAL', redisScript, 2, `${bucket}:h:${hour}:${visitor}`,
          `${bucket}:d:${day}`, perHour, perDay, 3_601, 86_401]),
        signal: AbortSignal.timeout(3_000),
      });
      if (!response.ok) throw new Error('Rate store unavailable');
      const { result } = await response.json();
      if (![0, 1, 2].includes(result)) throw new Error('Unexpected rate store response');
      return ['allowed', 'hourly', 'daily'][result];
    }

    if (requireShared) throw new Error('Public mode requires a shared rate store');
    if (lastHour !== hour) {
      hourly.clear();
      lastHour = hour;
    }
    if (lastDay !== day) {
      daily = 0;
      lastDay = day;
    }
    if (daily >= perDay) return 'daily';
    const count = hourly.get(visitor) || 0;
    if (count >= perHour) return 'hourly';
    hourly.set(visitor, count + 1);
    daily += 1;
    return 'allowed';
  };
}
