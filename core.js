// Ядро тренажёра: чистые функции без DOM и IndexedDB.
// Все чарты, пороги и правила берутся из data/*.json — здесь только механика.

export const RANKS = 'AKQJT98765432';
export const SUITS = ['s', 'h', 'd', 'c'];

export const ACTION_LABELS = {
  fold: 'Фолд',
  call: 'Колл',
  check: 'Чек',
  raise: 'Опен',
  '3bet': '3-бет',
  '4bet': '4-бет',
  push: 'Олл-ин',
  bet: 'Ставка',
  checkraise: 'Чек-рейз',
};

export const ACTION_COLORS = {
  fold: '#3b4252',
  call: '#2f80ed',
  check: '#5b6b80',
  raise: '#e0533d',
  '3bet': '#e0533d',
  '4bet': '#b5367a',
  push: '#8e44ad',
  bet: '#e0533d',
  checkraise: '#b5367a',
};

export const VERDICT = { CORRECT: 'верно', OK: 'допустимо', ERROR: 'ошибка' };

// ---------- случайные числа ----------
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function weightedPick(items, weightFn, rng = Math.random) {
  let total = 0;
  const ws = items.map((it) => {
    const w = Math.max(0, Number(weightFn(it)) || 0);
    total += w;
    return w;
  });
  if (!items.length || total <= 0) return undefined;
  let r = rng() * total;
  for (let i = 0; i < items.length; i++) {
    r -= ws[i];
    if (r < 0) return items[i];
  }
  return items[items.length - 1];
}

// ---------- руки ----------
export function comboCount(hand) {
  if (hand.length === 2) return 6;
  return hand[2] === 's' ? 4 : 12;
}

export function handFromHole(hole) {
  const [a, b] = hole;
  const ra = a[0], rb = b[0];
  if (ra === rb) return ra + rb;
  const hi = RANKS.indexOf(ra) < RANKS.indexOf(rb) ? ra : rb;
  const lo = hi === ra ? rb : ra;
  return hi + lo + (a[1] === b[1] ? 's' : 'o');
}

export function holesForHand(hand) {
  const r1 = hand[0], r2 = hand[1];
  const out = [];
  if (hand.length === 2) {
    for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) out.push([r1 + SUITS[i], r2 + SUITS[j]]);
  } else if (hand[2] === 's') {
    for (const s of SUITS) out.push([r1 + s, r2 + s]);
  } else {
    for (const s1 of SUITS) for (const s2 of SUITS) if (s1 !== s2) out.push([r1 + s1, r2 + s2]);
  }
  return out;
}

/** Случайная рука с весами по числу комбо (пара 6, одномастная 4, разномастная 12). */
export function randomHand(handList, combos, rng = Math.random) {
  return weightedPick(handList, (h) => (combos && combos[h]) || comboCount(h), rng);
}

export function randomHole(hand, rng = Math.random) {
  const hs = holesForHand(hand);
  return hs[Math.floor(rng() * hs.length)];
}

/** Позиция руки в сетке 13×13: [строка, столбец]. */
export function gridPos(hand) {
  const i = RANKS.indexOf(hand[0]);
  const j = RANKS.indexOf(hand[1]);
  if (hand.length === 2) return [i, i];
  return hand[2] === 's' ? [i, j] : [j, i];
}

// ---------- вердикт ----------
export function actionFreq(entry, action) {
  if (!entry) return 0;
  return Number(entry[action]) || 0;
}

export function verdictFor(entry, action, thresholds) {
  const f = actionFreq(entry, action);
  if (f >= thresholds.correct_min_freq) return VERDICT.CORRECT;
  if (f >= thresholds.acceptable_min_freq) return VERDICT.OK;
  return VERDICT.ERROR;
}

/** Действия с максимальной частотой (при смешанной стратегии их может быть несколько). */
export function bestActions(entry) {
  if (!entry) return [];
  let max = -1;
  for (const v of Object.values(entry)) max = Math.max(max, v);
  return Object.keys(entry).filter((a) => entry[a] === max);
}

