import {
  ACTION_LABELS, ACTION_COLORS, VERDICT, LEAK_LABELS, RANKS,
  weightedPick, randomHand, randomHole, handFromHole, gridPos,
  evaluateAnswer, parseSizeRule, sizeRuleKeyFor, sizeButtons, sizeVerdict, fmtNum, fmtSizeRule,
  leakStatus, pickSpot, errorModeSpotWeight, errorHandPool, sessionSummary,
  groupErrPct, weekCompare, weightedBaseline, exportHistory, parseHistory, mergeHistory,
  validateRanges, validateRules, validateSpots, parseSizes, errPct,
} from './core.js';
import * as store from './storage.js';

// ================= состояние =================
const POSITIONS = ['UTG', 'MP', 'CO', 'BTN', 'SB', 'BB'];
const HERO_POSITIONS = ['SB', 'BB', 'BTN'];
const DEFAULT_SETTINGS = {
  position: 'all',
  spotId: 'all',
  source: 'random',
  length: 100,
  feedback: 'immediate',
  errorMode: false,
};

// Этап 2: постфлоп-споты. Содержимое (правила и ситуации) приходит из данных,
// здесь только список, чтобы показать «нет данных».
const POSTFLOP_PLANNED = [
  { id: 'pf_bb_vs_cbet', title: 'BB-коллер против c-bet', hero: 'BB', actions: ['fold', 'call', 'checkraise'] },
  { id: 'pf_sb_vs_bb_stab', title: 'SB против стаба BB', hero: 'SB', actions: ['fold', 'call', 'checkraise'] },
  { id: 'pf_btn_cbet', title: 'BTN c-bet', hero: 'BTN', actions: ['check', 'bet'] },
  { id: 'pf_btn_turn_barrel', title: 'BTN: баррель на тёрне', hero: 'BTN', actions: ['check', 'bet'] },
  { id: 'pf_river_one_pair', title: 'Ривер одной парой против второй крупной ставки и овербета', hero: 'все', actions: ['fold', 'call'] },
];

const S = {
  ranges: null, rules: null, spotsData: null, postflop: null,
  dataErrors: [],
  spots: [], // префлоп + постфлоп с данными
  spotById: {},
  settings: store.loadSettings(DEFAULT_SETTINGS),
  history: [],
  session: null,
  tab: 'home',
  progress: { spot: 'all', period: 'day' },
};

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pct = (v, d = 1) => (v == null ? '—' : fmtNum(v, d) + '%');
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

// ================= загрузка данных =================
async function fetchJson(path, optional = false) {
  try {
    const r = await fetch(path, { cache: 'no-cache' });
    if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
    return await r.json();
  } catch (e) {
    if (optional) return null;
    throw e;
  }
}

async function loadData() {
  const [ranges, rules, spotsData, postflop] = await Promise.all([
    fetchJson('data/ranges.json'),
    fetchJson('data/rules.json'),
    fetchJson('data/spots.json'),
    fetchJson('data/postflop.json', true),
  ]);
  S.ranges = ranges;
  S.rules = rules;
  S.spotsData = spotsData;
  S.postflop = postflop;
  S.dataErrors = [...validateRanges(ranges), ...validateRules(rules), ...validateSpots(spotsData)];
  S.spots = ranges.spots.map((s) => Object.assign({ street: 'preflop' }, s));
  for (const pf of postflopSpots()) S.spots.push(pf);
  S.spotById = Object.fromEntries(S.spots.map((s) => [s.id, s]));
}

/** Постфлоп-споты с данными: из data/postflop.json или rules.json → postflop_spots. */
function postflopSpots() {
  const src = Object.assign({}, (S.rules && S.rules.postflop_spots) || {}, (S.postflop && S.postflop.spots) || {});
  const out = [];
  for (const [id, p] of Object.entries(src)) {
    if (!p || !Array.isArray(p.situations) || !p.situations.length || !Array.isArray(p.actions)) continue;
    const chart = {};
    p.situations.forEach((sit, i) => (chart['sit' + i] = sit.correct || {}));
    out.push({
      id, street: p.street || 'flop', title: p.title || id, hero: p.hero || '', villain: p.villain || '',
      context: p.context || '', actions: p.actions, chart, situations: p.situations, note: p.rule || '',
    });
  }
  return out;
}

function rulesFor(spotId) {
  return (S.rules.spots && S.rules.spots[spotId]) ||
    (S.rules.postflop_spots && S.rules.postflop_spots[spotId]) ||
    (S.postflop && S.postflop.spots && S.postflop.spots[spotId]) || null;
}
function realFor(spotId) {
  return (S.spotsData.spots && S.spotsData.spots[spotId]) || null;
}

// ================= выбор спотов =================
function spotsForPosition(pos) {
  return S.spots.filter((s) => s.street === 'preflop' && (pos === 'all' || s.hero === pos));
}

function sessionSpots(settings) {
  if (settings.spotId !== 'all') {
    const s = S.spotById[settings.spotId];
    return s ? [s] : [];
  }
  return spotsForPosition(settings.position);
}

// ================= раздача =================
function pickSize(list, rng = Math.random, filter = null) {
  const l = (list || []).filter((x) => !filter || filter(x.v));
  const p = weightedPick(l, (x) => x.n, rng);
  return p ? p.v : null;
}

function scenarioType(spot) {
  if (spot.street !== 'preflop') return 'postflop';
  if (spot.actions.includes('push')) return 'vs_4bet';
  if (spot.actions.includes('4bet')) return 'vs_3bet';
  if (spot.actions.includes('3bet')) return 'vs_open';
  if (spot.actions.includes('raise')) return 'rfi';
  return 'other';
}

function pickVillainSeat(spot) {
  if (!spot.villain || spot.villain === '—') return null;
  const parts = spot.villain.split('/').map((x) => x.trim()).filter((x) => POSITIONS.includes(x));
  return parts.length ? parts[Math.floor(Math.random() * parts.length)] : null;
}

