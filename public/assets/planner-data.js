import { addDays, HOUR_MS, localParts, validCity, validDate } from './planner-calendar.js';

// The upstream Chinese index distinguishes 东京 (e.g. Jiangsu) and 東京 (Japan).
// Preserve the user's matches and add the alternate spelling only if necessary.
// Do not bake coordinates or forecasts into the display layer.
export async function cityMatches(query, lookup, signal) {
  const term = query.normalize('NFKC').trim().replace(/\s+/g, ' ');
  const tokyo = /^(?:日本\s*)?[东東]京(?:都|市)?$/.test(term);
  const matches = await lookup(term);
  let stale = Boolean(matches.stale);
  const results = matches.cities.filter(validCity);
  const isTokyo = city => city.timezone === 'Asia/Tokyo' && city.id === '1850147';
  if (tokyo && !results.some(isTokyo) && term !== '東京' && !signal?.aborted) {
    try {
      const alternate = await lookup('東京');
      results.push(...alternate.cities.filter(validCity));
      if (alternate.stale) stale = true;
    } catch (error) {
      if (signal?.aborted || !results.length) throw error;
    }
  }
  const cities = [...new Map(results.map(city => [city.id, city])).values()];
  if (tokyo) {
    cities.sort((a, b) => Number(isTokyo(b)) - Number(isTokyo(a)));
    if (isTokyo(cities[0] || {})) cities[0] = { ...cities[0], name: '东京' };
  }
  return { cities, stale };
}

// Re-check both origin and dates on cache reads, not just on the original fetch.
export function validatedForecast(payload, { start, end, latitude, longitude, timezone, kind }, now) {
  const updated = Date.parse(payload?.updatedAt);
  const age = now - updated;
  const correctEnd = end ? payload?.end === end
    : validDate(payload?.end) && payload.end >= start && payload.end <= addDays(start, 15);
  if (!payload || payload.latitude !== latitude || payload.longitude !== longitude ||
      payload.timezone !== timezone || payload.start !== start || !correctEnd ||
      !Array.isArray(payload.data) || !payload.data.length) {
    throw new Error('预报与本次查询条件不一致');
  }
  if (!Number.isFinite(age) || age < -300_000 || age >= 48 * HOUR_MS) {
    throw new Error('预报时间缺失或已过期，请重新获取。');
  }
  if (kind === 'daily') {
    const seen = new Set();
    const data = payload.data.filter(day => {
      if (!validDate(day?.date) || day.date < start || day.date > payload.end ||
          !Number.isInteger(day.n) || day.n < 0 || seen.has(day.date)) return false;
      seen.add(day.date);
      return true;
    }).sort((a, b) => a.date.localeCompare(b.date));
    const valid = data.filter(day => day.n > 0);
    if (!valid.length) throw new Error('当前没有可用的当地预报。');
    // Drop padding at the edges. Leave interior gaps visible and never splice
    // two disconnected stretches into a continuous trip.
    const first = valid[0].date;
    const last = valid.at(-1).date;
    return { ...payload, stale: !!payload.stale || age >= 6 * HOUR_MS, start: first, end: last,
      data: data.filter(day => day.date >= first && day.date <= last) };
  }
  if (!Array.isArray(payload.models) || !payload.models.length ||
      !payload.data.every(row => Array.isArray(row) && Number.isFinite(row[0]) &&
        row.length === payload.models.length + 1 && row.slice(1).every(v => v == null || Array.isArray(v)))) {
    throw new Error('逐小时预报数据不完整，请重新获取。');
  }
  return { ...payload, stale: !!payload.stale || age >= 6 * HOUR_MS };
}

export async function requestJson(url, signal, timeoutMs = 25_000) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal.aborted) abort();
  signal.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal, headers: { accept: 'application/json' } });
    const body = await response.json().catch(() => null);
    if (controller.signal.aborted) throw controller.signal.reason;
    if (!response.ok) {
      throw Object.assign(new Error(body?.error || '暂时无法连接，请重试。'), { status: response.status });
    }
    if (!body) throw new Error('天气服务未返回有效数据，请重试。');
    return body;
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    if (controller.signal.aborted) throw new Error('获取天气数据超时，请稍后重试。');
    if (error instanceof TypeError) throw new Error('暂时连不上天气服务，请检查网络后重试。');
    throw error;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
}

// Binary-search the next local calendar day rather than adding a fixed 24h.
// This also covers 23/25h DST days and a midnight skipped by local clock changes.
export function nextLocalDay(now, timezone) {
  const today = localParts(now, timezone).date;
  let low = now;
  let high = now + 36 * HOUR_MS;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (localParts(middle, timezone).date === today) low = middle;
    else high = middle;
  }
  return high;
}