/** Ключ error_weights_bb для пары «надо было — нажал». */
export function errorCostKey(actions, best, chosen) {
  if (best === chosen) return null;
  if (actions.includes('push')) {
    if (best === 'fold' && chosen === 'push') return 'push_should_fold';
    if (best === 'push' && chosen === 'fold') return 'fold_should_push';
    return null;
  }
  if (actions.includes('raise')) {
    if (best === 'fold' && chosen === 'raise') return 'opened_fold_hand';
    if (best === 'raise' && chosen === 'fold') return 'folded_open_hand';
    return null;
  }
  if (actions.includes('4bet')) {
    if (best === 'fold' && chosen === 'call') return 'call_should_fold';
    if (best === 'fold' && chosen === '4bet') return '4bet_should_fold';
    if (best !== 'fold' && chosen === 'fold') return 'fold_should_continue';
    if (best === '4bet' && chosen === 'call') return 'call_should_4bet';
    return null;
  }
  if (actions.includes('3bet')) {
    if (best === 'fold') return 'should_fold_but_continued';
    if (best === 'call' && chosen === 'fold') return 'should_call_but_folded';
    if (best === 'call' && chosen === '3bet') return '3bet_instead_of_call';
    if (best === '3bet' && chosen === 'call') return 'should_3bet_but_called';
    if (best === '3bet' && chosen === 'fold') return 'should_3bet_but_folded';
    return null;
  }
  return null;
}

/**
 * Полная оценка ответа.
 * @returns {{verdict, freq, best:string[], cost:number|null, costKey:string|null}}
 */
export function evaluateAnswer(spot, rulesSpot, thresholds, hand, action) {
  const entry = spot.chart[hand];
  const verdict = verdictFor(entry, action, thresholds);
  const freq = actionFreq(entry, action);
  const best = bestActions(entry);
  let cost = 0;
  let costKey = null;
  if (verdict === VERDICT.ERROR) {
    const weights = (rulesSpot && rulesSpot.error_weights_bb) || {};
    // при равных частотах берём вариант с меньшей ценой — консервативно
    let bestCost = null;
    for (const b of best) {
      const k = errorCostKey(spot.actions, b, action);
      const c = k != null && weights[k] != null ? Number(weights[k]) : null;
      if (c != null && (bestCost == null || c < bestCost)) {
        bestCost = c;
        costKey = k;
      }
    }
    cost = bestCost; // null — цена не задана в rules.json
  }
  return { verdict, freq, best, cost, costKey };
}

// ---------- размеры ставок ----------
export function parseNum(s) {
  return Number(String(s).replace(',', '.'));
}

/** Разбор строки из size_rules: «4–4,5x к опену», «~2,5x к 3-бету», «2,5–3bb». */
export function parseSizeRule(text) {
  if (!text) return null;
  const t = String(text);
  const range = t.match(/(\d+(?:[.,]\d+)?)\s*[–-]\s*(\d+(?:[.,]\d+)?)\s*(x|bb)/i);
  if (range) {
    return { lo: parseNum(range[1]), hi: parseNum(range[2]), unit: range[3].toLowerCase(), approx: false, text: t };
  }
  const single = t.match(/(~)?\s*(\d+(?:[.,]\d+)?)\s*(x|bb)/i);
  if (single) {
    const v = parseNum(single[2]);
    const tol = single[1] ? Math.round(v * 0.1 * 100) / 100 : 0;
    return { lo: v - tol, hi: v + tol, unit: single[3].toLowerCase(), approx: !!single[1], center: v, text: t };
  }
  return null;
}

/** Какое правило size_rules применяется к рейзу в споте. */
export function sizeRuleKeyFor(spot, action, effBb) {
  if (action === 'raise') return spot.hero === 'SB' ? 'sb_open' : spot.hero === 'BTN' ? 'btn_open' : null;
  if (action === '3bet') {
    const heroIp = spot.hero === 'BB' && spot.villain === 'SB';
    if (heroIp) return '3bet_ip';
    if (effBb != null && effBb >= 130 && effBb <= 150) return '3bet_oop_130_150bb';
    return '3bet_oop_100bb';
  }
  if (action === '4bet') return spot.hero === 'BTN' ? '4bet_ip' : '4bet_oop';
  return null;
}

