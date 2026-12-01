import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as C from '../core.js';

const load = (f) => JSON.parse(readFileSync(new URL('../data/' + f, import.meta.url), 'utf8'));
const ranges = load('ranges.json');
const rules = load('rules.json');
const spotsData = load('spots.json');
const T = rules.verdict_thresholds;

// ---------- загрузка и формат JSON ----------
test('ranges.json: формат корректен', () => {
  assert.deepEqual(C.validateRanges(ranges), []);
  assert.equal(ranges.hand_order.length, 169);
});
test('rules.json: формат корректен', () => assert.deepEqual(C.validateRules(rules), []));
test('spots.json: формат корректен, карты совпадают с рукой', () => assert.deepEqual(C.validateSpots(spotsData), []));
test('у каждого спота ranges.json есть правила в rules.json', () => {
  for (const s of ranges.spots) assert.ok(rules.spots[s.id], s.id);
});
test('валидатор ловит испорченные данные', () => {
  assert.ok(C.validateRanges({ hand_order: [], spots: [] }).length > 0);
  assert.ok(C.validateRules({}).length > 0);
  const bad = structuredClone(spotsData);
  bad.spots.bb_vs_btn.examples[0].hole = ['2c', '3d'];
  assert.ok(C.validateSpots(bad).length > 0);
  const badR = structuredClone(ranges);
  badR.spots[0].chart.AA = { fold: 0.3 };
  assert.ok(C.validateRanges(badR).some((e) => e.includes('сумма')));
});

// ---------- веса раздачи ----------
test('число комбо: пара 6, одномастная 4, разномастная 12', () => {
  assert.equal(C.comboCount('AA'), 6);
  assert.equal(C.comboCount('AKs'), 4);
  assert.equal(C.comboCount('AKo'), 12);
  let total = 0;
  for (const h of ranges.hand_order) {
    assert.equal(C.comboCount(h), ranges.combos[h]);
    assert.equal(C.holesForHand(h).length, ranges.combos[h]);
    total += C.comboCount(h);
  }
  assert.equal(total, 1326);
});
test('случайные руки распределены по комбо (пары ≈5,9%, одномастные ≈23,5%, разномастные ≈70,6%)', () => {
  const rng = C.mulberry32(42);
  const N = 200000;
  const c = { p: 0, s: 0, o: 0 };
  for (let i = 0; i < N; i++) {
    const h = C.randomHand(ranges.hand_order, ranges.combos, rng);
    c[h.length === 2 ? 'p' : h[2]]++;
  }
  assert.ok(Math.abs(c.p / N - 78 / 1326) < 0.005, 'пары ' + c.p / N);
  assert.ok(Math.abs(c.s / N - 312 / 1326) < 0.006, 'одномастные ' + c.s / N);
  assert.ok(Math.abs(c.o / N - 936 / 1326) < 0.006, 'разномастные ' + c.o / N);
});
test('hand_pool: раздаются только руки из пула с весами по комбо', () => {
  const spot = ranges.spots.find((s) => s.hand_pool);
  const rng = C.mulberry32(7);
  const seen = {};
  for (let i = 0; i < 20000; i++) {
    const h = C.randomHand(spot.hand_pool, ranges.combos, rng);
    assert.ok(spot.hand_pool.includes(h));
    seen[h] = (seen[h] || 0) + 1;
  }
  // AKo (12 комбо) примерно в 2 раза чаще AA (6 комбо)
  const ratio = seen.AKo / seen.AA;
  assert.ok(ratio > 1.7 && ratio < 2.3, 'AKo/AA ' + ratio);
});
test('случайные карты соответствуют руке, масти уникальны', () => {
  const rng = C.mulberry32(1);
  for (const h of ranges.hand_order) {
    const hole = C.randomHole(h, rng);
    assert.equal(C.handFromHole(hole), h);
    assert.notEqual(hole[0], hole[1]);
  }
});
test('частота спотов пропорциональна count', () => {
  const rng = C.mulberry32(3);
  const pre = ranges.spots;
  const cnt = {};
  const N = 100000;
  for (let i = 0; i < N; i++) {
    const s = C.pickSpot(pre, spotsData, rng);
    cnt[s.id] = (cnt[s.id] || 0) + 1;
  }
  const total = pre.reduce((a, s) => a + C.spotWeight(s.id, spotsData), 0);
  const exp = spotsData.spots.btn_rfi.count / total;
  assert.ok(Math.abs(cnt.btn_rfi / N - exp) < 0.01);
  assert.equal(cnt.btn_vs_wide3bettor || 0, 0, 'спот без реальных данных в режиме «все» не раздаётся');
});