function makeDeal(spot, settings, history) {
  const type = scenarioType(spot);
  const real = realFor(spot.id);
  const deal = { spotId: spot.id, type, source: settings.source, villainSeat: pickVillainSeat(spot) };

  if (type === 'postflop') {
    const i = Math.floor(Math.random() * spot.situations.length);
    const sit = spot.situations[i];
    deal.hand = 'sit' + i;
    deal.situation = sit;
    deal.hole = sit.hero_hand || null;
    deal.handLabel = sit.hero_hand ? handFromHole(sit.hero_hand) : '';
    deal.eff = sit.eff_bb || 100;
    deal.source = 'random';
    return deal;
  }

  if (settings.source === 'real') {
    const ex = real && real.examples ? real.examples : [];
    if (!ex.length) return null; // нет данных
    let pick = null;
    if (settings.errorMode && Math.random() < 0.6) {
      const pool = errorHandPool(spot.id, history, S.spotsData);
      const cand = ex.filter((e) => e.verdict === VERDICT.ERROR || pool[e.hand]);
      if (cand.length) pick = cand[Math.floor(Math.random() * cand.length)];
    }
    if (!pick) pick = ex[Math.floor(Math.random() * ex.length)];
    deal.example = pick;
    deal.exampleIdx = ex.indexOf(pick);
    deal.hand = pick.hand;
    deal.hole = pick.hole;
    deal.villainType = pick.villain_type;
    deal.villainStats = pick.villain_stats;
    deal.limit = pick.limit;
    deal.eff = pick.eff_bb;
    deal.ctx = Object.assign({}, pick.ctx);
  } else {
    const allowed = spot.hand_pool && spot.hand_pool.length ? spot.hand_pool : S.ranges.hand_order;
    let hand = null;
    if (settings.errorMode && Math.random() < 0.6) {
      const pool = errorHandPool(spot.id, history, S.spotsData);
      const keys = Object.keys(pool).filter((h) => allowed.includes(h));
      hand = weightedPick(keys, (h) => pool[h]);
    }
    deal.hand = hand || randomHand(allowed, S.ranges.combos);
    deal.hole = randomHole(deal.hand);
    const vt = real && real.villain_types ? Object.entries(real.villain_types).filter(([k]) => k !== '—') : [];
    const p = weightedPick(vt, (x) => x[1]);
    deal.villainType = p ? p[0] : null;
    deal.villainStats = null;
    deal.eff = 100;
    deal.ctx = randomCtx(spot, type, real);
  }
  return deal;
}

/** Размеры для случайной раздачи — из распределения sizes в spots.json, иначе из context спота. */
function randomCtx(spot, type, real) {
  const sizes = parseSizes(real && real.sizes);
  const ctx = {};
  const defaultOpen = spot.villain === 'SB' || (type === 'vs_3bet' && spot.hero === 'SB') ? 3 : 2.5;
  if (type === 'vs_open') ctx.open = pickSize(sizes.open) || defaultOpen;
  if (type === 'vs_3bet') {
    ctx.open = pickSize(sizes.open) || (spot.hero === 'SB' ? 3 : 2);
    let filter = (v) => v >= ctx.open * 2;
    if (spot.id === 'btn_vs_3bet_std') filter = (v) => v >= ctx.open * 2 && v / ctx.open <= 4.5;
    if (spot.id === 'btn_vs_3bet_big') filter = (v) => v / ctx.open >= 5;
    ctx['3bet'] = pickSize(sizes['3bet'], Math.random, filter);
    if (ctx['3bet'] == null) {
      const m = (spot.context || '').match(/3-бет[^\d]*(\d+(?:,\d+)?)/);
      ctx['3bet'] = m ? Number(m[1].replace(',', '.')) * ctx.open : ctx.open * 4;
    }
    ctx.x = Math.round((ctx['3bet'] / ctx.open) * 100) / 100;
  }
  if (type === 'vs_4bet') {
    ctx['3bet'] = pickSize(sizes['3bet']) || 7.5;
    ctx['4bet'] = pickSize(sizes['4bet'], Math.random, (v) => v >= ctx['3bet'] * 2) || ctx['3bet'] * 2.5;
    ctx.fb_range = null;
  }
  return ctx;
}

/** Действия за столом до героя: {pos: {text, put}} и банк. */
function tableState(spot, deal) {
  const seats = {};
  const heroIdx = POSITIONS.indexOf(spot.hero);
  const vill = deal.villainSeat;
  const ctx = deal.ctx || {};
  const blind = (p) => (p === 'SB' ? 0.5 : p === 'BB' ? 1 : 0);
  for (const p of POSITIONS) seats[p] = { put: blind(p), text: blind(p) ? fmtNum(blind(p)) + 'bb' : '', folded: false };
  const fold = (p) => { seats[p].folded = true; seats[p].text = 'Фолд'; };
  const type = deal.type;
  if (type === 'rfi') {
    POSITIONS.forEach((p, i) => { if (i < heroIdx) fold(p); });
  } else if (type === 'vs_open') {
    POSITIONS.forEach((p, i) => { if (i < heroIdx && p !== vill) fold(p); });
    if (vill && ctx.open) { seats[vill].put = ctx.open; seats[vill].text = 'Опен ' + fmtNum(ctx.open) + 'bb'; }
    else if (vill) seats[vill].text = 'Опен';
  } else if (type === 'vs_3bet') {
    POSITIONS.forEach((p) => { if (p !== spot.hero && p !== vill) fold(p); });
    seats[spot.hero].put = ctx.open || 0;
    seats[spot.hero].text = 'Опен ' + fmtNum(ctx.open) + 'bb';
    if (vill) { seats[vill].put = ctx['3bet']; seats[vill].text = '3-бет ' + fmtNum(ctx['3bet']) + 'bb'; }
  } else if (type === 'vs_4bet') {
    POSITIONS.forEach((p) => { if (p !== spot.hero && p !== vill) fold(p); });
    seats[spot.hero].put = ctx['3bet'] || 0;
    seats[spot.hero].text = '3-бет ' + fmtNum(ctx['3bet']) + 'bb';
    if (vill) { seats[vill].put = ctx['4bet']; seats[vill].text = '4-бет ' + fmtNum(ctx['4bet']) + 'bb'; }
  }
  const pot = POSITIONS.reduce((s, p) => s + (seats[p].put || 0), 0);
  return { seats, pot };
}

function situationText(spot, deal) {
  const c = deal.ctx || {};
  const v = deal.villainSeat || spot.villain;
  switch (deal.type) {
    case 'rfi': return 'До тебя все сфолдили. Открываешься?';
    case 'vs_open': return `${esc(v)} открыл ${fmtNum(c.open)}bb. Твоё решение?`;
    case 'vs_3bet': {
      const x = c.x || (c['3bet'] && c.open ? c['3bet'] / c.open : null);
      return `Ты открыл ${fmtNum(c.open)}bb, ${esc(v)} 3-бет ${fmtNum(c['3bet'])}bb (${fmtNum(x, 1)}x к опену).`;
    }
    case 'vs_4bet': {
      const x = c['4bet'] && c['3bet'] ? c['4bet'] / c['3bet'] : null;
      return `Ты 3-бетнул ${fmtNum(c['3bet'])}bb, ${esc(v)} 4-бет ${fmtNum(c['4bet'])}bb (${fmtNum(x, 1)}x к 3-бету).`;
    }
    case 'postflop': return esc(deal.situation.description || '');
    default: return '';
  }
}