/** 3 кнопки размера: маловато / норма / великовато. */
export function sizeButtons(rule) {
  if (!rule) return [];
  const { lo, hi, unit } = rule;
  const fine = unit === 'x' && hi < 3; // 4-беты: шаг 0,1
  const r = (v) => (fine ? Math.round(v * 10) / 10 : Math.round(v * 2) / 2);
  const mid = rule.center != null ? rule.center : r((lo + hi) / 2);
  const step = fine ? 0.4 : unit === 'bb' ? 0.5 : hi >= 4 ? 1.5 : 1;
  let low = r(lo - step);
  if (unit === 'bb') low = Math.max(2, low);
  const high = r(hi + step);
  const out = [];
  for (const v of [low, mid, high]) if (!out.includes(v)) out.push(v);
  return out;
}

export function sizeVerdict(value, rule) {
  if (!rule || value == null) return null;
  const eps = 1e-9;
  if (value < rule.lo - eps) return 'маловат';
  if (value > rule.hi + eps) return 'великоват';
  return 'норма';
}

export function fmtNum(v, digits = 2) {
  if (v == null || Number.isNaN(v)) return '—';
  const p = Math.pow(10, digits);
  return String(Math.round(v * p) / p).replace('.', ',');
}

export function fmtSizeRule(rule) {
  if (!rule) return '';
  if (rule.approx) return `~${fmtNum(rule.center)}${rule.unit}`;
  return `${fmtNum(rule.lo)}–${fmtNum(rule.hi)}${rule.unit}`;
}

// ---------- статусы ликов ----------
export function errPct(answers) {
  if (!answers.length) return null;
  const e = answers.filter((a) => a.verdict === VERDICT.ERROR).length;
  return (e / answers.length) * 100;
}

/**
 * answers — ответы по одному споту, отсортированы по времени (старые → новые).
 * Текущее окно — последние window_answers ответов, «было» — предыдущее окно,
 * а если его нет — % ошибок в реальной игре (baseline).
 */
export function leakStatus(answers, cfg, baselinePct = null) {
  const w = cfg.window_answers;
  const cur = answers.slice(-w);
  const prev = answers.slice(-2 * w, -w);
  const curPct = errPct(cur);
  const prevPct = prev.length ? errPct(prev) : baselinePct;
  if (curPct == null) return { status: 'none', curPct: null, prevPct, n: 0 };
  let status;
  if (prevPct != null && prevPct < cfg.new_from_below_pct && curPct > cfg.new_to_above_pct) status = 'new';
  else if (curPct <= cfg.gone_max_err_pct) status = 'gone';
  else if (curPct <= cfg.holds_max_err_pct) status = 'holds';
  else status = 'leak';
  return { status, curPct, prevPct, n: cur.length };
}

export const LEAK_LABELS = {
  gone: 'ушёл ✅',
  holds: 'держится ⚠',
  leak: 'лик ❌',
  new: 'новый 🆕',
  none: 'нет ответов',
};

// ---------- выбор спота ----------
/** Вес спота в режиме «все» — count из spots.json (как в реальной игре). */
export function spotWeight(spotId, spotsData) {
  const s = spotsData && spotsData.spots && spotsData.spots[spotId];
  return s && s.count ? s.count : 0;
}

export function pickSpot(spots, spotsData, rng = Math.random, weightFn = null) {
  const fn = weightFn || ((s) => spotWeight(s.id, spotsData));
  const picked = weightedPick(spots, fn, rng);
  // если ни у одного спота нет count — равномерно
  return picked || spots[Math.floor(rng() * spots.length)];
}

/** Веса «работы над ошибками»: % ошибок в тренажёре (если ответов ≥ 10), иначе в реальной игре. */
export function errorModeSpotWeight(spotId, history, rulesData) {
  const own = history.filter((a) => a.spotId === spotId);
  const p = own.length >= 10 ? errPct(own.slice(-300)) : null;
  const base = rulesData.spots[spotId] && rulesData.spots[spotId].real_game_baseline_err_pct;
  const v = p != null ? p : base != null ? base : 5;
  return v + 1;
}

/** Пул «рук-ошибок» спота: свои ошибки в тренажёре + top_errors реальной игры. */
export function errorHandPool(spotId, history, spotsData) {
  const pool = {};
  for (const a of history) if (a.spotId === spotId && a.verdict === VERDICT.ERROR) pool[a.hand] = (pool[a.hand] || 0) + 2;
  const s = spotsData.spots[spotId];
  if (s && s.top_errors) for (const t of s.top_errors) pool[t.hand] = (pool[t.hand] || 0) + t.n;
  return pool;
}

