import { addDays, dateDistance, GUANGZHOU, localParts, periodOf, QUICK_CITIES, selectedHours, validCity, validDate, weekday } from './planner-calendar.js';
import { assessDay, assessPeriod, evaluatePlan, hourDetails, indexHourly, recommendPacking, TIERS, weatherLabel } from './planner-model.js?v=20261212-dry1';
import { cityMatches, nextLocalDay, requestJson as getJson, validatedForecast } from './planner-data.js?v=20261212-r1';

const scoring = { metrics, rankTripWindows, code: CODE, models: MDL };
const byId = id => document.getElementById(id);
const form = byId('plannerForm');
const cityInput = byId('cityInput');
const cityResults = byId('cityResults');
const startDate = byId('startDate');
const endDate = byId('endDate');
const tripDays = byId('tripDays');
const tripPeriod = byId('tripPeriod');
const weekend = byId('weekend');
const startTime = byId('startTime');
const endTime = byId('endTime');
const minTemp = byId('minTemp');
const maxTemp = byId('maxTemp');
const submit = byId('queryWeather');
const status = byId('status');
const result = byId('plannerResult');
const detail = byId('hourDetails');
const daySummary = byId('daySummary');
const resultDays = byId('resultDays');
const windowSwitch = byId('windowSwitch');
const editor = form.closest('details');
const formFeedback = byId('formFeedback');
const motionPreference = matchMedia('(prefers-reduced-motion: reduce)');
const motionEase = 'cubic-bezier(.16,1,.3,1)';
const savedKey = 'qingchuang.preferences.v1';
const cacheKey = 'qingchuang.forecasts.v1';
const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function readStorage(storage, key, fallback) {
  try { return JSON.parse(window[storage].getItem(key)) ?? fallback; } catch { return fallback; }
}

function writeStorage(storage, key, value) {
  try { window[storage].setItem(key, JSON.stringify(value)); } catch {}
}

const saved = readStorage('localStorage', savedKey, {});
let weatherGoal = saved.weatherGoal === 'sunny' ? 'sunny' : 'dry';
const weatherGoalButtons = document.querySelectorAll('[data-weather-goal]');
for (const button of weatherGoalButtons) {
  button.setAttribute('aria-pressed', String(button.dataset.weatherGoal === weatherGoal));
  button.addEventListener('click', () => {
    if (button.dataset.weatherGoal === weatherGoal) return;
    weatherGoal = button.dataset.weatherGoal;
    for (const option of weatherGoalButtons) option.setAttribute('aria-pressed', String(option === button));
    savePreferences();
    runQuery();
  });
}
let recent = (Array.isArray(saved.recent) ? saved.recent : []).filter(validCity).slice(0, 6);
let city = validCity(saved.city) ? saved.city : GUANGZHOU;
let coverage = null;
let queryController;
let searchController;
let detailController;
let pendingQuery;
let pendingSearch;
let guangzhouModelCache;
let localDay;
let nextCheckAt;
let rolloverTimer;
let activeSearch;
const storedForecasts = readStorage('sessionStorage', cacheKey, []);
const cachedForecasts = new Map((Array.isArray(storedForecasts) ? storedForecasts : []).filter(entry =>
  Array.isArray(entry) && entry[1]?.payload));
if (/^[1-7]$/.test(saved.days)) tripDays.value = saved.days;
if (['workdays', 'avoid', 'any'].includes(saved.preference)) weekend.value = saved.preference;
if (['morning', 'afternoon', 'evening', 'custom'].includes(saved.period)) tripPeriod.value = saved.period;
if (saved.startTime) startTime.value = saved.startTime;
if (saved.endTime) endTime.value = saved.endTime;
if (Number.isFinite(saved.minTemp)) minTemp.value = String(saved.minTemp);
if (Number.isFinite(saved.maxTemp)) maxTemp.value = String(saved.maxTemp);
if (saved.mode === 'manual') form.elements.mode.value = 'manual';