// ================= сессия =================
function startSession() {
  const settings = Object.assign({}, S.settings);
  const spots = sessionSpots(settings);
  S.session = { id: uid(), settings, spots, answers: [], deal: null, answered: null, startedAt: Date.now(), noData: false };
  store.requestPersist();
  nextDeal();
}

function chooseSpot(sess) {
  const { spots, settings } = sess;
  let candidates = spots;
  if (settings.source === 'real') candidates = spots.filter((s) => realFor(s.id) && realFor(s.id).examples && realFor(s.id).examples.length);
  if (!candidates.length) return null;
  if (candidates.length === 1) return candidates[0];
  if (settings.errorMode) return pickSpot(candidates, S.spotsData, Math.random, (s) => errorModeSpotWeight(s.id, S.history, S.rules));
  return pickSpot(candidates, S.spotsData);
}

function nextDeal() {
  const sess = S.session;
  const len = sess.settings.length;
  if (len && sess.answers.length >= len) return finishSession();
  const spot = chooseSpot(sess);
  const deal = spot ? makeDeal(spot, sess.settings, S.history) : null;
  if (!deal) {
    sess.noData = true;
    sess.deal = null;
  } else {
    sess.deal = deal;
  }
  sess.answered = null;
  render();
}

async function answer(action, size) {
  const sess = S.session;
  if (!sess || !sess.deal || sess.answered) return;
  const deal = sess.deal;
  const spot = S.spotById[deal.spotId];
  const r = rulesFor(spot.id);
  const ev = evaluateAnswer(spot, r, S.rules.verdict_thresholds, deal.hand, action);
  let sizeInfo = null;
  if (size) {
    sizeInfo = { value: size.value, unit: size.unit, ruleKey: size.ruleKey, verdict: sizeVerdict(size.value, size.rule), norm: fmtSizeRule(size.rule) };
  }
  const rec = {
    id: uid(),
    ts: Date.now(),
    sessionId: sess.id,
    spotId: spot.id,
    street: spot.street,
    hand: deal.type === 'postflop' ? deal.handLabel || deal.hand : deal.hand,
    sitKey: deal.type === 'postflop' ? deal.hand : undefined,
    hole: deal.hole,
    source: deal.source,
    exampleIdx: deal.exampleIdx,
    action,
    size: sizeInfo,
    verdict: ev.verdict,
    freq: ev.freq,
    best: ev.best,
    cost: ev.cost,
    errorMode: !!sess.settings.errorMode,
  };
  sess.answers.push(rec);
  S.history.push(rec);
  try { await store.addAnswer(rec); } catch (e) { console.warn('IndexedDB', e); }
  sess.answered = { rec, ev, deal };
  if (sess.settings.feedback === 'deferred') {
    nextDeal();
  } else {
    render();
  }
}

function finishSession() {
  const sess = S.session;
  sess.finished = true;
  S.tab = 'summary';
  render();
}

// ================= отрисовка =================
function render() {
  const screen = $('#screen');
  const tabs = $('#tabs');
  const inPlay = S.tab === 'play';
  tabs.hidden = inPlay || S.tab === 'summary';
  document.body.classList.toggle('playing', inPlay);
  for (const b of tabs.querySelectorAll('.tab')) b.classList.toggle('active', b.dataset.tab === S.tab);
  const fn = { home: renderHome, play: renderPlay, summary: renderSummary, progress: renderProgress, leaks: renderLeaks, data: renderData }[S.tab];
  screen.innerHTML = fn ? fn() : '';
  window.scrollTo(0, 0);
  if (S.tab === 'progress') bindChartHover();
}

function cardHtml(c, big = true) {
  if (!c) return '';
  const suit = { s: '♠', h: '♥', d: '♦', c: '♣' }[c[1]] || '';
  const rank = c[0] === 'T' ? '10' : c[0];
  return `<span class="card ${big ? 'big' : ''} suit-${c[1]}"><span class="r">${rank}</span><span class="s">${suit}</span></span>`;
}

function sortHole(hole) {
  return (hole || []).slice().sort((a, b) => RANKS.indexOf(a[0]) - RANKS.indexOf(b[0]));
}

function actionLabel(a, spot) {
  if (a === 'raise' && spot && spot.hero === 'SB') return 'Рейз';
  return ACTION_LABELS[a] || a;
}

function freqText(entry, spot) {
  if (!entry) return 'нет данных';
  return Object.entries(entry)
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([a, v]) => `${actionLabel(a, spot)} ${Math.round(v * 100)}%`)
    .join(' · ');
}

function segBtn(name, value, cur, label) {
  return `<button class="seg ${String(cur) === String(value) ? 'on' : ''}" data-set="${name}" data-val="${esc(value)}">${label}</button>`;
}

// ---------- Тренировка: настройки ----------
function renderHome() {
  const st = S.settings;
  const list = spotsForPosition(st.position);
  if (st.spotId !== 'all' && !list.find((s) => s.id === st.spotId)) st.spotId = 'all';
  const spotOptions = [`<option value="all">Все споты ${st.position === 'all' ? '(вперемешку)' : 'позиции ' + st.position}</option>`]
    .concat(list.map((s) => {
      const real = realFor(s.id);
      const n = real ? ` · ${real.count} в базе` : ' · нет реальных раздач';
      return `<option value="${s.id}" ${st.spotId === s.id ? 'selected' : ''}>${esc(s.title)}${n}</option>`;
    })).join('');
  const sel = st.spotId !== 'all' ? S.spotById[st.spotId] : null;
  const realMissing = st.source === 'real' && sel && !(realFor(sel.id) && realFor(sel.id).examples && realFor(sel.id).examples.length);
  const sess = S.session && !S.session.finished ? S.session : null;
  return `
  <header class="top"><h1>Тренажёр префлопа</h1><div class="sub">NL25/NL50 Zoom 6-max · 100bb</div></header>
  ${S.dataErrors.length ? `<div class="warn">Проблемы в данных (${S.dataErrors.length}): ${esc(S.dataErrors.slice(0, 3).join('; '))}</div>` : ''}
  ${sess ? `<div class="card-box resume"><div>Есть незавершённая сессия: ${sess.answers.length} рук</div><div class="row"><button class="btn" data-act="resume">Продолжить</button><button class="btn ghost" data-act="finish">Итоги</button></div></div>` : ''}
  <section class="card-box">
    <label class="lbl">Моя позиция</label>
    <div class="segs">${segBtn('position', 'all', st.position, 'Все')}${HERO_POSITIONS.map((p) => segBtn('position', p, st.position, p)).join('')}</div>
    <label class="lbl" for="spotSel">Спот</label>
    <select id="spotSel" class="select">${spotOptions}</select>
    ${sel ? `<div class="hint">${esc(sel.note || '')}</div>` : ''}
    <label class="lbl">Источник раздач</label>
    <div class="segs">${segBtn('source', 'random', st.source, 'Случайные')}${segBtn('source', 'real', st.source, 'Мои реальные')}</div>
    ${realMissing ? '<div class="warn">Для этого спота нет данных реальных раздач — нет данных.</div>' : ''}
    <label class="lbl">Длина сессии</label>
    <div class="segs">${[50, 100, 300].map((n) => segBtn('length', n, st.length, n)).join('')}${segBtn('length', 0, st.length, '∞')}</div>
    <label class="lbl">Обратная связь</label>
    <div class="segs">${segBtn('feedback', 'immediate', st.feedback, 'Сразу')}${segBtn('feedback', 'deferred', st.feedback, 'В конце сессии')}</div>
    <label class="switch"><input type="checkbox" id="errMode" ${st.errorMode ? 'checked' : ''}><span>Работа над ошибками</span></label>
    <div class="hint">Чаще раздаются споты и руки с наибольшим % ошибок — в тренажёре и в реальной игре.</div>
  </section>
  <button class="btn primary big" data-act="start" ${realMissing ? 'disabled' : ''}>Начать</button>
  ${renderPostflopInfo()}
  <div class="foot">Данные: чарты ${esc(S.ranges.version)}, правила ${esc(S.rules.version)}, база ${esc(S.spotsData.version)}</div>`;
}