// ---------- статистика ----------
export function sessionSummary(answers) {
  const n = answers.length;
  const err = answers.filter((a) => a.verdict === VERDICT.ERROR);
  const ok = answers.filter((a) => a.verdict === VERDICT.OK);
  const lost = err.reduce((s, a) => s + (a.cost || 0), 0);
  const bySpot = {};
  for (const a of answers) {
    const b = (bySpot[a.spotId] = bySpot[a.spotId] || { n: 0, errors: 0, lost: 0, hands: {} });
    b.n++;
    if (a.verdict === VERDICT.ERROR) {
      b.errors++;
      b.lost += a.cost || 0;
      b.hands[a.hand] = (b.hands[a.hand] || 0) + 1;
    }
  }
  for (const b of Object.values(bySpot)) {
    b.topHands = Object.entries(b.hands).sort((x, y) => y[1] - x[1]).slice(0, 5);
  }
  return {
    n,
    errors: err.length,
    errPct: n ? (err.length / n) * 100 : 0,
    okPct: n ? (ok.length / n) * 100 : 0,
    lostBb: lost,
    lostPer100: n ? (lost / n) * 100 : 0,
    bySpot,
  };
}

export function dayKey(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Понедельник недели (локальное время) в формате ГГГГ-ММ-ДД. */
export function weekKey(ts) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  const dow = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - dow);
  return dayKey(d.getTime());
}

export function groupErrPct(answers, period) {
  const kf = period === 'week' ? weekKey : dayKey;
  const g = {};
  for (const a of answers) {
    const k = kf(a.ts);
    const x = (g[k] = g[k] || { n: 0, e: 0 });
    x.n++;
    if (a.verdict === VERDICT.ERROR) x.e++;
  }
  return Object.keys(g)
    .sort()
    .map((k) => ({ key: k, n: g[k].n, errPct: (g[k].e / g[k].n) * 100 }));
}

export function weekCompare(answers, now = Date.now()) {
  const thisW = weekKey(now);
  const lastW = weekKey(new Date(thisW + 'T12:00:00').getTime() - 7 * 864e5);
  const cur = answers.filter((a) => weekKey(a.ts) === thisW);
  const prev = answers.filter((a) => weekKey(a.ts) === lastW);
  const c = errPct(cur), p = errPct(prev);
  let arrow = '';
  if (c != null && p != null) arrow = c > p + 0.05 ? '↑' : c < p - 0.05 ? '↓' : '→';
  return { prev: p, prevN: prev.length, cur: c, curN: cur.length, arrow };
}

export function weightedBaseline(rulesData, spotIds) {
  let s = 0, n = 0;
  for (const id of spotIds) {
    const r = rulesData.spots[id];
    if (r && r.real_game_baseline_err_pct != null && r.real_game_n) {
      s += r.real_game_baseline_err_pct * r.real_game_n;
      n += r.real_game_n;
    }
  }
  return n ? s / n : null;
}

// ---------- история: экспорт / импорт ----------
export const HISTORY_FORMAT = 'poker-trener-history';

export function exportHistory(answers, now = new Date()) {
  return JSON.stringify(
    { format: HISTORY_FORMAT, version: 1, exported_at: now.toISOString(), count: answers.length, answers },
    null,
    1,
  );
}

const REQUIRED_ANSWER_FIELDS = ['id', 'ts', 'spotId', 'hand', 'action', 'verdict'];

export function parseHistory(text) {
  let obj;
  try {
    obj = JSON.parse(text);
  } catch (e) {
    throw new Error('Файл не является JSON');
  }
  const list = Array.isArray(obj) ? obj : obj && obj.answers;
  if (!Array.isArray(list)) throw new Error('В файле нет списка ответов');
  if (!Array.isArray(obj) && obj.format && obj.format !== HISTORY_FORMAT) throw new Error('Неизвестный формат файла');
  const valid = [];
  let skipped = 0;
  for (const a of list) {
    if (a && REQUIRED_ANSWER_FIELDS.every((f) => a[f] != null) && Object.values(VERDICT).includes(a.verdict)) valid.push(a);
    else skipped++;
  }
  return { answers: valid, skipped };
}

/** Слияние: уже существующие id не дублируются. */
export function mergeHistory(existing, incoming) {
  const ids = new Set(existing.map((a) => a.id));
  const added = incoming.filter((a) => !ids.has(a.id));
  return { merged: existing.concat(added).sort((a, b) => a.ts - b.ts), added: added.length };
}