function savePreferences() {
  writeStorage('localStorage', savedKey, {
    city, recent, weatherGoal, days: tripDays.value, preference: weekend.value, period: tripPeriod.value,
    mode: mode(), startTime: startTime.value, endTime: endTime.value,
    minTemp: Number.isFinite(minTemp.valueAsNumber) ? minTemp.valueAsNumber : null,
    maxTemp: Number.isFinite(maxTemp.valueAsNumber) ? maxTemp.valueAsNumber : null
  });
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(text, action) {
  const control = element('button', text);
  control.type = 'button';
  control.addEventListener('click', action);
  return control;
}

function updateStatus(message, kind = '') {
  const failed = kind === 'error' && result.hidden;
  const pending = document.querySelector('.forecast-pending');
  pending.querySelector('h2').textContent = failed ? '还无法判断' : '正在查找晴天…';
  pending.querySelector('p').textContent = failed
    ? (message === 'Failed to fetch' ? '暂时无法连接天气服务，请重试。' : message)
    : '按目的地当地时间计算';
  byId('refreshForecast').disabled = kind === 'loading';
  status.textContent = message;
  status.title = message;
  status.dataset.kind = kind;
  formFeedback.textContent = kind === 'error' && result.hidden ? message : '';
}

function mode() { return form.elements.mode.value; }
function period() { return periodOf(tripPeriod.value, startTime.value, endTime.value); }
function temperatureLimits() {
  const read = field => {
    if (field.validity.badInput) throw new Error('气温请填数字。');
    if (!field.value.trim()) return null;
    const value = field.valueAsNumber;
    if (!Number.isFinite(value) || value < -80 || value > 65) throw new Error('气温请填 −80 至 65℃ 之间的数字。');
    return value;
  };
  const low = read(minTemp);
  const high = read(maxTemp);
  if (low != null && high != null && low > high) throw new Error('最低气温不能高于最高气温。');
  return { minTemp: low, maxTemp: high };
}
function temperatureLabel({ minTemp, maxTemp }) {
  if (minTemp == null && maxTemp == null) return '';
  if (minTemp === maxTemp) return minTemp + '℃';
  if (minTemp == null) return '不高于 ' + maxTemp + '℃';
  if (maxTemp == null) return '不低于 ' + minTemp + '℃';
  return minTemp + '–' + maxTemp + '℃';
}
function updateTemperatureHeader() {
  const target = byId('temperatureHeader');
  try { target.textContent = temperatureLabel(temperatureLimits()); }
  catch { target.textContent = '气温条件待修正'; }
  target.parentElement.classList.toggle('is-filtered', Boolean(target.textContent));
  if (!target.textContent) target.textContent = '气温不限';
}
function shortDate(iso) { return Number(iso.slice(5, 7)) + '月' + Number(iso.slice(8)) + '日'; }
function dateLabel(iso) { return shortDate(iso) + ' ' + weekdays[weekday(iso)]; }
function windowLabel({ start, end }) { return shortDate(start) + (start === end ? '' : '–' + shortDate(end)); }
function temperature(lo, hi) {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return '暂无气温';
  const low = Math.round(lo);
  const high = Math.round(hi);
  return (low === high ? high : low + '–' + high) + '℃';
}
function percentage(value) { return Number.isFinite(value) ? Math.round(value) + '%' : '—'; }

function stopSearch() {
  clearTimeout(pendingSearch);
  searchController?.abort();
  cityResults.hidden = true;
  cityResults.replaceChildren();
  byId('cityStatus').textContent = '';
}

function cityDescription(item) {
  return [item.region, item.country].filter(Boolean).join(' · ');
}

function renderShortcuts() {
  const choices = new Map([...recent, ...QUICK_CITIES].map(item => [item.id, item]));
  byId('cityShortcuts').replaceChildren(...Array.from(choices.values(), item => {
    const control = button(item.name, () => chooseCity(item));
    control.setAttribute('aria-pressed', String(item.id === city.id));
    control.title = [item.name, cityDescription(item)].filter(Boolean).join(' · ');
    return control;
  }));
}

function chooseCity(item) {
  stopSearch();
  city = item;
  recent = [item, ...recent.filter(other => other.id !== item.id)].slice(0, 6);
  coverage = null;
  cityInput.value = item.name;
  renderShortcuts();
  resetCalendar();
  savePreferences();
  if (activeShortcut?.dataset.edit === 'cityInput') {
    editor.open = false;
    activeShortcut.focus();
  }
  runQuery();
}

async function searchCities(term, controller) {
  if (activeSearch === controller || controller.signal.aborted) return;
  activeSearch = controller;
  try {
    const geocodingApi = window.GZ_GEOCODING_API_BASE || '/api/geocoding';
    const { cities, stale } = await cityMatches(term, query =>
      getJson(geocodingApi + '?' + new URLSearchParams({ q: query }), controller.signal, 12_000), controller.signal);
    if (controller.signal.aborted) return;
    const choices = cities.filter(validCity);
    cityResults.replaceChildren(...choices.map(item => {
      const control = button(null, () => {
        chooseCity(item);
        cityInput.focus();
      });
      control.append(element('strong', item.name), element('small', cityDescription(item)));
      return control;
    }));
    cityResults.hidden = !choices.length;
    byId('cityStatus').textContent = choices.length
      ? (stale ? '已显示缓存中的城市匹配' : '请选择匹配的城市')
      : '没有找到城市，试试当地拼写或英文名';
  } catch {
    if (!controller.signal.aborted) byId('cityStatus').textContent = '暂时无法搜索城市，可使用下方常用或最近城市。';
  } finally {
    if (activeSearch === controller) activeSearch = null;
  }
}

cityInput.addEventListener('input', () => {
  stopSearch();
  const term = cityInput.value.trim();
  if (!term || term === city.name) return;
  searchController = new AbortController();
  const current = searchController;
  byId('cityStatus').textContent = '正在搜索城市…';
  pendingSearch = setTimeout(() => searchCities(term, current), 300);
});
cityInput.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (!cityResults.hidden || cityInput.value !== city.name) event.preventDefault();
    stopSearch();
    cityInput.value = city.name;
  }
  if (['Enter', 'ArrowDown'].includes(event.key) && cityInput.value.trim() !== city.name) {
    event.preventDefault();
    const first = cityResults.querySelector('button');
    if (first) first.focus();
    else if (cityInput.value.trim() && searchController) {
      clearTimeout(pendingSearch);
      searchCities(cityInput.value.trim(), searchController);
    }
  }
});
document.addEventListener('pointerdown', event => {
  if (!event.target.closest('.planner-search')) {
    stopSearch();
    cityInput.value = city.name;
  }
});
form.addEventListener('focusout', event => {
  if (event.target.closest('.planner-search') && !event.relatedTarget?.closest('.planner-search')) {
    stopSearch();
    cityInput.value = city.name;
  }
});

function resetCalendar() {
  const today = localParts(Date.now(), city.timezone).date;
  localDay = today;
  const provisional = addDays(today, 15);
  byId('localCity').textContent = city.name;
  byId('localDate').textContent = '当地 ' + dateLabel(today);
  byId('destinationPhoto').toggleAttribute('hidden', city.id !== GUANGZHOU.id);
  byId('destinationAtlas').hidden = city.id === GUANGZHOU.id;
  byId('atlasCity').textContent = city.name;
  byId('atlasCoordinates').textContent = [
    [city.latitude, 'N', 'S'], [city.longitude, 'E', 'W']
  ].map(([value, positive, negative]) => Math.abs(value).toFixed(2) + '° ' + (value < 0 ? negative : positive)).join(' / ');
  byId('dateCoverage').textContent = '按 ' + city.name + ' 当地时间；可在未来 16 天内查找。';
  for (const field of [startDate, endDate]) {
    field.min = today;
    field.max = provisional;
  }
  startDate.value = today;
  endDate.value = mode() === 'manual' ? addDays(today, Number(tripDays.value) - 1) : provisional;
}

function updateCalendar(first, last) {
  const oldMax = startDate.max;
  const oldMin = startDate.min;
  for (const field of [startDate, endDate]) {
    field.min = first;
    field.max = last;
  }
  if (mode() === 'auto' && startDate.value === oldMin && startDate.value < first) startDate.value = first;
  if (mode() === 'auto' && endDate.value === oldMax) endDate.value = last;
  byId('dateCoverage').textContent = '当地预报 ' + shortDate(first) + '至' + shortDate(last);
}

function updateModeFields() {
  const manual = mode() === 'manual';
  byId('startLabel').textContent = manual ? '出发日期' : '查找起日';
  byId('endLabel').textContent = manual ? '最后一天' : '查找截止日';
  const selected = period();
  const weekendLabel = {workdays:'只选工作日', avoid:'优先工作日', any:'不限周末'}[weekend.value];
  byId('advancedSummary').textContent = [selected?.label || '自定义时段', weekendLabel].filter(Boolean).join(' · ');
  byId('durationHeader').textContent = (manual ? '自选 ' : '连续 ') + tripDays.value + ' 天';
  byId('periodHeader').textContent = selected?.label || '自定义';
  byId('weekendHeader').textContent = weekendLabel;
  updateTemperatureHeader();
  byId('customTime').hidden = tripPeriod.value !== 'custom';
  byId('timeHelp').textContent = selected?.overnight || (selected?.until === 0 && selected.from > 0)
    ? '结束时刻在次日，按开始日期归入这一天。'
    : '按目的地当地时间，每天分析同一时段。';
}

function hideResults() {
  detailController?.abort();
  detail.hidden = true;
  detail.replaceChildren();
  result.hidden = true;
  byId('bestWindow').hidden = true;
  byId('forecastHorizon').hidden = true;
  TREND_VIEW = null;
  delete result.dataset.city;
  byId('trendchart').replaceChildren();
}

function querySoon() {
  clearTimeout(pendingQuery);
  queryController?.abort();
  hideResults();
  updateModeFields();
  savePreferences();
  updateStatus('正在更新 ' + city.name + ' 的出行条件…', 'loading');
  pendingQuery = setTimeout(runQuery, 320);
}