function renderPostflopInfo() {
  const ready = S.spots.filter((s) => s.street !== 'preflop');
  const rows = POSTFLOP_PLANNED.map((p) => {
    const has = ready.find((r) => r.id === p.id);
    return `<li><span>${esc(p.title)}</span><span class="${has ? 'ok' : 'muted'}">${has ? `${has.situations.length} ситуаций` : 'нет данных'}</span>${has ? `<button class="btn small" data-act="start-pf" data-id="${p.id}">Играть</button>` : ''}</li>`;
  });
  for (const r of ready) if (!POSTFLOP_PLANNED.find((p) => p.id === r.id))
    rows.push(`<li><span>${esc(r.title)}</span><span class="ok">${r.situations.length} ситуаций</span><button class="btn small" data-act="start-pf" data-id="${r.id}">Играть</button></li>`);
  return `<section class="card-box"><h2>Этап 2 — постфлоп</h2><ul class="pf">${rows.join('')}</ul>
  <div class="hint">Правила постфлопа будут добавлены отдельным файлом данных (см. README). Пока их нет, споты не раздаются.</div></section>`;
}

// ---------- Раздача ----------
function renderPlay() {
  const sess = S.session;
  const st = sess.settings;
  const count = `${sess.answers.length}${st.length ? '/' + st.length : ''}`;
  const head = `<header class="playbar">
    <button class="icon-btn" data-act="finish" aria-label="Завершить сессию">✕</button>
    <div class="pb-mid"><div class="pb-count">${count}</div><div class="pb-src">${st.source === 'real' ? 'реальные' : 'случайные'}${st.errorMode ? ' · ошибки' : ''}</div></div>
    <button class="chip" data-act="toggle-fb">${st.feedback === 'immediate' ? 'Ответ: сразу' : 'Ответ: в конце'}</button>
  </header>`;
  if (!sess.deal) {
    return head + `<div class="card-box nodata"><h2>Нет данных</h2><p>Для выбранных спотов нет ${st.source === 'real' ? 'реальных раздач' : 'данных'}.</p><button class="btn" data-act="finish">Назад</button></div>`;
  }
  const deal = sess.deal;
  const spot = S.spotById[deal.spotId];
  const ts = deal.type === 'postflop' ? { seats: {}, pot: deal.situation.pot_bb } : tableState(spot, deal);
  const answered = sess.answered;

  const seatsHtml = POSITIONS.map((p) => {
    const heroIdx = POSITIONS.indexOf(spot.hero);
    const slot = heroIdx >= 0 ? (POSITIONS.indexOf(p) - heroIdx + 6) % 6 : POSITIONS.indexOf(p);
    const s = ts.seats[p] || {};
    const isHero = p === spot.hero;
    const isVill = p === deal.villainSeat;
    const stack = isHero || isVill ? (deal.eff != null ? deal.eff : 100) : 100;
    return `<div class="seat slot${slot} ${s.folded ? 'folded' : ''} ${isHero ? 'hero' : ''} ${isVill ? 'vill' : ''}">
      <div class="pos">${p}${p === 'BTN' ? ' <span class="dealer">D</span>' : ''}</div>
      <div class="stk">${fmtNum(Math.max(0, stack - (s.put || 0)), 1)}bb</div>
      ${s.text ? `<div class="act">${esc(s.text)}</div>` : ''}
    </div>`;
  }).join('');

  const board = deal.type === 'postflop' && deal.situation.board ? `<div class="board">${deal.situation.board.map((c) => cardHtml(c, false)).join('')}</div>` : '';

  const vs = deal.villainStats;
  const hud = vs ? `<div class="hud">
      <span><b>${fmtNum(vs.vpip, 0)}/${fmtNum(vs.pfr, 0)}</b> VPIP/PFR</span>
      <span><b>${pct(vs.tb3)}</b> 3-бет</span>
      <span><b>${pct(vs.f3, 0)}</b> фолд на 3-бет</span>
      <span><b>${pct(vs.f4, 0)}</b> фолд на 4-бет</span>
      <span><b>${pct(vs.fb_range)}</b> 4-бет-ренж</span>
      <span><b>${vs.hands != null ? vs.hands : '—'}</b> рук</span>
    </div>` : `<div class="hud muted">HUD: ${deal.source === 'real' ? 'нет статистики' : 'в случайном режиме нет статистики'}</div>`;
  const fbRange = deal.ctx && deal.ctx.fb_range != null ? ` · 4-бет-ренж соперника ${pct(deal.ctx.fb_range)}` : '';
  const villInfo = spot.villain && spot.villain !== '—'
    ? `<div class="vinfo"><span class="vt">${esc(deal.villainType || 'тип неизвестен')}</span> <span class="muted">${esc(deal.villainSeat || spot.villain)}${deal.limit ? ' · ' + esc(deal.limit) : ''}${deal.eff != null ? ' · эфф. стек ' + fmtNum(deal.eff, 0) + 'bb' : ''}${fbRange}</span></div>${hud}`
    : `<div class="vinfo muted">${deal.limit ? esc(deal.limit) + ' · ' : ''}эфф. стек ${fmtNum(deal.eff, 0)}bb</div>`;

  const table = `<section class="table-wrap">
    <div class="spot-title">${esc(spot.title)}</div>
    <div class="table">
      <div class="felt"></div>
      ${seatsHtml}
      <div class="pot">${ts.pot ? 'Банк ' + fmtNum(ts.pot, 1) + 'bb' : ''}${board}</div>
    </div>
    <div class="situ">${situationText(spot, deal)}</div>
    ${villInfo}
    <div class="hero-cards">${sortHole(deal.hole).map((c) => cardHtml(c)).join('')}<span class="hand-lbl">${esc(deal.type === 'postflop' ? deal.handLabel : deal.hand)}</span></div>
  </section>`;

  let bottom;
  if (answered) {
    bottom = renderFeedback(answered, spot) + `<div class="actions"><button class="btn ghost" data-act="chart">Показать чарт</button><button class="btn primary" data-act="next">Дальше →</button></div>`;
  } else {
    bottom = `<div class="actions-wrap">${renderActionButtons(spot, deal)}<div class="sub-actions"><button class="link" data-act="chart-pre">Показать чарт</button></div></div>`;
  }
  return head + table + `<div class="bottom">${bottom}</div>`;
}