// ---------- вердикт ----------
const spot = (id) => ranges.spots.find((s) => s.id === id);
const ev = (id, hand, action) => C.evaluateAnswer(spot(id), rules.spots[id], T, hand, action);

test('вердикт: чистые действия', () => {
  assert.equal(ev('bb_vs_utg', 'AA', '3bet').verdict, 'верно');
  assert.equal(ev('bb_vs_utg', 'AA', 'call').verdict, 'ошибка');
  assert.equal(ev('bb_vs_utg', '72o', 'fold').verdict, 'верно');
  assert.equal(ev('bb_vs_utg', '72o', 'call').verdict, 'ошибка');
});
test('вердикт: смешанные частоты 0,5/0,5 — оба «допустимо», третье — ошибка', () => {
  // bb_vs_co: JJ — 3-бет 0,5 / колл 0,5
  assert.equal(ev('bb_vs_co', 'JJ', '3bet').verdict, 'допустимо');
  assert.equal(ev('bb_vs_co', 'JJ', 'call').verdict, 'допустимо');
  assert.equal(ev('bb_vs_co', 'JJ', 'fold').verdict, 'ошибка');
});
test('вердикт: 0,7/0,3 — основное «верно», второе «допустимо»', () => {
  assert.equal(ev('btn_vs_3bet_std', 'AQs', '4bet').verdict, 'верно');
  assert.equal(ev('btn_vs_3bet_std', 'AQs', 'call').verdict, 'допустимо');
  assert.equal(ev('btn_vs_3bet_std', 'AQs', 'fold').verdict, 'ошибка');
});
test('вердикт по порогам из rules.json (граничные значения)', () => {
  const t = { correct_min_freq: 0.7, acceptable_min_freq: 0.2 };
  assert.equal(C.verdictFor({ call: 0.7, fold: 0.3 }, 'call', t), 'верно');
  assert.equal(C.verdictFor({ call: 0.69, fold: 0.31 }, 'call', t), 'допустимо');
  assert.equal(C.verdictFor({ call: 0.2, fold: 0.8 }, 'call', t), 'допустимо');
  assert.equal(C.verdictFor({ call: 0.19, fold: 0.81 }, 'call', t), 'ошибка');
  assert.equal(C.verdictFor({ fold: 1 }, '3bet', t), 'ошибка');
});
test('цена ошибки берётся из error_weights_bb', () => {
  const w = rules.spots.bb_vs_utg.error_weights_bb;
  assert.equal(ev('bb_vs_utg', 'AA', 'fold').cost, w.should_3bet_but_folded);
  assert.equal(ev('bb_vs_utg', 'AA', 'call').cost, w.should_3bet_but_called);
  assert.equal(ev('bb_vs_utg', '72o', '3bet').cost, w.should_fold_but_continued);
  assert.equal(ev('bb_vs_utg', 'AJs', 'fold').cost, w.should_call_but_folded);
  assert.equal(ev('bb_vs_utg', 'AJs', '3bet').cost, w['3bet_instead_of_call']);
  assert.equal(ev('bb_vs_utg', 'AA', '3bet').cost, 0);
  assert.equal(ev('btn_rfi', '72o', 'raise').cost, rules.spots.btn_rfi.error_weights_bb.opened_fold_hand);
  assert.equal(ev('btn_rfi', 'AA', 'fold').cost, rules.spots.btn_rfi.error_weights_bb.folded_open_hand);
  assert.equal(ev('btn3bet_vs_4bet_r2', 'AA', 'fold').cost, 8);
  assert.equal(ev('btn3bet_vs_4bet_r2', 'TT', 'push').cost, 10);
  assert.equal(ev('sb_vs_bb3bet', '72o', 'call').cost, rules.spots.sb_vs_bb3bet.error_weights_bb.call_should_fold);
  assert.equal(ev('sb_vs_bb3bet', '72o', '4bet').cost, rules.spots.sb_vs_bb3bet.error_weights_bb['4bet_should_fold']);
});
test('«допустимо» не стоит bb', () => assert.equal(ev('bb_vs_co', 'JJ', 'call').cost, 0));