form.addEventListener('change', ({ target }) => {
  if (target === cityInput) return;
  if (target.name === 'mode') {
    endDate.value = mode() === 'manual' ? addDays(startDate.value || startDate.min, Number(tripDays.value) - 1) : endDate.max;
  }
  if (mode() === 'manual' && (target === tripDays || target === startDate) && validDate(startDate.value)) {
    endDate.value = addDays(startDate.value, Number(tripDays.value) - 1);
  }
  if (mode() === 'manual' && target === endDate && validDate(startDate.value) && validDate(endDate.value)) {
    const span = 1 + dateDistance(startDate.value, endDate.value);
    if (span >= 1 && span <= 7) tripDays.value = String(span);
  }
  querySoon();
});
byId('clearTemp').addEventListener('click', () => {
  minTemp.value = maxTemp.value = '';
  querySoon();
});
form.addEventListener('submit', async event => {
  event.preventDefault();
  const applied = await runQuery();
  if (applied && editor.open && form.contains(document.activeElement)) {
    editor.open = false;
    editorAnchor().focus({ preventScroll: true });
  }
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || event.defaultPrevented || !editor.open || !editor.contains(event.target)) return;
  editor.open = false;
  editorAnchor().focus({ preventScroll: true });
});
const shortcuts = document.querySelectorAll('[data-edit]');
let activeShortcut;
const editorAnchor = () => activeShortcut || editor.querySelector('summary');
for (const shortcut of shortcuts) {
  shortcut.setAttribute('aria-expanded', 'false');
  shortcut.addEventListener('click', () => {
    if (editor.open && activeShortcut === shortcut) {
      editor.open = false;
      return;
    }
    activeShortcut = shortcut;
    editor.open = true;
    const field = byId(shortcut.dataset.edit);
    const advanced = field.closest('details.planner-advanced');
    if (advanced) advanced.open = true;
    field.focus({ preventScroll: true });
    if (field === cityInput) cityInput.select();
    field.scrollIntoView({ block: 'nearest', behavior: motionPreference.matches ? 'instant' : 'smooth' });
  });
}
editor.addEventListener('toggle', () => {
  if (!editor.open) activeShortcut = null;
  for (const shortcut of shortcuts) shortcut.setAttribute('aria-expanded', String(editor.open));
});
document.addEventListener('click', event => {
  if (editor.open && !event.composedPath().includes(editor) && !event.target.closest('[data-edit]')) {
    editor.open = false;
  }
});
byId('refreshForecast').addEventListener('click', () => {
  coverage = null;
  for (const record of cachedForecasts.values()) record.saved = 0;
  guangzhouModelCache = null;
  runQuery();
});

async function forecast(kind, location, start, end, signal) {
  const { latitude, longitude, timezone } = location;
  const params = new URLSearchParams({ latitude, longitude, timezone, kind, start });
  if (end) params.set('end', end);
  const key = params.toString();
  const record = cachedForecasts.get(key);
  const now = Date.now();
  const request = { latitude, longitude, timezone, kind, start, end };
  let fallback;
  if (record) {
    try {
      fallback = validatedForecast(record.payload, request, now);
      if (!fallback.stale && record.saved <= now && now - record.saved < 5 * 60_000) return fallback;
    } catch {
      cachedForecasts.delete(key);
    }
  }
  try {
    const forecastApi = window.GZ_API_BASE || '/api/forecast';
    const payload = await getJson(forecastApi + '?' + key, signal);
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    const normalized = validatedForecast(payload, request, Date.now());
    cachedForecasts.delete(key);
    cachedForecasts.set(key, { saved: now, payload });
    if (cachedForecasts.size > 8) cachedForecasts.delete(cachedForecasts.keys().next().value);
    writeStorage('sessionStorage', cacheKey, Array.from(cachedForecasts));
    return normalized;
  } catch (error) {
    if (!signal.aborted && ![400, 422].includes(error.status) && fallback &&
        Date.now() - Date.parse(fallback.updatedAt) < 48 * 3_600_000) {
      return { ...fallback, stale: true };
    }
    throw error;
  }
}

function planOptions(first, last) {
  const selectedPeriod = period();
  const start = startDate.value;
  const end = endDate.value;
  const length = Number(tripDays.value);
  if (!validDate(start) || !validDate(end)) throw new Error('请选择有效的开始日期和截止日期。');
  if (start < first || end > last) throw new Error('所选日期超出预报范围，请在日期控件内重新选择。');
  if (dateDistance(start, end) + 1 < length) throw new Error('日期范围不足 ' + length + ' 天，请延长日期范围或减少出行天数。');
  if (mode() === 'manual' && dateDistance(start, end) + 1 !== length) throw new Error('指定日期最多连续 7 天，请调整最后一天。');
  if (!selectedPeriod) throw new Error('请选择不同的开始和结束时刻。');
  return { start, end, length, mode: mode(), goal: weatherGoal, preference: weekend.value, coverageStart: first, coverageEnd: last, period: selectedPeriod };
}

async function runQuery() {
  clearTimeout(pendingQuery);
  queryController?.abort();
  queryController = new AbortController();
  const { signal } = queryController;
  const location = city;
  const today = localParts(Date.now(), location.timezone).date;
  if (today !== localDay) {
    const start = startDate.value;
    const end = endDate.value;
    const followsHorizon = end === endDate.max;
    coverage = null;
    resetCalendar();
    if (mode() === 'manual') {
      // Do not silently convert yesterday's manual itinerary into a different trip.
      startDate.value = start;
      endDate.value = end;
    } else {
      if (start >= today) startDate.value = start;
      if (!followsHorizon && end >= today) endDate.value = end;
    }
  }
  scheduleRollover(location);
  hideResults();
  updateStatus('正在读取 ' + location.name + ' 的当地预报…', 'loading');
  submit.disabled = true;
  try {
    if (!coverage || coverage.today !== today || coverage.daily.stale || Date.now() - coverage.fetched > 5 * 60_000) {
      const daily = await forecast('daily', location, today, null, signal);
      if (signal.aborted) return;
      if (today !== localParts(Date.now(), location.timezone).date) return runQuery();
      const dates = daily.data.filter(day => day.n > 0).map(day => day.date).sort();
      if (!dates.length) throw new Error('当前没有可用的当地预报。');
      coverage = { daily, today, first: dates[0], last: dates[dates.length - 1], fetched: Date.now() };
      updateCalendar(coverage.first, coverage.last);
    }
    const daily = coverage.daily;
    renderHorizon(daily, location, signal);
    const opts = { ...planOptions(coverage.first, coverage.last), ...temperatureLimits() };
    if (opts.period.preset !== 'all') {
      const lastSlot = selectedHours(today, opts.period, location.timezone).at(-1);
      opts.elapsed = lastSlot && lastSlot.endStamp <= Date.now();
      if (opts.elapsed) opts.earliest = addDays(today, 1);
      if (opts.mode === 'auto' && opts.earliest && opts.start < opts.earliest &&
        addDays(opts.earliest, opts.length - 1) > opts.end) {
        throw new Error('今天的所选时段已结束，请延长日期范围或减少出行天数。');
      }
    }
    let hourly = null;
    let indexed = null;
    let days = new Map(daily.data.map(raw => [raw.date, assessDay(raw)]));
    if (opts.period.preset !== 'all') {
      updateStatus('正在读取 ' + location.name + ' 的逐小时天气…', 'loading');
      const start = opts.mode === 'manual' ? coverage.first : opts.start;
      const end = opts.mode === 'manual' ? coverage.last : opts.end;
      hourly = await forecast('hourly', location, start, end, signal);
      if (signal.aborted) return;
      indexed = indexHourly(hourly);
      days = new Map();
      for (let date = start; date <= end; date = addDays(date, 1)) {
        days.set(date, assessPeriod(date, opts.period, location.timezone, indexed, today, scoring));
      }
    }
    if (signal.aborted) return;
    if (today !== localParts(Date.now(), location.timezone).date) return runQuery();
    const plan = evaluatePlan({ ...opts, days }, scoring);
    if (!plan.current) {
      if (plan.weekendExcluded) throw new Error('所选日期内没有连续 ' + opts.length + ' 个工作日。请允许周末或缩短行程。');
      if (plan.temperatureMissing) throw new Error('气温预报不完整，暂时无法判断是否符合气温条件。');
      if (plan.temperatureExcluded) throw new Error('没有连续 ' + opts.length + ' 天符合气温条件（' + temperatureLabel(opts) + '）。请放宽气温范围或缩短行程。');
      throw new Error('所选日期范围没有足够的连续天数。');
    }
    renderComparison(plan, opts, { daily, hourly, indexed, days, location, signal });
    const payload = daily.stale && !hourly?.stale ? daily : hourly || daily;
    const updated = localParts(Date.parse(payload.updatedAt), location.timezone);
    updateStatus(payload.stale ? '暂时无法更新，显示 ' + shortDate(updated.date) + ' ' + updated.time + ' 的旧预报'
      : location.name + ' 当地 ' + shortDate(updated.date) + ' ' + updated.time + ' 获取的预报', payload.stale ? 'error' : '');
    return true;
  } catch (error) {
    if (!signal.aborted) updateStatus(error.message || '暂时无法获取天气，请重试。', 'error');
  } finally {
    if (!signal.aborted) submit.disabled = false;
  }
}