function sizeOptionsFor(spot, deal, action) {
  const key = sizeRuleKeyFor(spot, action, deal.source === 'real' ? deal.eff : null);
  if (!key) return null;
  const rule = parseSizeRule(S.rules.size_rules && S.rules.size_rules[key]);
  if (!rule) return null;
  const base = action === '3bet' ? deal.ctx && deal.ctx.open : action === '4bet' ? deal.ctx && deal.ctx['3bet'] : null;
  return { key, rule, base, values: sizeButtons(rule) };
}

function renderActionButtons(spot, deal) {
  const simple = [];
  const sized = [];
  for (const a of spot.actions) {
    const opt = deal.type === 'postflop' ? null : sizeOptionsFor(spot, deal, a);
    if (opt && opt.values.length) {
      for (const v of opt.values) {
        const bb = opt.rule.unit === 'x' && opt.base ? `<small>${fmtNum(v * opt.base, 1)}bb</small>` : '';
        sized.push(`<button class="abtn a-${a}" data-answer="${a}" data-size="${v}" data-key="${opt.key}">${actionLabel(a, spot)} ${fmtNum(v)}${opt.rule.unit}${bb}</button>`);
      }
    } else {
      simple.push(`<button class="abtn a-${a}" data-answer="${a}">${actionLabel(a, spot)}</button>`);
    }
  }
  return `${sized.length ? `<div class="abtns sized">${sized.join('')}</div>` : ''}<div class="abtns">${simple.join('')}</div>`;
}

function verdictClass(v) {
  return v === VERDICT.CORRECT ? 'v-ok' : v === VERDICT.OK ? 'v-mid' : 'v-bad';
}

function renderFeedback(answered, spot) {
  const { rec, deal } = answered;
  const entry = spot.chart[deal.hand];
  const r = rulesFor(spot.id);
  const cost = rec.verdict === VERDICT.ERROR ? (rec.cost != null ? ` · −${fmtNum(rec.cost)}bb` : ' · цена: нет данных') : '';
  let sizeLine = '';
  if (rec.size) sizeLine = `<div class="fb-line">Размер ${fmtNum(rec.size.value)}${rec.size.unit}: <b class="${rec.size.verdict === 'норма' ? 'ok' : 'warnc'}">${rec.size.verdict}</b>, норма ${esc(rec.size.norm)}</div>`;
  else {
    const raiseBest = rec.best.find((b) => ['raise', '3bet', '4bet'].includes(b));
    if (raiseBest) {
      const opt = sizeOptionsFor(spot, deal, raiseBest);
      if (opt) sizeLine = `<div class="fb-line">Правильный размер: ${esc(S.rules.size_rules[opt.key])}</div>`;
    }
  }
  const why = (r && r.rule) || spot.note || 'нет данных';
  let realLine = '';
  if (deal.source === 'real' && deal.example) {
    realLine = `<div class="fb-line real">В игре ты сыграл: <b>${actionLabel(deal.example.hero_action, spot)}</b> — <span class="${verdictClass(deal.example.verdict)}">${esc(deal.example.verdict)}</span></div>`;
  }
  return `<div class="feedback ${verdictClass(rec.verdict)}">
    <div class="fb-head"><span class="badge ${verdictClass(rec.verdict)}">${rec.verdict}</span><span class="fb-hand">${sortHole(deal.hole).map((c) => cardHtml(c, false)).join('')}</span><span>Ты: ${actionLabel(rec.action, spot)}${cost}</span></div>
    <div class="fb-line">Чарт: <b>${freqText(entry, spot)}</b></div>
    ${sizeLine}
    <div class="fb-line why">Почему: ${esc(why)}</div>
    ${realLine}
  </div>`;
}

// ---------- Чарт 13×13 ----------
function chartHtml(spot, hand) {
  if (spot.street !== 'preflop') return '<p>Для постфлоп-спотов сетки нет.</p>';
  const cells = [];
  const byPos = {};
  for (const h of S.ranges.hand_order) { const [i, j] = gridPos(h); byPos[i + ',' + j] = h; }
  for (let i = 0; i < 13; i++) for (let j = 0; j < 13; j++) {
    const h = byPos[i + ',' + j];
    const e = spot.chart[h] || {};
    const parts = spot.actions.filter((a) => e[a] > 0).map((a) => [a, e[a]]);
    let bg;
    if (!parts.length) bg = '#222';
    else if (parts.length === 1) bg = ACTION_COLORS[parts[0][0]];
    else {
      let acc = 0;
      const stops = parts.map(([a, f]) => { const s = `${ACTION_COLORS[a]} ${acc * 100}% ${(acc + f) * 100}%`; acc += f; return s; });
      bg = `linear-gradient(135deg, ${stops.join(', ')})`;
    }
    const inPool = !spot.hand_pool || spot.hand_pool.includes(h);
    cells.push(`<div class="cell ${h === hand ? 'cur' : ''} ${inPool ? '' : 'out'}" style="background:${bg}" title="${h}: ${esc(freqText(e, spot))}">${h}</div>`);
  }
  const legend = spot.actions.map((a) => `<span class="lg"><i style="background:${ACTION_COLORS[a]}"></i>${actionLabel(a, spot)} ${spot.freq_pct && spot.freq_pct[a] != null ? fmtNum(spot.freq_pct[a], 1) + '%' : ''}</span>`).join('');
  const e = hand ? spot.chart[hand] : null;
  return `<div class="grid13">${cells.join('')}</div>
    <div class="legend">${legend}<span class="lg"><i class="mix"></i>смешанно</span></div>
    ${hand ? `<div class="cur-hand">${esc(hand)}: <b>${esc(freqText(e, spot))}</b></div>` : ''}
    ${spot.hand_pool ? '<div class="hint">Затемнённые руки не раздаются в этом споте (hand_pool).</div>' : ''}
    <div class="hint">${esc(spot.note || '')}</div>
    <div class="hint">Источник: ${esc(spot.source || '—')} · ${esc(spot.context || '')}</div>`;
}

