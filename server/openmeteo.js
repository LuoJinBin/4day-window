import { aggPoints, fromOpenMeteo, MDL, applyDaylightWeatherCodes } from '../src/core/logic.js';
import { addDays, validDate } from '../public/assets/planner-calendar.js';

const DAILY = [
  'weather_code',
  'temperature_2m_max',
  'temperature_2m_min',
  'precipitation_sum',
  'precipitation_probability_max',
  'wind_speed_10m_max'
];

// 四点多值 + 六模式：16 天逐日预报，并为近 7 天补充 07:00–17:00 日间逐小时天气码。
export function buildForecastUrl(cfg) {
  const lat = cfg.points.map((p) => p.lat).join(',');
  const lon = cfg.points.map((p) => p.lon).join(',');
  const models = Object.keys(MDL).join(',');
  const qs = [
    'latitude=' + lat,
    'longitude=' + lon,
    'daily=' + DAILY.join(','),
    'hourly=weather_code',
    'timezone=' + encodeURIComponent(cfg.timezone || 'Asia/Shanghai'),
    ...(cfg.startDate ? ['start_date=' + cfg.startDate, 'end_date=' + cfg.endDate] :
      ['forecast_days=' + cfg.forecastDays, 'forecast_hours=168', 'past_hours=12']),
    'models=' + models
  ].join('&');
  return cfg.forecastBase + '?' + qs;
}


export async function requestOpenMeteo(url, { fetchImpl = fetch, timeoutMs = 14_000, attempts = 3 } = {}) {
  let json;
  let lastErr;
  // Retry transient upstream errors with a short delay and identical parameters.
  for (let attempt = 0; attempt < attempts && !json; attempt += 1) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, { signal: ctl.signal, headers: { accept: 'application/json' } });
      if (!res.ok) {
        let detail = '';
        if (typeof res.text === 'function') {
          try { detail = String(await res.text()).replace(/\\s+/g, ' ').trim(); } catch {}
        }
        try {
          const parsed = detail ? JSON.parse(detail) : null;
          if (parsed && typeof parsed === 'object') {
            detail = parsed.reason || parsed.message || parsed.error || detail;
          }
        } catch {}
        const retryAfter = res.headers && typeof res.headers.get === 'function'
          ? res.headers.get('retry-after')
          : null;
        const suffix = detail ? ': ' + String(detail).slice(0, 240) : '';
        const retryNote = retryAfter ? ' (Retry-After ' + String(retryAfter).slice(0, 40) + ')' : '';
        const err = new Error('Open-Meteo HTTP ' + res.status + suffix + retryNote);
        err.status = res.status;
        err.retryAfter = retryAfter;
        // A 429 is an upstream quota/rate-limit response: retrying immediately only adds load.
        if (res.status === 429 || (res.status >= 400 && res.status < 500 && res.status !== 408)) {
          err.nonRetryable = true;
        }
        throw err;
      }
      json = await res.json();
    } catch (err) {
      lastErr = err;
      if (err && err.nonRetryable) throw err;
      if (attempt < attempts - 1) await new Promise((r) => setTimeout(r, 1500));
    } finally {
      clearTimeout(timer);
    }
  }
  if (!json) throw lastErr || new Error('Open-Meteo 无响应');

  return json;
}

// Returns the existing daily score and the original local calendar dates.
export async function fetchForecast(cfg, { fetchImpl = fetch } = {}) {
  const url = buildForecastUrl(cfg);
  const json = await requestOpenMeteo(url, { fetchImpl, timeoutMs: cfg.requestTimeoutMs, attempts: cfg.attempts });

  const list = Array.isArray(json)
    ? json.map((x) => x.daily).filter(Boolean)
    : json && json.daily
      ? [json.daily]
      : [];
  if (!list.length) throw new Error('Open-Meteo 返回无 daily 数据');
  if (list.length > 8) throw new Error('Open-Meteo 返回点位过多');
  if (list.length !== cfg.points.length) {
    throw new Error('Open-Meteo 返回点位数量不符：期望 ' + cfg.points.length + '，实际 ' + list.length);
  }
  const baseDates = list[0].time;
  list.forEach((daily, index) => {
    if (!Array.isArray(daily.time) || daily.time.length !== baseDates.length
      || daily.time.some((date, i) => date !== baseDates[i])) {
      throw new Error('Open-Meteo 点位日期不一致（点位 ' + (index + 1) + '）');
    }
    if (!Array.isArray(daily.time) || daily.time.length < (cfg.minDays || 6)) {
      throw new Error('Open-Meteo 第 ' + (index + 1) + ' 个点位缺少有效日期序列');
    }
    for (let i = 0; i < daily.time.length; i += 1) {
      if (!validDate(daily.time[i])
        || (i > 0 && daily.time[i] <= daily.time[i - 1])) {
        throw new Error('Open-Meteo 第 ' + (index + 1) + ' 个点位日期无效或未递增');
      }
    }
  });

  // 多点合成一份，与浏览器端 getDaily -> aggPoints 完全一致。
  const pointCodes = baseDates.map((_, i) =>
    list.flatMap(point => Object.keys(MDL).map(model => point['weather_code_' + model]?.[i])).filter(Number.isFinite));
  const daily = aggPoints(list);

  // Hourly data is supplemental: if any point lacks it or timestamps disagree,
  // retain the validated daily forecast rather than failing the whole response.
  const hourlyList = Array.isArray(json)
    ? json.map((x) => x.hourly).filter(Boolean)
    : json && json.hourly
      ? [json.hourly]
      : [];
  if (hourlyList.length === cfg.points.length) {
    try {
      const hourly = aggPoints(hourlyList);
      applyDaylightWeatherCodes(daily, hourly, cfg.today ? addDays(cfg.today, 7) : null);
    } catch {
      // Daily weather_code remains the safe fallback when hourly data is incomplete.
    }
  }

  const view = fromOpenMeteo({ daily }, cfg);
  if (!view || !view.days || !view.days.length) throw new Error('数据不足，无法生成日视图');

  return { view, rawDaily: daily, pointCodes, fetchedAt: new Date().toISOString(), url };
}