function periodLabel(selected) {
  if (selected.preset === 'all') return '全天';
  const overnight = selected.overnight || (selected.until === 0 && selected.from > 0);
  return '每天 ' + selected.start + '–' + (overnight ? '次日 ' : '') + selected.end;
}

function reasonText(window, manual) {
  const notices = window.days.flatMap(day => (day.reasons || []).map(reason => [reason, day.date]));
  const grouped = new Map();
  for (const [reason, date] of notices) grouped.set(reason, [...(grouped.get(reason) || []), date]);
  const priority = ['有明显降雨风险', '有预报提示雷雨', '有预报提示冻雨', '有预报提示雪',
    '部分预报风速较高', '各家预报有分歧'];
  const concerns = [...grouped].sort(([a], [b]) => {
    const rank = text => priority.includes(text) ? priority.indexOf(text) : priority.length;
    return rank(a) - rank(b);
  }).slice(0, 4).map(([reason, dates]) => dates.length === window.days.length
    ? reason : dates.map(shortDate).join('、') + ' ' + reason);
  const lead = {
    strict: window.days.some(day => day.diverge) ? '综合预报偏向晴好，仍有不确定性。' : '预计以晴或多云为主，明显降雨的风险较低。',
    loose: '这段可能有阴天，降雨风险较低，可考虑出行。',
    trend: '这段预报把握有限，适合先作备选。',
    unsuitable: manual ? '所选日期的天气不太适合户外出行。' : '所查范围内没有符合晴好或阴天放宽的时段。',
    unavailable: '没有足够的预报支持这段行程。'
  };
  return lead[window.tier] + (concerns.length ? concerns.join('。') + '。' : '');
}

function renderPackingAdvice(current, opts, context) {
  const panel = byId('packingAdvice');
  panel.replaceChildren();
  const advice = recommendPacking(context.daily.data, current.start, opts.length);
  if (!advice.available) {
    const missing = advice.missingDates?.length
      ? '缺少预报：' + advice.missingDates.map(shortDate).join('、') + '。' : '';
    panel.append(element('p', advice.reason + missing, 'planner-packing-note'));
    return;
  }

  panel.append(element('p',
    dateLabel(advice.departure) + ' 出发 · ' + opts.length + ' 天 · ' +
    dateLabel(advice.returnDate) + ' 结束 · 出发当天身上的白天衣物不计入 · 默认有洗衣机',
    'planner-packing-intro'));

  const list = element('ul', null, 'planner-packing-list');
  for (const item of advice.items) {
    const row = element('li');
    row.append(element('strong', item.name + ' × ' + item.quantity + ' ' + item.unit),
      element('small', item.reason));
    list.append(row);
  }
  if (!advice.items.length) {
    list.append(element('li', '当天往返，无需额外换洗衣物。'));
  }
  panel.append(list);
  const weatherBasis = advice.days.map(day =>
    shortDate(day.date) + ' ' + temperature(day.lo, day.hi) +
    ((day.rainy || advice.rainDates.includes(day.date)) ? ' · 有雨风险' : '')
  ).join('；');
  panel.append(element('p', '天气依据：' + weatherBasis, 'planner-packing-note'));
  panel.append(element('p', advice.rule, 'planner-packing-note'));

  if (advice.uncertainDates.length) {
    panel.append(element('p',
      '以下日期预报距离较远或有效来源较少：' + advice.uncertainDates.map(shortDate).join('、') +
      '。临近出发再刷新衣物清单。', 'planner-packing-note'));
  }
  if (context.daily.stale) {
    panel.append(element('p', '当前使用的是缓存预报，建议临近出发重新查询。', 'planner-packing-note'));
  }
}

function weatherGlyph(day) {
  const icons = {
    clear: 'M12 7.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19m0-14-1.4 1.4M6.4 17.6 5 19',
    cloud: 'M6 17h11a3.7 3.7 0 1 0-.4-7.4 5.1 5.1 0 0 0-9.8 1.5A3 3 0 1 0 6 17Z',
    rain: 'M6 14h11a3.6 3.6 0 1 0-.4-7.1 5 5 0 0 0-9.7 1.5A2.9 2.9 0 1 0 6 14Zm2 3-1.5 3m6-3-1.5 3m6-3-1.5 3',
    unknown: 'M6 12h12'
  };
  const key = !day.n ? 'unknown' : day.severe === '雪' ? 'snow' : day.severe === '雷雨' ? 'storm'
    : day.rainy || day.severe || /雨/.test(day.modal) ? 'rain'
      : day.modal === '晴' ? 'clear' : day.modal === '多云' ? 'partly' : 'cloud';
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox','0 0 24 24');
  svg.setAttribute('class','planner-weather-icon');
  svg.dataset.sky = key;
  svg.setAttribute('aria-hidden','true');
  function shape(d, type) {
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', d);
    path.setAttribute('class', type);
    svg.append(path);
  }
  if (key === 'partly') shape('M8 2.5a5 5 0 1 0 0 10a5 5 0 1 0 0-10', 'sun-disc');
  if (key === 'storm' || key === 'snow') {
    shape(icons.rain.split('Zm')[0] + 'Z', 'cloud-body');
    if (key === 'storm') shape('M14 11l-5 6h3l-2 5 6-7h-3Z', 'sun-disc');
    else shape('M8 17v.2m7-.2v.2M6 20v.2m6-.2v.2m6-.2v.2', 'ice');
  } else if (key === 'rain') {
    shape(icons.rain.split('Zm')[0] + 'Z', 'cloud-body');
    shape('M8 17l-1.5 3M13 17l-1.5 3M18 17l-1.5 3', 'rain-drops');
  } else if (key === 'cloud' || key === 'partly') {
    shape(icons.cloud, 'cloud-body');
  } else {
    shape(icons[key], key);
  }
  return svg;
}