function showModal(title, html) {
  const m = $('#modal');
  m.innerHTML = `<div class="modal-box" role="dialog" aria-label="${esc(title)}"><div class="modal-head"><h2>${esc(title)}</h2><button class="icon-btn" data-act="close-modal" aria-label="Закрыть">✕</button></div><div class="modal-body">${html}</div></div>`;
  m.hidden = false;
}
function closeModal() { $('#modal').hidden = true; $('#modal').innerHTML = ''; }

// ---------- Итог сессии ----------
function renderSummary() {
  const sess = S.session;
  if (!sess) { S.tab = 'home'; return renderHome(); }
  const sm = sessionSummary(sess.answers);
  const spotRows = Object.entries(sm.bySpot).sort((a, b) => b[1].errors - a[1].errors).map(([id, b]) => {
    const sp = S.spotById[id];
    return `<tr><td>${esc(sp ? sp.title : id)}</td><td>${b.n}</td><td>${pct((b.errors / b.n) * 100)}</td><td>${b.topHands.map(([h, n]) => `${h}${n > 1 ? '×' + n : ''}`).join(', ') || '—'}</td></tr>`;
  }).join('');
  const errs = sess.answers.filter((a) => a.verdict === VERDICT.ERROR || (a.size && a.size.verdict !== 'норма'));
  const errList = errs.map((a) => {
    const sp = S.spotById[a.spotId];
    const r = rulesFor(a.spotId);
    const entry = sp.chart[a.sitKey || a.hand];
    const sizeNote = a.size && a.size.verdict !== 'норма' ? `<div>Размер ${fmtNum(a.size.value)}${a.size.unit}: ${a.size.verdict}, норма ${esc(a.size.norm)}</div>` : '';
    return `<li class="err-item">
      <div class="ei-head">${sortHole(a.hole).map((c) => cardHtml(c, false)).join('')}<b>${esc(a.hand)}</b><span class="badge ${verdictClass(a.verdict)}">${a.verdict}</span></div>
      <div class="muted">${esc(sp.title)}</div>
      <div>Нажал: <b>${actionLabel(a.action, sp)}</b> · правильно: <b>${esc(freqText(entry, sp))}</b>${a.verdict === VERDICT.ERROR ? (a.cost != null ? ` · −${fmtNum(a.cost)}bb` : ' · цена: нет данных') : ''}</div>
      ${sizeNote}
      <div class="why">Почему: ${esc((r && r.rule) || sp.note || 'нет данных')}</div>
    </li>`;
  }).join('');
  return `<header class="top"><h1>Итог сессии</h1></header>
  <section class="stats4">
    <div class="stat"><div class="sv">${sm.n}</div><div class="sl">рук</div></div>
    <div class="stat"><div class="sv bad">${pct(sm.errPct)}</div><div class="sl">ошибок</div></div>
    <div class="stat"><div class="sv mid">${pct(sm.okPct)}</div><div class="sl">допустимо</div></div>
    <div class="stat"><div class="sv">${fmtNum(sm.lostPer100, 1)}</div><div class="sl">bb потеряно на 100 решений</div></div>
  </section>
  ${spotRows ? `<section class="card-box"><h2>Ошибки по спотам</h2><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Спот</th><th>Рук</th><th>Ошибок</th><th>Частые руки</th></tr></thead><tbody>${spotRows}</tbody></table></div></section>` : ''}
  <section class="card-box"><h2>Разбор ошибок (${errs.length})</h2>${errList ? `<ul class="err-list">${errList}</ul>` : '<p>Ошибок нет 👍</p>'}</section>
  <div class="row center"><button class="btn primary" data-act="new-session">Новая сессия</button><button class="btn ghost" data-act="to-home">На главную</button></div>`;
}