// ---------- проверка формата данных ----------
export function validateRanges(r) {
  const errs = [];
  if (!r || typeof r !== 'object') return ['ranges.json: не объект'];
  if (!Array.isArray(r.hand_order) || r.hand_order.length !== 169) errs.push('ranges.json: hand_order должен содержать 169 рук');
  if (!r.combos || typeof r.combos !== 'object') errs.push('ranges.json: нет combos');
  if (!Array.isArray(r.spots) || !r.spots.length) errs.push('ranges.json: нет spots');
  for (const s of r.spots || []) {
    for (const f of ['id', 'title', 'hero', 'villain', 'actions', 'chart']) if (s[f] == null) errs.push(`ranges.json: спот ${s.id || '?'} без поля ${f}`);
    if (!s.chart) continue;
    for (const h of r.hand_order || []) {
      const e = s.chart[h];
      if (!e) {
        errs.push(`ranges.json: ${s.id} — нет руки ${h}`);
        continue;
      }
      const sum = Object.values(e).reduce((x, y) => x + y, 0);
      if (Math.abs(sum - 1) > 0.02) errs.push(`ranges.json: ${s.id} ${h} — сумма частот ${sum}`);
      for (const a of Object.keys(e)) if (!s.actions.includes(a)) errs.push(`ranges.json: ${s.id} ${h} — действие ${a} не в actions`);
    }
    if (s.hand_pool) for (const h of s.hand_pool) if (!s.chart[h]) errs.push(`ranges.json: ${s.id} hand_pool — неизвестная рука ${h}`);
  }
  return errs;
}

export function validateRules(r) {
  const errs = [];
  if (!r || typeof r !== 'object') return ['rules.json: не объект'];
  const t = r.verdict_thresholds;
  if (!t || typeof t.correct_min_freq !== 'number' || typeof t.acceptable_min_freq !== 'number') errs.push('rules.json: нет verdict_thresholds');
  const l = r.leak_status;
  for (const k of ['window_answers', 'gone_max_err_pct', 'holds_max_err_pct', 'new_from_below_pct', 'new_to_above_pct'])
    if (!l || typeof l[k] !== 'number') errs.push(`rules.json: leak_status.${k}`);
  if (!r.size_rules || typeof r.size_rules !== 'object') errs.push('rules.json: нет size_rules');
  if (!r.spots || typeof r.spots !== 'object') errs.push('rules.json: нет spots');
  for (const [id, s] of Object.entries(r.spots || {})) {
    if (!s.title || !s.rule) errs.push(`rules.json: ${id} без title/rule`);
    if (!s.error_weights_bb || typeof s.error_weights_bb !== 'object') errs.push(`rules.json: ${id} без error_weights_bb`);
    if (!Array.isArray(s.recommendations)) errs.push(`rules.json: ${id} без recommendations`);
  }
  return errs;
}

export function validateSpots(d) {
  const errs = [];
  if (!d || typeof d !== 'object' || !d.spots) return ['spots.json: нет spots'];
  for (const [id, s] of Object.entries(d.spots)) {
    if (typeof s.count !== 'number') errs.push(`spots.json: ${id} без count`);
    if (!Array.isArray(s.examples)) errs.push(`spots.json: ${id} без examples`);
    for (const e of s.examples || []) {
      if (!e.hand || !Array.isArray(e.hole) || e.hole.length !== 2) {
        errs.push(`spots.json: ${id} — пример без карт`);
        break;
      }
      if (handFromHole(e.hole) !== e.hand) {
        errs.push(`spots.json: ${id} — карты ${e.hole.join('')} не совпадают с ${e.hand}`);
        break;
      }
    }
  }
  return errs;
}

// ---------- разбор строк размеров из spots.json ----------
/** {'open 2.5bb': 2536, '3bet 9.0bb': 164} → {open:[{v,n}], '3bet':[...]} */
export function parseSizes(sizes) {
  const out = {};
  for (const [k, n] of Object.entries(sizes || {})) {
    const m = k.match(/^(\w+)\s+([\d.]+)bb$/);
    if (!m) continue;
    (out[m[1]] = out[m[1]] || []).push({ v: Number(m[2]), n });
  }
  return out;
}