function rainLine(days) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const height = 65;
  svg.setAttribute('viewBox', '0 0 1000 ' + height);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('class', 'planner-rain-flow');
  svg.setAttribute('aria-hidden', 'true');
  const part = (tag, attrs) => {
    const node = document.createElementNS(ns, tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    return node;
  };
  for (const y of [8, 32, 56]) svg.append(part('line', { x1:0,x2:1000,y1:y,y2:y,class:'planner-rain-guide' }));
  const groups = [];
  let group = [];
  days.forEach((day, i) => {
    if (day.n && Number.isFinite(day.popMax)) {
      group.push([(i + .5) * 1000 / days.length, 56 - Math.max(0, Math.min(100, day.popMax)) * .48]);
    } else if (group.length) { groups.push(group); group = []; }
  });
  if (group.length) groups.push(group);
  for (const points of groups) {
    const [[firstX, firstY]] = points;
    let line = 'M' + firstX + ',' + firstY;
    for (let i = 1; i < points.length; i++) {
      const [lastX, lastY] = points[i - 1], [x,y] = points[i], mid = (lastX + x) / 2;
      line += ' C' + mid + ',' + lastY + ' ' + mid + ',' + y + ' ' + x + ',' + y;
    }
    if (points.length > 1) {
      svg.append(part('path', {d:line + ' V56 H' + firstX + ' Z',class:'planner-rain-area'}));
      svg.append(part('path', {d:line,class:'planner-rain-stroke'}));
    }

  }
  return svg;
}

function reveal(node, keyframes, duration) {
  if (!motionPreference.matches) node.animate(keyframes, { duration, easing: motionEase });
}

function selectDay(day, i, animate = false) {
  resultDays.style.setProperty('--active-day', i);
  resultDays.querySelectorAll('button').forEach((item, j) => {
    if (j === i) item.setAttribute('aria-current', 'date');
    else item.removeAttribute('aria-current');
  });
  const conditions = day.n ? (day.severe || (day.rainy ? '有雨' : day.modal)) : '预报不足';
  daySummary.replaceChildren(
    element('strong', dateLabel(day.date) + ' · ' + conditions),
    element('span', day.n
      ? temperature(day.lo, day.hi) + ' · 降雨 ' + percentage(day.popMax) : '无可用数据')
  );
  if (animate) {
    daySummary.getAnimations().forEach(animation => animation.cancel());
    reveal(daySummary, [{ opacity: .4, transform: 'translateY(3px)' }, { opacity: 1, transform: 'translateY(0)' }], 180);
  }
}

function dateControls(group, event, current, activate) {
  const controls = [...group.querySelectorAll('button')];
  const moves = { ArrowLeft: -1, ArrowRight: 1, Home: 0, End: controls.length - 1 };
  if (!Object.hasOwn(moves, event.key)) return;
  event.preventDefault();
  const next = event.key === 'Home' || event.key === 'End' ? moves[event.key]
    : (current + moves[event.key] + controls.length) % controls.length;
  controls[next].focus();
  if (next !== current) activate(controls[next]);
}

// Fade only the edge that actually has more content, without blocking taps.
function updateEdges(scroller) {
  const delta = scroller.scrollWidth - scroller.clientWidth;
  scroller.classList.toggle('can-scroll-right', scroller.scrollLeft < delta - 1);
  scroller.classList.toggle('can-scroll-left', scroller.scrollLeft > 1);
}
const edgeObserver = typeof ResizeObserver === 'function' &&
  new ResizeObserver(entries => entries.forEach(({ target }) => updateEdges(target)));
for (const scroller of [windowSwitch, resultDays.parentElement]) {
  scroller.addEventListener('scroll', () => updateEdges(scroller), { passive: true });
  if (edgeObserver) edgeObserver.observe(scroller);
}
function tripTier(window, goal) {
  if (goal === 'dry' && window.allDry) return window.dryConfidence === 2 ? '预计无雨' : '无雨趋势，仅供参考';
  if (window.tier !== 'strict') return TIERS[window.tier];
  return window.allSunny ? '晴天' : '晴或多云';
}
function renderComparison(plan, opts, context) {
  const choices = plan.alternatives.filter(window => window.tier !== 'unavailable');
  const ranked = choices.slice(0, 4);
  const sunny = choices.find(window => window.allSunny);
  if (opts.goal !== 'dry' && opts.mode === 'auto' && !plan.current.allSunny && sunny && !ranked.includes(sunny)) ranked[3] = sunny;
  const windows = [plan.current, ...ranked];
  let selected = 0;
  const controls = windows.map((window, i) => {
    const control = button(windowLabel(window), () => show(i));
    control.setAttribute('aria-pressed', String(i === 0));
    control.title = tripTier(window, opts.goal);
    control.addEventListener('keydown', event => dateControls(windowSwitch, event, i, item => item.click()));
    return control;
  });
  windowSwitch.replaceChildren(...controls);
  windowSwitch.hidden = controls.length <= 1;
  windowSwitch.scrollLeft = 0;
  function show(i, animate = true) {
    if (context.signal.aborted || (animate && selected === i)) return;
    selected = i;
    if (animate && windowSwitch.clientWidth < windowSwitch.scrollWidth) {
      const box = controls[i].getBoundingClientRect();
      const track = windowSwitch.getBoundingClientRect();
      if (box.left < track.left + 24 || box.right > track.right - 24) {
        windowSwitch.scrollBy({ left: box.left - track.left + (box.width - track.width) / 2,
          behavior: motionPreference.matches ? 'instant' : 'smooth' });
      }
    }
    controls.forEach((control, index) => control.setAttribute('aria-pressed', String(index === i)));
    detailController?.abort();
    detail.hidden = true;
    detail.replaceChildren();
    if (i === 0) {
      renderPlan(plan, opts, context, { ranked, animate });
      return;
    }
    const window = windows[i];
    const comparisonOptions = { ...opts, mode: 'manual', start: window.start, end: window.end };
    // Use the same data/rules as a manual query without changing the user's search conditions.
    const comparison = evaluatePlan({ ...comparisonOptions, days: context.days }, scoring);
    renderPlan(comparison, comparisonOptions, context, { ranked, animate, comparison: true, originalManual: opts.mode === 'manual' });
  }
  show(0, false);
}