// ---------- Прогресс ----------
function lineChartSvg(points, baseline, title) {
  const W = 340, H = 180, L = 34, R = 10, T = 12, B = 28;
  if (!points.length) return '<div class="empty">Пока нет ответов</div>';
  const maxY = Math.min(100, Math.max(10, ...points.map((p) => p.errPct), baseline || 0) * 1.15);
  const x = (i) => L + (points.length === 1 ? (W - L - R) / 2 : (i * (W - L - R)) / (points.length - 1));
  const y = (v) => T + (H - T - B) * (1 - v / maxY);
  const ticks = [0, Math.round(maxY / 2), Math.floor(maxY)];
  const grid = ticks.map((t) => `<line x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}" class="gl"/><text x="${L - 4}" y="${y(t) + 3}" class="ax" text-anchor="end">${t}%</text>`).join('');
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.errPct).toFixed(1)}`).join(' ');
  const dots = points.map((p, i) => `<circle cx="${x(i)}" cy="${y(p.errPct)}" r="4" class="dot"/><rect x="${x(i) - 12}" y="${T}" width="24" height="${H - T - B}" class="hit" data-tip="${esc(fmtKey(p.key))}: ${fmtNum(p.errPct, 1)}% ошибок, ${p.n} отв."/>`).join('');
  const step = Math.max(1, Math.ceil(points.length / 5));
  const labels = points.map((p, i) => (i % step === 0 || i === points.length - 1 ? `<text x="${x(i)}" y="${H - 8}" class="ax" text-anchor="middle">${esc(fmtKey(p.key, true))}</text>` : '')).join('');
  const base = baseline != null ? `<line x1="${L}" x2="${W - R}" y1="${y(baseline)}" y2="${y(baseline)}" class="base"/>` : '';
  return `<div class="chart-box"><svg viewBox="0 0 ${W} ${H}" class="lchart" role="img" aria-label="${esc(title)}">${grid}${base}<path d="${path}" class="ln"/>${dots}${labels}</svg><div class="tip" hidden></div></div>
  <div class="legend"><span class="lg"><i class="sw-line"></i>тренажёр, % ошибок</span>${baseline != null ? `<span class="lg"><i class="sw-dash"></i>в реальной игре ${fmtNum(baseline, 1)}%</span>` : '<span class="lg muted">в реальной игре: нет данных</span>'}</div>`;
}

function fmtKey(k, short = false) {
  const [y, m, d] = k.split('-');
  return short ? `${d}.${m}` : `${d}.${m}.${y}`;
}

function renderProgress() {
  const pr = S.progress;
  const pre = S.spots.filter((s) => s.street === 'preflop' || S.history.some((a) => a.spotId === s.id));
  const opts = `<option value="all">Все споты</option>` + pre.map((s) => `<option value="${s.id}" ${pr.spot === s.id ? 'selected' : ''}>${esc(s.title)}</option>`).join('');
  const ans = pr.spot === 'all' ? S.history : S.history.filter((a) => a.spotId === pr.spot);
  const pts = groupErrPct(ans, pr.period);
  const baseline = pr.spot === 'all' ? weightedBaseline(S.rules, Object.keys(S.rules.spots)) : (rulesFor(pr.spot) || {}).real_game_baseline_err_pct;
  const total = weekCompare(S.history);
  const rows = pre.map((s) => {
    const own = S.history.filter((a) => a.spotId === s.id);
    const w = weekCompare(own);
    if (!w.prevN && !w.curN) return '';
    const cls = w.arrow === '↑' ? 'bad' : w.arrow === '↓' ? 'good' : '';
    return `<tr><td>${esc(s.title)}</td><td>${pct(w.prev)}<small> ${w.prevN}</small></td><td>${pct(w.cur)}<small> ${w.curN}</small></td><td class="${cls}">${w.arrow}</td><td>${pct((rulesFor(s.id) || {}).real_game_baseline_err_pct)}</td></tr>`;
  }).join('');
  const cls = total.arrow === '↑' ? 'bad' : total.arrow === '↓' ? 'good' : '';
  return `<header class="top"><h1>Прогресс</h1><div class="sub">Всего ответов: ${S.history.length}</div></header>
  <section class="card-box">
    <select id="progSpot" class="select">${opts}</select>
    <div class="segs">${segBtn('period', 'day', pr.period, 'По дням')}${segBtn('period', 'week', pr.period, 'По неделям')}</div>
    ${lineChartSvg(pts, baseline, '% ошибок')}
  </section>
  <section class="card-box"><h2>Прошлая неделя / эта неделя</h2>
    <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Спот</th><th>Прошлая</th><th>Эта</th><th></th><th>В игре</th></tr></thead>
    <tbody><tr class="total"><td>Все споты</td><td>${pct(total.prev)}<small> ${total.prevN}</small></td><td>${pct(total.cur)}<small> ${total.curN}</small></td><td class="${cls}">${total.arrow}</td><td>${pct(weightedBaseline(S.rules, Object.keys(S.rules.spots)))}</td></tr>${rows}</tbody></table></div>
    <div class="hint">% ошибок; маленькое число — количество ответов. ↓ — ошибок стало меньше.</div>
  </section>`;
}

function bindChartHover() {
  const box = $('.chart-box');
  if (!box) return;
  const tip = $('.tip', box);
  const show = (t, ev) => {
    if (!t || !t.dataset.tip) { tip.hidden = true; return; }
    tip.textContent = t.dataset.tip;
    tip.hidden = false;
    const r = box.getBoundingClientRect();
    const cx = (ev.touches ? ev.touches[0].clientX : ev.clientX) - r.left;
    tip.style.left = Math.min(Math.max(cx - 80, 0), r.width - 170) + 'px';
  };
  box.addEventListener('pointermove', (ev) => show(ev.target.closest('.hit'), ev));
  box.addEventListener('pointerdown', (ev) => show(ev.target.closest('.hit'), ev));
  box.addEventListener('pointerleave', () => (tip.hidden = true));
}

// ---------- Лики ----------
const STATUS_ORDER = { new: 0, leak: 1, holds: 2, gone: 3, none: 4 };
function renderLeaks() {
  const cfg = S.rules.leak_status;
  const cards = S.spots.filter((s) => s.street === 'preflop' || rulesFor(s.id)).map((s) => {
    const own = S.history.filter((a) => a.spotId === s.id);
    const r = rulesFor(s.id) || {};
    const ls = leakStatus(own, cfg, r.real_game_baseline_err_pct);
    const errHands = {};
    for (const a of own) if (a.verdict === VERDICT.ERROR) errHands[a.hand] = (errHands[a.hand] || 0) + 1;
    const top5 = Object.entries(errHands).sort((a, b) => b[1] - a[1]).slice(0, 5);
    return { s, r, ls, top5 };
  }).sort((a, b) => STATUS_ORDER[a.ls.status] - STATUS_ORDER[b.ls.status]);
  const html = cards.map(({ s, r, ls, top5 }) => `<details class="leak st-${ls.status}">
    <summary><span class="lt">${esc(s.title)}</span><span class="ls">${LEAK_LABELS[ls.status]}</span></summary>
    <div class="leak-body">
      <div>Тренажёр: <b>${pct(ls.curPct)}</b> ошибок за последние ${ls.n} отв. (окно ${cfg.window_answers}) · было: ${pct(ls.prevPct)} · в игре: ${pct(r.real_game_baseline_err_pct)}${r.real_game_n ? ` (${r.real_game_n} рук)` : ''}</div>
      <div class="lh">Рекомендации</div>
      ${r.recommendations && r.recommendations.length ? `<ul>${r.recommendations.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="muted">нет данных</p>'}
      <div class="lh">Твои топ-5 рук-ошибок в тренажёре</div>
      ${top5.length ? `<div class="hands">${top5.map(([h, n]) => `<span class="hchip">${h} ×${n}</span>`).join('')}</div>` : '<p class="muted">ошибок нет</p>'}
      <button class="btn small" data-act="drill" data-id="${s.id}">Тренировать этот спот</button>
    </div></details>`).join('');
  return `<header class="top"><h1>Лики</h1><div class="sub">«ушёл» ≤${cfg.gone_max_err_pct}% · «держится» ≤${cfg.holds_max_err_pct}% · «лик» больше · «новый» — было &lt;${cfg.new_from_below_pct}%, стало &gt;${cfg.new_to_above_pct}%</div></header>
  <div class="leaks">${html}</div>`;
}

// ---------- Данные ----------
function renderData() {
  const last = (() => { try { return localStorage.getItem('poker-trener-last-backup'); } catch (e) { return null; } })();
  return `<header class="top"><h1>Данные</h1></header>
  <section class="card-box">
    <h2>История ответов</h2>
    <p>Сохранено ответов: <b>${S.history.length}</b>${last ? ` · последний бэкап: ${esc(new Date(Number(last)).toLocaleString('ru-RU'))}` : ''}</p>
    <p class="hint">iOS может стереть данные веб-приложения, если им долго не пользоваться. Регулярно сохраняй бэкап в «Файлы».</p>
    <div class="col">
      <button class="btn primary" data-act="export">Экспорт истории (JSON)</button>
      <label class="btn">Импорт из файла<input type="file" id="importFile" accept="application/json,.json" hidden></label>
      <button class="btn danger" data-act="clear">Стереть историю</button>
    </div>
    <div id="dataMsg" class="hint"></div>
  </section>
  <section class="card-box">
    <h2>Файлы данных</h2>
    <ul class="plain">
      <li>ranges.json — ${S.ranges.spots.length} спотов, версия ${esc(S.ranges.version)}</li>
      <li>rules.json — версия ${esc(S.rules.version)}</li>
      <li>spots.json — ${Object.keys(S.spotsData.spots).length} спотов, ${esc(S.spotsData.source || '')}</li>
      <li>postflop.json — ${S.postflop ? 'загружен' : 'нет данных'}</li>
    </ul>
    ${S.dataErrors.length ? `<div class="warn">Ошибки формата:<br>${S.dataErrors.map(esc).join('<br>')}</div>` : '<div class="ok">Формат всех файлов в порядке.</div>'}
  </section>
  <section class="card-box">
    <h2>Общие правила</h2>
    <ul>${(S.rules.global_rules || []).map((g) => `<li>${esc(g)}</li>`).join('')}</ul>
    <h2>Размеры ставок</h2>
    <ul class="plain">${Object.entries(S.rules.size_rules || {}).map(([k, v]) => `<li>${esc(SIZE_RULE_NAMES[k] || k)}: <b>${esc(v)}</b></li>`).join('')}</ul>
  </section>
  <section class="card-box">
    <h2>Установка на iPhone</h2>
    <p>Открой сайт в Safari → кнопка «Поделиться» → «На экран „Домой“». Приложение работает офлайн.</p>
  </section>`;
}