// ---------- размеры ----------
test('разбор size_rules', () => {
  assert.deepEqual(
    [C.parseSizeRule(rules.size_rules['3bet_oop_100bb']).lo, C.parseSizeRule(rules.size_rules['3bet_oop_100bb']).hi],
    [4, 4.5],
  );
  const o = C.parseSizeRule(rules.size_rules['4bet_oop']);
  assert.equal(o.approx, true);
  assert.equal(o.center, 2.5);
  const sb = C.parseSizeRule(rules.size_rules.sb_open);
  assert.equal(sb.unit, 'bb');
  assert.equal(sb.lo, 2.5);
  assert.equal(sb.hi, 3);
});
test('оценка размера: маловат / норма / великоват', () => {
  const r = C.parseSizeRule('4–4,5x к опену');
  assert.equal(C.sizeVerdict(3, r), 'маловат');
  assert.equal(C.sizeVerdict(4, r), 'норма');
  assert.equal(C.sizeVerdict(4.5, r), 'норма');
  assert.equal(C.sizeVerdict(6, r), 'великоват');
});
test('кнопки размеров: 2–3 штуки, одна в норме', () => {
  for (const [k, v] of Object.entries(rules.size_rules)) {
    const r = C.parseSizeRule(v);
    if (!r) continue;
    const b = C.sizeButtons(r);
    assert.ok(b.length >= 2 && b.length <= 3, k);
    assert.ok(b.some((x) => C.sizeVerdict(x, r) === 'норма'), k + ' ' + b);
  }
});
test('правило размера по споту', () => {
  assert.equal(C.sizeRuleKeyFor(spot('bb_vs_sb'), '3bet'), '3bet_ip');
  assert.equal(C.sizeRuleKeyFor(spot('bb_vs_btn'), '3bet'), '3bet_oop_100bb');
  assert.equal(C.sizeRuleKeyFor(spot('bb_vs_btn'), '3bet', 140), '3bet_oop_130_150bb');
  assert.equal(C.sizeRuleKeyFor(spot('btn_vs_3bet_std'), '4bet'), '4bet_ip');
  assert.equal(C.sizeRuleKeyFor(spot('sb_vs_bb3bet'), '4bet'), '4bet_oop');
  assert.equal(C.sizeRuleKeyFor(spot('sb_rfi'), 'raise'), 'sb_open');
  assert.equal(C.sizeRuleKeyFor(spot('btn3bet_vs_4bet_r2'), 'push'), null);
});

// ---------- статусы ликов ----------
const L = rules.leak_status;
const mk = (n, errors) => Array.from({ length: n }, (_, i) => ({ verdict: i < errors ? 'ошибка' : 'верно' }));
test('статусы ликов по порогам', () => {
  assert.equal(C.leakStatus(mk(100, 5), L, 20).status, 'gone');
  assert.equal(C.leakStatus(mk(100, 10), L, 20).status, 'holds');
  assert.equal(C.leakStatus(mk(100, 15), L, 20).status, 'holds');
  assert.equal(C.leakStatus(mk(100, 16), L, 20).status, 'leak');
  assert.equal(C.leakStatus([], L, 20).status, 'none');
});
test('«новый»: было <5%, стало >10% (предыдущее окно)', () => {
  const prev = mk(300, 6); // 2%
  const cur = mk(300, 36); // 12%
  const r = C.leakStatus(prev.concat(cur), L, 30);
  assert.equal(r.status, 'new');
  assert.equal(r.n, 300);
  assert.ok(Math.abs(r.prevPct - 2) < 1e-9);
});
test('«новый» относительно реальной игры, если предыдущего окна нет', () => {
  assert.equal(C.leakStatus(mk(100, 12), L, 2.7).status, 'new');
  assert.equal(C.leakStatus(mk(100, 12), L, 6).status, 'holds');
});
test('окно — последние window_answers ответов', () => {
  const old = mk(300, 300); // всё ошибки
  const recent = mk(300, 0);
  const r = C.leakStatus(old.concat(recent), L, null);
  assert.equal(r.curPct, 0);
  assert.equal(r.status, 'gone');
});