function renderPlan(plan, opts, context, { ranked, animate, comparison = false, originalManual = opts.mode === 'manual' }) {
  const current = plan.current;
  const manual = opts.mode === 'manual';
  const hasData = current.tier !== 'unavailable';
  // A dry, overcast trip is not the same as a run of sunny days.
  const allSunny = current.allSunny ?? (current.tier === 'strict' && current.days.every(day => day.modal === '晴'));
  const elapsed = manual && opts.elapsed && current.start < opts.earliest;
  const mismatch = Boolean(plan.temperatureMismatches?.length);
  const dry = opts.goal === 'dry';
  const accepted = (dry ? current.dryConfidence === 2 : allSunny) && !elapsed && !mismatch;
  const dryTrend = dry && current.dryConfidence === 1 && !elapsed && !mismatch;
  const requested = dry ? (opts.length === 1 ? '无雨' : opts.length + ' 天无雨')
    : (opts.length === 1 ? '晴天' : opts.length + ' 天连晴');
  const laterSunny = !dry && !manual && !accepted && ranked.find(window => window.allSunny);
  const noWindow = !manual && !accepted && !dryTrend;
  const last = plan.lastValidDate || [...context.days.values()]
    .filter(day => day.date <= opts.end && day.date >= opts.start && day.n > 0).at(-1)?.date;
  const coverage = plan.confirmation;
  const limited = hasData && coverage.count === 0;
  const limitation = coverage.tooFar && coverage.tooFew ? '日期较远或预报机构不足'
    : coverage.tooFar ? '日期超出 7 天判断范围' : coverage.tooFew ? '提供预报的机构不足 ' + (dry ? '2' : '3') + ' 家' : '预报信息不足';
  const statusLabel = !hasData ? '预报还不够' : elapsed ? '今天的时段已过' : mismatch ? '气温不符'
    : dryTrend ? '可能无雨，先作备选'
    : dry && accepted ? '预计 ' + requested
    : dry && noWindow ? (limited ? '暂不能确认无雨' : '暂未见 ' + requested)
    : dry ? (current.days.some(day => day.rainy || day.severe || day.mmMed >= 0.1 || day.popMax >= 30 || day.mist)
      ? '有降雨风险' : '暂不能确认无雨')
    : laterSunny ? '周末有' + (opts.length === 1 ? '晴天' : '连晴')
    : noWindow && limited ? '暂不能确认' + (opts.length === 1 ? '晴天' : '连晴')
    : noWindow ? '暂未见 ' + requested
      : allSunny ? (opts.length === 1 ? '预计晴天' : '预计 ' + requested) : {
        strict: '晴或多云', loose: '含阴天', trend: '仅供参考', unsuitable: '天气欠佳'
      }[current.tier];
  const verdict = element('h2', statusLabel);
  verdict.dataset.tier = dry && accepted ? 'strict' : dryTrend ? 'trend' : current.tier;
  const numericDate = date => date.slice(5).replace('-', '.');
  const range = element('p', numericDate(current.start) + (current.start === current.end ? '' : ' – ' + numericDate(current.end)), 'planner-window-dates');
  range.setAttribute('aria-label', windowLabel(current));
  // A far-out, low-confidence comparison can rank above a rainy short-term window.
  // Use the highest-ranked assessable trip for the verdict, not the comparison.
  const basis = noWindow && !laterSunny && coverage.first ? coverage.first : current;
  const [oldLead, ...detail] = reasonText(basis, manual || basis !== current).split('。').filter(Boolean);
  const lead = dry ? (accepted ? '多云、阴天也可以，各天预计降雨风险较低'
    : dryTrend ? '目前没看到明显降雨，但预报较远或数据不足'
    : '目前不能确认所选时段每天无雨') : oldLead;
  const verdictBox = element('div', null, 'planner-verdict');
  const headline = element('div', null, 'planner-verdict-headline');
  let summary = lead + '。';
  if (noWindow) {
    headline.append(verdict);
    if (hasData && last) {
      const suffix = {
        strict: '有适合出行的多云时段', loose: '较少雨的时段也有阴天',
        trend: '预报把握有限，还需观察', unsuitable: '没有符合条件的日期'
      }[current.tier];
      const hazard = basis.days.find(day => day.severe)?.severe;
      const risk = hazard || (basis.days.some(day => day.rainy) ? '降雨' : '');
      summary = laterSunny ? windowLabel(laterSunny) + ' 预计有' + requested + '，包含周末。'
        : limited ? limitation + '，仅供参考。'
        : dry && coverage.count === coverage.total && coverage.lastEnd >= last ? '没有找到同时符合你条件且降雨风险较低的日期。'
        : coverage.count === 1 ? '仅 ' + windowLabel(basis) + ' 可判断' + (risk ? '，有' + risk + '风险。' : '。')
        : coverage.count < coverage.total || coverage.lastEnd < last
          ? '可判断 ' + coverage.count + ' 段，最晚至 ' + shortDate(coverage.lastEnd) + '。'
          : suffix + '。';
    }
  } else {
    headline.append(verdict, range);
    if (accepted) summary = dry ? '多云、阴天也可以；目前降雨风险较低，出发前再看。'
      : current.days.some(day => day.diverge) ? '部分预报仍有分歧，临行前再核对。' : '各天均以晴为主，明显降雨风险较低。';
    if (dryTrend) summary = '目前没看到明显降雨，但预报把握有限，不建议现在定行程。';
    else if (limited && current.tier === 'trend' && !mismatch) summary = limitation + '，仅供参考。';
    if (elapsed) summary = '仅展示所选时段，不作为出行建议。';
  }
  if (opts.period.preset !== 'all') summary = periodLabel(opts.period) + ' · ' + summary;
  const description = element('p', summary, 'planner-result-summary');
  if (noWindow && !laterSunny && hasData && last) {
    const horizon = element('span', '预报可查至 ' + shortDate(last) + '。');
    horizon.style.display = 'inline-block';
    description.append(' ', horizon);
  }
  verdictBox.append(headline, description);
  const breakdown = element('details', null, 'planner-result-details');
  const notes = detail.length ? detail.join('。') + '。' : '';
  const score = basis.score != null ? '天气评分 ' + Math.round(basis.score) + ' 分。' : '';
  const judgment = dry ? '无雨模式不限云量。每日报雨量中位数须低于 0.1 毫米，已知降雨概率须低于 30%，且没有雨雪风险信号；建议段还须每天至少两家机构且不超过 7 天。'
    : noWindow || limited ? '确认' + (opts.length === 1 ? '晴天' : '连晴') + '需要每天至少 3 家机构提供预报，最远提前 7 天。多云和阴天不算晴天。' : '';
  breakdown.append(element('summary', '判断依据'), element('p',
    judgment + windowLabel(basis) + '：' + lead + '。' + notes + score));
  verdictBox.append(breakdown);
  const temperatureFilter = temperatureLabel(opts);
  if (temperatureFilter && mismatch) {
    const constraint = element('div', null, 'planner-temp-status');
    const misses = plan.temperatureMismatches || [];
    constraint.dataset.match = misses.length ? 'no' : 'yes';
    constraint.append(element('strong', misses.length ? '气温不符合设定' : '符合气温设定'));
    constraint.append(element('span', temperatureFilter));
    if (misses.length) {
      const days = misses.map(day => shortDate(day.date) + '：' + (day.missing ? '预报不足' :
        [day.below ? '最低 ' + day.low + '℃' : '', day.above ? '最高 ' + day.high + '℃' : ''].filter(Boolean).join('、')));
      constraint.append(element('p', days.join('；')));
    }
    verdictBox.append(constraint);
  }
  const hero = byId('bestWindow');
  hero.replaceChildren(verdictBox);
  hero.hidden = false;
  hero.dataset.mode = noWindow ? 'search' : 'dates';
  document.querySelector('.planner-hero').dataset.sunny = String(allSunny && accepted);
  byId('comparisonTitle').textContent = noWindow || dryTrend || comparison ? '日期对比' : '行程天气';
  const caption = byId('comparisonNote');
  caption.hidden = !noWindow && !dryTrend && !comparison;
  caption.textContent = laterSunny ? '当前优先显示工作日，也可比较含周末的日期。'
    : current.days.every(day => day.nOrg === 1) ? '每日仅 1 家机构预报，仅供参考。'
    : comparison ? '正在对比其他日期' : dry ? '以下日期仅供对比，不是确认的无雨时段。' : '以下日期仅供对比，不是连晴推荐。';
  renderPackingAdvice(current, opts, context);

  const dailyButtons = current.days.map((day, i) => {
    const control = button(null, () => {
      selectDay(day, i, true);
      openHours(day, control, opts, context);
    });
    control.addEventListener('keydown', event => dateControls(resultDays, event, i, item => item.click()));
    control.setAttribute('aria-controls', 'hourDetails');
    control.setAttribute('aria-expanded', 'false');
    const date = element('span', shortDate(day.date), 'planner-day-date');
    date.append(element('small', weekdays[weekday(day.date)]));
    const conditions = day.n ? (day.severe || (day.rainy ? '有雨' : day.modal)) : '预报不足';
    const weather = element('span', conditions, 'planner-day-weather');
    const temp = element('strong', day.n ? temperature(day.lo, day.hi) : '—', 'planner-day-temperature');
    const chance = Number.isFinite(day.popMax) && day.n ? Math.max(0, Math.min(100, day.popMax)) : null;
    if (chance != null) {
      // Keep circular data points at any width; the SVG itself stretches horizontally.
      control.style.setProperty('--rain-point', (56 - chance * .48) / 65);
    }
    const rain = element('span', percentage(chance), 'planner-day-rain');
    rain.setAttribute('aria-label', chance == null ? '降雨概率未知' : '降雨概率 ' + Math.round(chance) + '%');
    control.append(date, weatherGlyph(day), weather, temp, rain);
    return control;
  });
  resultDays.style.setProperty('--planner-day-count', current.days.length);
  const cursor = element('span', null, 'planner-day-cursor');
  cursor.setAttribute('aria-hidden', 'true');
  const curve = rainLine(current.days);
  resultDays.replaceChildren(cursor, ...dailyButtons, curve);
  resultDays.parentElement.scrollLeft = 0;
  selectDay(current.days[0], 0);
  if (animate) reveal(curve, [{ opacity: .25, clipPath: 'inset(0 62% 0 0)' }, { opacity: 1, clipPath: 'inset(0 0 0 0)' }], 300);
  const alternatives = byId('alternatives');
  const items = ranked;
  const alternativeBody = byId('alternativesBody');
  alternativeBody.replaceChildren();
  byId('alternativesTitle').textContent = comparison ? '应用日期' : originalManual ? '附近更合适的日期' : '其他日期';
  const showNoAlternatives = originalManual && !comparison && ['unsuitable', 'unavailable'].includes(current.tier) && !items.length;
  alternatives.hidden = !comparison && !items.length && !showNoAlternatives;
  if (showNoAlternatives) {
    alternativeBody.append(element('p', '当前预报范围内暂未找到更合适的同长度行程。', 'planner-help'));
  }
  const applyDates = window => {
    form.elements.mode.value = 'manual';
    startDate.value = window.start;
    endDate.value = window.end;
    updateModeFields();
    savePreferences();
    runQuery();
  };
  if (comparison) {
    const control = button('使用这段日期作为手动行程', () => applyDates(current));
    control.className = 'planner-alt-button';
    alternativeBody.append(control);
  } else {
    for (const window of items) {
      const control = button(windowLabel(window) + ' · ' + tripTier(window, opts.goal) + ' · ' + Math.round(window.score) + ' 分',
        () => applyDates(window));
      control.className = 'planner-alt-button';
      alternativeBody.append(control);
    }
  }
  byId('dataNote').textContent = (context.daily.scope === 'guangzhou-districts'
    ? '广州按荔湾、越秀、天河和海珠四个城区参考点综合分析。'
    : context.location.name + ' 按城市参考点分析。')
    + ' 使用六个预报模式，同一机构的模式合并参考。远期或部分时段可能只有少量模式有数据。';
  byId('guangzhouEvidence').hidden = context.daily.scope !== 'guangzhou-districts';
  result.dataset.city = context.location.id;
  result.hidden = false;
  updateEdges(windowSwitch);
  updateEdges(resultDays.parentElement);
}