const SIZE_RULE_NAMES = {
  '3bet_oop_100bb': '3-бет без позиции, 100bb',
  '3bet_oop_130_150bb': '3-бет без позиции, 130–150bb',
  '3bet_ip': '3-бет в позиции',
  squeeze_oop: 'Сквиз без позиции',
  '4bet_ip': '4-бет в позиции',
  '4bet_oop': '4-бет без позиции',
  sb_open: 'Опен SB',
  btn_open: 'Опен BTN',
};

async function doExport() {
  const json = exportHistory(S.history);
  const name = `poker-trener-history-${new Date().toISOString().slice(0, 10)}.json`;
  const blob = new Blob([json], { type: 'application/json' });
  let shared = false;
  try {
    const file = new File([blob], name, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] }) && /iPhone|iPad|iPod/.test(navigator.userAgent)) {
      await navigator.share({ files: [file], title: name });
      shared = true;
    }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  if (!shared) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  try { localStorage.setItem('poker-trener-last-backup', String(Date.now())); } catch (e) {}
  msg(`Экспортировано ответов: ${S.history.length}`);
}

async function doImport(file) {
  try {
    const text = await file.text();
    const { answers, skipped } = parseHistory(text);
    const { merged, added } = mergeHistory(S.history, answers);
    await store.putMany(answers);
    S.history = merged;
    render();
    msg(`Импорт: добавлено ${added}, уже было ${answers.length - added}${skipped ? `, пропущено некорректных ${skipped}` : ''}.`);
  } catch (e) {
    msg('Ошибка импорта: ' + e.message);
  }
}

function msg(t) { const el = $('#dataMsg'); if (el) el.textContent = t; }

// ================= события =================
document.addEventListener('click', async (ev) => {
  const t = ev.target.closest('button, [data-act]');
  if (!t) return;
  if (t.dataset.tab) { S.tab = t.dataset.tab; render(); return; }
  if (t.dataset.set) {
    const k = t.dataset.set;
    const v = t.dataset.val;
    if (k === 'period') { S.progress.period = v; render(); return; }
    S.settings[k] = k === 'length' ? Number(v) : v;
    if (k === 'position') S.settings.spotId = 'all';
    store.saveSettings(S.settings);
    render();
    return;
  }
  if (t.dataset.answer) {
    const a = t.dataset.answer;
    let size = null;
    if (t.dataset.size) {
      const rule = parseSizeRule(S.rules.size_rules[t.dataset.key]);
      size = { value: Number(t.dataset.size), unit: rule.unit, rule, ruleKey: t.dataset.key };
    }
    answer(a, size);
    return;
  }
  const act = t.dataset.act;
  switch (act) {
    case 'start': S.tab = 'play'; startSession(); break;
    case 'start-pf': {
      S.settings.spotId = t.dataset.id; S.tab = 'play'; startSession(); S.settings.spotId = 'all'; break;
    }
    case 'resume': S.tab = 'play'; render(); break;
    case 'next': nextDeal(); break;
    case 'finish': if (S.session) finishSession(); else { S.tab = 'home'; render(); } break;
    case 'new-session': S.session = null; S.tab = 'play'; startSession(); break;
    case 'to-home': S.session = null; S.tab = 'home'; render(); break;
    case 'toggle-fb': {
      const f = S.session.settings.feedback === 'immediate' ? 'deferred' : 'immediate';
      S.session.settings.feedback = f; S.settings.feedback = f; store.saveSettings(S.settings);
      if (f === 'deferred' && S.session.answered) nextDeal(); else render();
      break;
    }
    case 'chart': case 'chart-pre': {
      const d = S.session && S.session.deal;
      if (!d) break;
      const sp = S.spotById[d.spotId];
      // до ответа рука не подсвечивается, чтобы не подсказывать
      showModal(sp.title, chartHtml(sp, act === 'chart' ? d.hand : null));
      break;
    }
    case 'close-modal': closeModal(); break;
    case 'drill': {
      const s = S.spotById[t.dataset.id];
      S.settings.position = s.hero; S.settings.spotId = s.id; store.saveSettings(S.settings);
      S.session = null; S.tab = 'home'; render(); break;
    }
    case 'export': doExport(); break;
    case 'clear':
      if (confirm('Стереть всю историю ответов? Сначала сделай экспорт.')) {
        await store.clearAnswers(); S.history = []; render(); msg('История стёрта.');
      }
      break;
  }
});

document.addEventListener('change', (ev) => {
  const t = ev.target;
  if (t.id === 'spotSel') { S.settings.spotId = t.value; store.saveSettings(S.settings); render(); }
  if (t.id === 'errMode') { S.settings.errorMode = t.checked; store.saveSettings(S.settings); }
  if (t.id === 'progSpot') { S.progress.spot = t.value; render(); }
  if (t.id === 'importFile' && t.files && t.files[0]) doImport(t.files[0]);
});

$('#modal').addEventListener('click', (ev) => { if (ev.target.id === 'modal') closeModal(); });

// ================= старт =================
async function init() {
  try {
    await loadData();
  } catch (e) {
    $('#screen').innerHTML = `<div class="card-box warn"><h2>Не удалось загрузить данные</h2><p>${esc(e.message)}</p><p>Проверь, что файлы data/ranges.json, data/rules.json и data/spots.json лежат рядом с приложением.</p></div>`;
    return;
  }
  try { S.history = await store.getAllAnswers(); } catch (e) { console.warn(e); S.history = []; }
  render();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('service-worker.js').catch((e) => console.warn('SW', e));
  }
}

window.__trainer = S; // для e2e-тестов и отладки
init();
