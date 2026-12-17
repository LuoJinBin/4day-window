import { aggPoints, CODE, MDL } from '../src/core/logic.js';
import { addDays, dateDistance, GUANGZHOU, localParts, validCity, validDate } from '../public/assets/planner-calendar.js';
import { searchCityIndex } from '../public/assets/planner-data.js';
import { severeWeather } from '../public/assets/planner-model.js';
import { fetchForecast, requestOpenMeteo } from './openmeteo.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const MODELS = Object.keys(MDL);
const HOURLY = ['weather_code', 'temperature_2m', 'apparent_temperature', 'precipitation',
  'precipitation_probability', 'cloud_cover', 'wind_speed_10m'];

function requestError(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

export function forecastQuery(params, cfg, now) {
  const location = {
    id: 'forecast', name: 'forecast', timezone: params.get('timezone'),
    latitude: params.get('latitude')?.trim() ? Number(params.get('latitude')) : NaN,
    longitude: params.get('longitude')?.trim() ? Number(params.get('longitude')) : NaN
  };
  if (!validCity(location)) throw requestError('无效的坐标或时区');
  const { latitude, longitude, timezone } = location;
  const today = localParts(now, timezone).date;
  const localLast = addDays(today, cfg.forecastDays - 1);
  // Open-Meteo limits explicit dates to the provider's UTC forecast horizon.
  // East of UTC, a new local day can otherwise request one unsupported day.
  const providerLast = addDays(localParts(now, 'UTC').date, 15);
  const last = localLast < providerLast ? localLast : providerLast;
  const start = params.get('start') ?? today;
  const end = params.get('end') ?? last;
  const kind = params.get('kind') ?? 'daily';
  if (!['daily', 'hourly'].includes(kind) || !validDate(start) || !validDate(end)) {
    throw requestError('无效的预报类型或日期');
  }
  if (start < today || end > last || dateDistance(start, end) < 0) {
    throw requestError('日期超出当地预报范围', 422);
  }
  const guangzhou = params.get('scope') !== 'point' && timezone === GUANGZHOU.timezone &&
    latitude === GUANGZHOU.latitude && longitude === GUANGZHOU.longitude;
  return { latitude, longitude, timezone, today, start, end, kind, guangzhou };
}

function createCache({ now, ttl, staleTtl, limit }) {
  const entries = new Map();
  const active = new Map();
  const failures = new Map();

  return async function cached(key, load) {
    const entry = entries.get(key);
    if (entry && now() - entry.saved < ttl) return { ...entry.value, stale: false };
    const failure = failures.get(key);
    if (failure && failure.until > now()) {
      if (entry && now() - entry.saved < staleTtl) return { ...entry.value, stale: true };
      throw failure.error;
    }
    if (active.has(key)) return active.get(key);
    const pending = (async () => {
      try {
        const value = await load();
        entries.delete(key);
        entries.set(key, { value, saved: now() });
        if (entries.size > limit) entries.delete(entries.keys().next().value);
        failures.delete(key);
        return { ...value, stale: false };
      } catch (error) {
        const retrySeconds = Number(error.retryAfter);
        const retryDate = Date.parse(error.retryAfter);
        const delay = retrySeconds > 0 ? retrySeconds * 1000 : retryDate - now();
        failures.delete(key);
        failures.set(key, { error, until: now() + (delay > 0 ? delay : MINUTE) });
        if (failures.size > limit) failures.delete(failures.keys().next().value);
        if (entry && now() - entry.saved < staleTtl) return { ...entry.value, stale: true };
        throw error;
      }
    })();
    active.set(key, pending);
    try { return await pending; } finally { active.delete(key); }
  };
}

function cityFromResult(r) {
  if (!r || r.id == null || !String(r.id).trim()) return null;
  if (String(r.id) === GUANGZHOU.id) return GUANGZHOU;
  return {
    id: String(r.id), name: r.name, region: r.admin1 || r.admin2 || '', country: r.country || r.country_code || '',
    countryCode: r.country_code || '', latitude: r.latitude, longitude: r.longitude, timezone: r.timezone
  };
}

function hazardCode(codes) {
  const severe = codes.filter(code => severeWeather(code));
  return severe.length ? Math.max(...severe) : null;
}

async function loadDaily(cfg, query, points, fetchImpl) {
  // Keep Guangzhou’s original four-point aggregation and daylight correction.
  const request = { ...cfg, points, timezone: query.timezone, startDate: query.start, endDate: query.end,
    today: query.today, minDays: 1, conditionForCode: code => code >= 95 ? ['阵雨', '雨'] : CODE(code) };
  if (query.guangzhou) delete request.conditionForCode;
  let result;
  try {
    result = await fetchForecast(request, { fetchImpl });
  } catch (error) {
    if (error.status !== 400 || !/timezone/i.test(error.message)) throw error;
    // Open-Meteo accepts a subset of IANA identifiers. Its automatic timezone
    // lookup uses the requested point and still returns local calendar dates.
    result = await fetchForecast({ ...request, timezone: 'auto' }, { fetchImpl });
  }
  return {
    data: result.view.days.map(({ recs, ...day }, index) => ({
      ...day, date: result.rawDaily.time[index],
      modal: day.n > 0 ? day.modal : null,
      // Preserve an isolated thunderstorm, snow or freezing rain signal before
      // four-point aggregation or a numerically higher ordinary shower masks it.
      severeCode: hazardCode(result.pointCodes[index])
    })).filter(day => day.date >= query.start && day.date <= query.end),
    updatedAt: result.fetchedAt
  };
}

async function loadHourly(cfg, query, points, fetchImpl, now) {
  // Overnight periods can extend to the end of the next LOCAL day.
  // Rain for the final intersecting hour is stamped at the NEXT UTC hour.
  // Fetch another UTC day only if 23:00Z (the last observation in the
  // existing request) still belongs to that local day or an earlier one.
  const lastLocalDay = addDays(query.end, 1);
  const upstreamEnd = addDays(localParts(now, 'UTC').date, 15);
  let requestedEnd = lastLocalDay;
  if (requestedEnd < upstreamEnd &&
      localParts(Date.parse(requestedEnd + 'T23:00Z'), query.timezone).date <= lastLocalDay) {
    requestedEnd = addDays(requestedEnd, 1);
  }
  if (addDays(query.start, -1) > upstreamEnd) throw requestError('无逐小时预报覆盖', 422);
  const params = new URLSearchParams({
    latitude: points.map(p => p.lat).join(','), longitude: points.map(p => p.lon).join(','),
    timezone: 'GMT', timeformat: 'unixtime', hourly: HOURLY.join(','), models: MODELS.join(','),
    start_date: addDays(query.start, -1), end_date: requestedEnd < upstreamEnd ? requestedEnd : upstreamEnd
  });
  const upstream = await requestOpenMeteo(cfg.forecastBase + '?' + params, {
    fetchImpl, timeoutMs: cfg.requestTimeoutMs, attempts: cfg.attempts
  });
  const items = Array.isArray(upstream) ? upstream : [upstream];
  if (items.length !== points.length || items.some(item => !item?.hourly?.time?.length)) {
    throw requestError('逐小时预报缺少参考点数据', 503);
  }
  const rawPoints = items.map(item => item.hourly);
  const aggregate = aggPoints(rawPoints);
  const firstDate = addDays(query.start, -1);
  const lastDate = addDays(query.end, 1);
  const data = [];
  for (const [i, epoch] of aggregate.time.entries()) {
    if (!Number.isFinite(epoch)) continue;
    const stamp = epoch * 1000;
    const { date } = localParts(stamp, query.timezone);
    // A fractional UTC offset can put the first intersecting hour on the previous date.
    if (date < firstDate || date > lastDate) continue;
    const records = MODELS.map(model => {
      const codeKey = 'weather_code_' + model;
      const base = HOURLY.map(name => aggregate[name + '_' + model]?.[i] ?? null);
      if (base[0] == null || base[1] == null) return null;
      // The legacy spatial aggregator reduces codes to four sky classes. Keep
      // hazards from any point, or the strongest original code in the winning class.
      if (points.length > 1) {
        const original = rawPoints.map(raw => raw[codeKey]?.[i]).filter(Number.isFinite);
        const sameClass = original.filter(code => hourlyClass(code) === hourlyClass(base[0]));
        base[0] = hazardCode(original) ?? (sameClass.length ? Math.max(...sameClass) : base[0]);
      }
      // Open-Meteo precipitation is accumulated over the preceding hour.
      // The array represents the hour starting at this timestamp.
      const nextIsAdjacent = aggregate.time[i + 1] === epoch + 3600;
      base[3] = nextIsAdjacent ? aggregate['precipitation_' + model]?.[i + 1] ?? null : null;
      base[4] = nextIsAdjacent ? aggregate['precipitation_probability_' + model]?.[i + 1] ?? null : null;
      return base;
    });
    if (records.some(Boolean)) data.push([stamp, ...records]);
  }
  return { data, models: MODELS, updatedAt: new Date().toISOString() };
}

function hourlyClass(code) {
  if (code <= 1) return 'clear';
  if (code === 2) return 'cloudy';
  if (code <= 48) return 'overcast';
  return 'wet';
}

export function createPlannerService(cfg, { fetchImpl = fetch, now = Date.now } = {}) {
  const upstream = { ...cfg, requestTimeoutMs: Math.min(cfg.requestTimeoutMs, 10_000), attempts: 2 };
  const forecastCache = createCache({ now, ttl: cfg.cacheTtlMs, staleTtl: 48 * HOUR, limit: 96 });
  const geocodeCache = createCache({ now, ttl: 24 * HOUR, staleTtl: 7 * 24 * HOUR, limit: 256 });

  return {
    async forecast(params) {
      const query = forecastQuery(params, cfg, now());
      const { kind, latitude, longitude, timezone, today, start, end, guangzhou } = query;
      const points = guangzhou ? cfg.points : [{ lat: latitude, lon: longitude }];
      const key = JSON.stringify([kind, latitude, longitude, timezone, today, start, end, guangzhou]);
      const result = await forecastCache(key, async () => {
        const payload = kind === 'daily'
          ? await loadDaily(upstream, query, points, fetchImpl)
          : await loadHourly(upstream, query, points, fetchImpl, now());
        if (!payload.data.length || (kind === 'daily' && !payload.data.some(day => day.n > 0))) {
          throw requestError('所选日期暂无预报数据', 503);
        }
        return payload;
      });
      return { ...result, latitude, longitude, timezone, start, end, scope: guangzhou ? 'guangzhou-districts' : 'city-point' };
    },
    async search(params) {
      const query = (params.get('q') || '').normalize('NFKC').trim().replace(/\s+/g, ' ');
      if (!query || query.length > 80) throw requestError('请输入有效的城市名称');
      return searchCityIndex(query, name => geocodeCache(name.toLocaleLowerCase('en'), async () => {
        const geocode = new URLSearchParams({ name, count: '15', language: 'zh', format: 'json' });
        const data = await requestOpenMeteo('https://geocoding-api.open-meteo.com/v1/search?' + geocode, {
          fetchImpl, timeoutMs: 4500, attempts: 2
        });
        if (typeof data !== 'object' || Array.isArray(data) || data.error || (data.results != null && !Array.isArray(data.results))) {
          throw requestError('地名服务返回无效结果', 502);
        }
        // cityMatches validates the origin data before exposing any city.
        return { cities: (data.results || []).map(cityFromResult) };
      }));
    }
  };
}