function renderHorizon(daily, location, signal) {
  const panel = byId('forecastHorizon');
  const list = byId('horizonDays');
  const byDate = new Map(daily.data.map(row => [row.date, assessDay(row)]));
  const all = [];
  const firstDay = daily.data.find(day => day.n > 0)?.date || daily.start;
  const lastDay = daily.data.findLast(day => day.n > 0)?.date || daily.end;
  for (let date = firstDay; date <= lastDay; date = addDays(date, 1)) {
    all.push(byDate.get(date) || { date, n: 0 });
  }
  if (!all.length) return;
  const rows = all.map(day => {
    const cell = element('li', null, 'planner-horizon-day');
    cell.dataset.date = day.date;
    const entry = element('details', null, 'planner-horizon-entry');
    const summary = element('summary');
    const date = element('time', day.date.slice(5).replace('-', '.'));
    date.dateTime = day.date;
    date.append(element('small', day.date === localParts(Date.now(), location.timezone).date ? '今天' : weekdays[weekday(day.date)]));
    const weather = element('span', null, 'planner-horizon-weather');
    weather.append(weatherGlyph(day), element('span', day.n
      ? (day.severe || (day.rainy ? '有雨' : day.modal)) : '预报不足'));
    const rain = element('span', percentage(day.popMax), 'planner-horizon-rain');
    rain.setAttribute('aria-label', '最高降雨概率 ' + percentage(day.popMax));
    summary.append(date, weather, element('strong', temperature(day.lo, day.hi), 'planner-horizon-temp'), rain);
    const panel = element('div', null, 'planner-horizon-dayinfo');
    panel.append(element('span', '降雨中位 ' + percentage(day.popMed)),
      element('span', '最高降雨 ' + percentage(day.popMax)));
    if (day.n) {
      const sources = Number.isInteger(day.nOrg) ? day.nOrg + ' 家 / ' + day.n + ' 模式' : day.n + ' 个模式';
      const confidence = day.confText || ['低','低','中','高'][day.conf] || '未知';
      panel.append(element('span', sources), element('span', '评分 ' + (Number.isFinite(day.score) ? Math.round(day.score) : '—')
        + ' · 可信度 ' + confidence));
      if (Number.isFinite(day.lead)) panel.append(element('span', day.lead <= 3 ? '短期' : day.lead <= 7 ? '中期' : '仅作趋势'));
      if (day.mist) panel.append(element('span', '少数模式提示零星小雨'));
    } else {
      panel.append(element('span', '暂无模式数据'));
    }
    entry.append(summary,panel);
    cell.append(entry);
    return cell;
  });
  const updated = localParts(Date.parse(daily.updatedAt), location.timezone);
  byId('horizonRange').textContent = location.name + ' · ' + windowLabel({start:firstDay,end:lastDay});
  byId('horizonUpdated').textContent = (daily.stale ? '缓存于 ' : '当地更新 ') + shortDate(updated.date) + ' ' + updated.time;
  byId('horizonCount').textContent = all.length + ' 天';
  panel.dataset.city = location.id;
  byId('horizonModelNote').hidden = daily.scope !== 'guangzhou-districts';
  list.replaceChildren(...rows);
  panel.hidden = false;
  const chart = { days: all.map(day => ({ ...day, date: day.date.slice(5) })), planner: true, overview: true };
  renderTrend(chart);
  if (daily.scope === 'guangzhou-districts') addGuangzhouModelLine(chart, daily, signal);
}