// ---------- история: экспорт / импорт ----------
const sample = [
  { id: 'a1', ts: 1000, spotId: 'bb_vs_btn', hand: 'AKo', action: '3bet', verdict: 'верно', cost: 0 },
  { id: 'a2', ts: 2000, spotId: 'bb_vs_btn', hand: 'K9o', action: 'call', verdict: 'ошибка', cost: 0.6 },
];
test('экспорт → импорт без потерь', () => {
  const json = C.exportHistory(sample, new Date('2026-12-01T00:00:00Z'));
  const { answers, skipped } = C.parseHistory(json);
  assert.deepEqual(answers, sample);
  assert.equal(skipped, 0);
  assert.equal(JSON.parse(json).format, C.HISTORY_FORMAT);
});
test('импорт: слияние без дублей и сортировка по времени', () => {
  const inc = [sample[1], { id: 'a0', ts: 500, spotId: 'sb_rfi', hand: '72o', action: 'fold', verdict: 'верно' }];
  const { merged, added } = C.mergeHistory([sample[0]], inc);
  assert.equal(added, 2);
  assert.deepEqual(merged.map((a) => a.id), ['a0', 'a1', 'a2']);
  assert.equal(C.mergeHistory(merged, inc).added, 0);
});
test('импорт: некорректные записи пропускаются, мусор — ошибка', () => {
  const r = C.parseHistory(JSON.stringify({ format: C.HISTORY_FORMAT, answers: [sample[0], { id: 'x' }, { ...sample[1], verdict: 'хз' }] }));
  assert.equal(r.answers.length, 1);
  assert.equal(r.skipped, 2);
  assert.throws(() => C.parseHistory('не json'), /JSON/);
  assert.throws(() => C.parseHistory('{"a":1}'), /списка/);
  assert.throws(() => C.parseHistory('{"format":"other","answers":[]}'), /формат/);
});

// ---------- статистика ----------
test('итог сессии: % ошибок, допустимо, bb на 100', () => {
  const a = [
    { spotId: 's', hand: 'AA', verdict: 'верно', cost: 0 },
    { spotId: 's', hand: 'K9o', verdict: 'ошибка', cost: 0.6 },
    { spotId: 's', hand: 'K9o', verdict: 'ошибка', cost: 0.4 },
    { spotId: 's', hand: 'JJ', verdict: 'допустимо', cost: 0 },
  ];
  const s = C.sessionSummary(a);
  assert.equal(s.n, 4);
  assert.equal(s.errPct, 50);
  assert.equal(s.okPct, 25);
  assert.ok(Math.abs(s.lostPer100 - 25) < 1e-9);
  assert.deepEqual(s.bySpot.s.topHands[0], ['K9o', 2]);
});
test('группировка по неделям и сравнение недель', () => {
  const now = new Date('2026-12-02T12:00:00').getTime(); // среда
  const day = 864e5;
  const a = [
    { ts: now - 7 * day, verdict: 'ошибка' },
    { ts: now - 7 * day, verdict: 'верно' },
    { ts: now, verdict: 'верно' },
    { ts: now - day, verdict: 'верно' },
  ];
  const w = C.weekCompare(a, now);
  assert.equal(w.prev, 50);
  assert.equal(w.cur, 0);
  assert.equal(w.arrow, '↓');
  assert.equal(C.groupErrPct(a, 'week').length, 2);
  assert.equal(C.groupErrPct(a, 'day').length, 3);
});
test('handFromHole и позиция в сетке', () => {
  assert.equal(C.handFromHole(['Ks', 'Qd']), 'KQo');
  assert.equal(C.handFromHole(['5d', 'Ad']), 'A5s');
  assert.equal(C.handFromHole(['7h', '7c']), '77');
  // порядок hand_order совпадает с построчным обходом сетки
  ranges.hand_order.forEach((h, idx) => assert.deepEqual(C.gridPos(h), [Math.floor(idx / 13), idx % 13]));
});