async function addGuangzhouModelLine(chart, daily, signal) {
  // The same public Guangzhou endpoint as the legacy view provides the
  // four-district series. This supplemental line never blocks the main forecast.
  try {
    const key = daily.start + '/' + daily.end;
    let report = guangzhouModelCache?.key === key && Date.now() - guangzhouModelCache.time < 300_000
      ? guangzhouModelCache.report : null;
    if (!report) {
      report = await getJson(window.GZ_API_BASE || '/api/forecast', signal);
      if (signal.aborted || report.stale || !Array.isArray(report.days)
        || !Number.isFinite(Date.parse(report.updatedAt))) return;
      guangzhouModelCache = { key, time: Date.now(), report };
    }
    if (signal.aborted || Math.abs(Date.parse(report.updatedAt) - Date.parse(daily.updatedAt)) > 90 * 60_000) return;
    const values = new Map(report.days.flatMap(row => {
      const model = row.recs?.find(source => source.p === 'ecmwf_ifs025' && Number.isFinite(source.hi));
      return model ? [[row.date, model]] : [];
    }));
    for (const day of chart.days) if (values.has(day.date)) day.recs = [values.get(day.date)];
    if (chart.days.some(day => day.recs?.length)) {
      byId('horizonModelNote').hidden = true;
      renderTrend(chart);
    }
  } catch {
    // Keep the daily chart usable if the optional Guangzhou source is unavailable.
  }
}

function numberRange(rows, index, unit, digits = 0) {
  const values = rows.map(row => row[index]).filter(Number.isFinite);
  if (!values.length) return '—';
  const lo = Math.min(...values).toFixed(digits);
  const hi = Math.max(...values).toFixed(digits);
  return (lo === hi ? hi : lo + '–' + hi) + unit;
}

async function openHours(day, control, opts, context) {
  const opening = control.getAttribute('aria-expanded') !== 'true';
  byId('resultDays').querySelectorAll('button').forEach(item => item.setAttribute('aria-expanded', 'false'));
  detailController?.abort();
  detail.replaceChildren();
  detail.hidden = !opening;
  if (!opening) return;
  control.setAttribute('aria-expanded', 'true');
  detailController = new AbortController();
  const { signal } = detailController;
  const heading = element('h3', dateLabel(day.date) + ' · 逐小时天气');
  const message = element('p', '正在读取逐小时预报…');
  message.setAttribute('role', 'status');
  detail.append(heading);
  if (day.orgs?.length > 1 && day.diverge) {
    detail.append(element('p', '各家判断 · ' + day.orgs.map(org => org.org + ' ' + org.cat).join(' / ')));
  }
  detail.append(message);
  reveal(detail, [{ opacity: .4, transform: 'translateY(4px)' }, { opacity: 1, transform: 'translateY(0)' }], 180);
  try {
    const hourly = context.hourly || await forecast('hourly', context.location, day.date, day.date, signal);
    if (signal.aborted || context.signal.aborted) return;
    const slots = hourDetails(day.date, opts.period, context.location.timezone, context.indexed || indexHourly(hourly));
    const weather = slots.filter(slot => slot.values.some(Boolean));
    if (!weather.length) {
      message.textContent = slots.length ? '这段时间没有逐小时预报。' : '当地时钟跳时，这段时间没有可用小时。';
      return;
    }
    const counts = new Map();
    for (const slot of slots) counts.set(slot.date + slot.time, 1 + (counts.get(slot.date + slot.time) || 0));
    message.textContent = '以下为当地时间，数值范围反映各模式差异。降水量为整小时预报。'
      + (hourly.stale ? ' 当前显示旧的逐小时预报。' : '');
    const scroll = element('div', null, 'planner-table-scroll');
    scroll.tabIndex = 0;
    scroll.setAttribute('aria-label', '可横向滚动查看逐小时天气表');
    const table = element('table', null, 'planner-table');
    const header = table.createTHead().insertRow();
    for (const label of ['时间', '天气', '气温', '体感', '降雨概率', '降水', '云量', '风速']) {
      const headingCell = element('th', label);
      headingCell.scope = 'col';
      header.append(headingCell);
    }
    const body = table.createTBody();
    for (const slot of slots) {
      const rows = slot.values.filter(Boolean);
      const offset = slot.offset / 60;
      const repeated = counts.get(slot.date + slot.time) > 1;
      const time = (slot.date === day.date ? '' : slot.date < day.date ? '前一日 ' : '次日 ') + slot.time +
        (repeated ? ' (UTC' + (offset >= 0 ? '+' : '') + offset + ')' : '');
      const conditions = [...new Set(rows.map(row => weatherLabel(row[0])))].join(' / ');
      const values = [time, conditions || '暂无预报', numberRange(rows, 1, '℃'), numberRange(rows, 2, '℃'),
        numberRange(rows, 4, '%'), numberRange(rows, 3, ' mm', 1), numberRange(rows, 5, '%'), numberRange(rows, 6, ' km/h')];
      const row = body.insertRow();
      for (const value of values) row.append(element('td', value));
    }
    scroll.append(table);
    detail.append(scroll);
  } catch (error) {
    if (signal.aborted) return;
    message.textContent = error.message || '无法获取逐小时预报。';
    detail.append(button('重试', () => {
      control.setAttribute('aria-expanded', 'false');
      openHours(day, control, opts, context);
    }));
  }
}

// A change of day or the end of today's selected period invalidates a
// recommendation even without a click. Wake-on-resume also covers a throttled
// background tab and restoration from the browser's back/forward cache.
function scheduleRollover(location) {
  clearTimeout(rolloverTimer);
  const now = Date.now();
  const { timezone } = location;
  const slot = period();
  nextCheckAt = nextLocalDay(now, timezone);
  if (slot && slot.preset !== 'all') {
    const end = selectedHours(localDay, slot, timezone).at(-1)?.endStamp;
    if (end > now) nextCheckAt = Math.min(nextCheckAt, end);
  }
  rolloverTimer = setTimeout(checkRollover, Math.max(1, nextCheckAt - now + 50));
}

function checkRollover() {
  if (document.hidden) return;
  const now = Date.now();
  if (now >= nextCheckAt || localDay !== localParts(now, city.timezone).date) {
    runQuery();
  } else {
    scheduleRollover(city);
  }
}
document.addEventListener('visibilitychange', checkRollover);
window.addEventListener('pageshow', checkRollover);

cityInput.value = city.name;
renderShortcuts();
resetCalendar();
updateModeFields();
runQuery();
