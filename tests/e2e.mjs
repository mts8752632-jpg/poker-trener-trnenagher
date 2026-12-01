// E2E-проверка в эмуляции iPhone 14 / iPhone 15 (Playwright, Chromium).
// Запуск: node tests/e2e.mjs [папка-для-скриншотов]
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const SHOTS = process.argv[2] || path.join(ROOT, 'tests', 'screens');
mkdirSync(SHOTS, { recursive: true });
const PORT = 8765;
const URL0 = `http://localhost:${PORT}/index.html`;

let failures = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✔ ' : '  ✘ ') + msg); if (!cond) failures++; };

const server = spawn('python3', ['-m', 'http.server', String(PORT)], { cwd: ROOT, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 800));

async function noHScroll(page, label) {
  const w = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  ok(w.sw <= w.cw, `${label}: нет горизонтальной прокрутки (${w.sw} ≤ ${w.cw})`);
}

async function noOverlap(page, selector, label) {
  const boxes = await page.$$eval(selector, (els) => els.filter((e) => e.offsetParent).map((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, t: e.textContent.trim() }; }));
  let bad = [];
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j];
    if (a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5) bad.push(a.t + ' / ' + b.t);
  }
  const vw = await page.evaluate(() => window.innerWidth);
  const out = boxes.filter((b) => b.x < 0 || b.x + b.w > vw + 0.5);
  ok(!bad.length && !out.length, `${label}: ${boxes.length} элементов не перекрываются и в пределах экрана ${bad.concat(out.map((o) => 'за краем: ' + o.t)).join('; ')}`);
  const small = boxes.filter((b) => b.h < 44);
  ok(!small.length, `${label}: высота кнопок ≥ 44px ${small.map((s) => s.t + ' ' + s.h).join('; ')}`);
}

async function run(deviceName) {
  console.log(`\n=== ${deviceName} ===`);
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices[deviceName], acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const tag = deviceName.replace(/\s+/g, '');

  await page.goto(URL0);
  await page.waitForSelector('[data-act="start"]');
  ok(true, 'главный экран загрузился');
  ok(!(await page.locator('.warn').count()), 'данные прошли проверку формата');
  await noHScroll(page, 'Главная');
  await page.screenshot({ path: `${SHOTS}/${tag}-1-home.png`, fullPage: true });

  // --- случайные раздачи BB против BTN, обратная связь сразу
  await page.click('[data-set="position"][data-val="BB"]');
  await page.selectOption('#spotSel', 'bb_vs_btn');
  await page.click('[data-set="source"][data-val="random"]');
  await page.click('[data-set="length"][data-val="50"]');
  await page.click('[data-set="feedback"][data-val="immediate"]');
  await page.click('[data-act="start"]');
  await page.waitForSelector('.abtn');
  await noHScroll(page, 'Раздача');
  await noOverlap(page, '.abtn', 'Кнопки действий');
  await noOverlap(page, '.seat', 'Места за столом');
  const labels = await page.$$eval('.abtn', (b) => b.map((x) => x.textContent.trim()));
  ok(labels.some((l) => l.startsWith('Фолд')) && labels.some((l) => l.startsWith('Колл')) && labels.filter((l) => l.startsWith('3-бет')).length === 3, 'кнопки: Фолд, Колл и 3 размера 3-бета — ' + labels.join(' | '));
  const lastBtn = await page.$eval('.abtn', (e) => { const r = e.getBoundingClientRect(); return r.bottom; });
  ok(lastBtn <= page.viewportSize().height, 'кнопки действий видны без прокрутки');
  await page.screenshot({ path: `${SHOTS}/${tag}-2-deal.png` });
  await page.click('.abtn.a-3bet >> nth=2');
  await page.waitForSelector('.feedback');
  const fb = await page.textContent('.feedback');
  ok(/верно|допустимо|ошибка/.test(fb) && /Почему/.test(fb) && /Размер/.test(fb), 'обратная связь: вердикт, размер, «почему»');
  ok(/великоват/.test(fb), 'размер 6x оценён как «великоват»');
  await page.screenshot({ path: `${SHOTS}/${tag}-3-feedback.png` });
  await page.click('[data-act="chart"]');
  await page.waitForSelector('.grid13');
  ok((await page.locator('.cell').count()) === 169, 'чарт 13×13');
  ok((await page.locator('.cell.cur').count()) === 1, 'текущая рука выделена');
  await noHScroll(page, 'Чарт');
  await page.screenshot({ path: `${SHOTS}/${tag}-4-chart.png` });
  await page.click('[data-act="close-modal"]');
  for (let i = 0; i < 4; i++) { await page.click('[data-act="next"]'); await page.click('.abtn >> nth=0'); await page.waitForSelector('.feedback'); }
  await page.click('[data-act="finish"]');
  await page.waitForSelector('.stats4');
  ok((await page.textContent('.stats4')).includes('5'), 'итог сессии: 5 рук');
  await noHScroll(page, 'Итог');
  await page.screenshot({ path: `${SHOTS}/${tag}-5-summary.png`, fullPage: true });
  await page.click('[data-act="to-home"]');

  // --- реальные раздачи, ответ в конце
  await page.click('[data-set="position"][data-val="all"]');
  await page.click('[data-set="source"][data-val="real"]');
  await page.click('[data-set="feedback"][data-val="deferred"]');
  await page.click('[data-act="start"]');
  await page.waitForSelector('.abtn');
  let sawHud = false;
  for (let i = 0; i < 12; i++) {
    if (await page.locator('.hud b').count()) sawHud = true;
    if (i === 0) await page.screenshot({ path: `${SHOTS}/${tag}-6-real.png` });
    await noOverlap(page, '.abtn', `Кнопки (реальная раздача ${i + 1})`);
    ok(!(await page.locator('.feedback').count()), `режим «в конце»: обратной связи нет (${i + 1})`);
    await page.click('.abtn >> nth=0');
  }
  ok(sawHud, 'HUD соперника показывается в реальных раздачах');
  await page.click('[data-act="finish"]');
  await page.waitForSelector('.err-list, .stats4');
  const sumText = await page.textContent('#screen');
  ok(/Разбор ошибок/.test(sumText), 'в конце сессии — разбор ошибок');
  await page.screenshot({ path: `${SHOTS}/${tag}-7-deferred-summary.png`, fullPage: true });
  await page.click('[data-act="to-home"]');

  // --- остальные экраны
  for (const t of ['progress', 'leaks', 'data']) {
    await page.click(`[data-tab="${t}"]`);
    await page.waitForTimeout(150);
    await noHScroll(page, 'Экран ' + t);
    await noOverlap(page, '.tab', 'Вкладки ' + t);
    await page.screenshot({ path: `${SHOTS}/${tag}-8-${t}.png`, fullPage: true });
  }
  await page.click('[data-tab="leaks"]');
  await page.click('details.leak >> nth=0');
  await page.screenshot({ path: `${SHOTS}/${tag}-9-leak-open.png`, fullPage: true });

  // --- IndexedDB: история переживает перезагрузку
  const n1 = await page.evaluate(() => window.__trainer.history.length);
  await page.reload();
  await page.waitForSelector('[data-act="start"]');
  const n2 = await page.evaluate(() => window.__trainer.history.length);
  ok(n1 === 17 && n2 === n1, `история в IndexedDB сохранилась после перезагрузки (${n1} → ${n2})`);

  // --- экспорт и импорт в «чистом» браузере
  await page.click('[data-tab="data"]');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-act="export"]')]);
  const file = path.join(SHOTS, `${tag}-export.json`);
  await dl.saveAs(file);
  const exported = JSON.parse(readFileSync(file, 'utf8'));
  ok(exported.answers.length === n1, 'экспорт содержит все ответы');
  const ctx2 = await browser.newContext({ ...devices[deviceName] });
  const p2 = await ctx2.newPage();
  await p2.goto(URL0);
  await p2.click('[data-tab="data"]');
  await p2.setInputFiles('#importFile', file);
  await p2.waitForFunction((n) => window.__trainer.history.length === n, n1);
  ok(/добавлено/.test(await p2.textContent('#dataMsg')), 'импорт в новый браузер: ' + (await p2.textContent('#dataMsg')));
  await p2.setInputFiles('#importFile', file);
  await p2.waitForFunction(() => /добавлено 0/.test(document.querySelector('#dataMsg').textContent));
  ok(true, 'повторный импорт не создаёт дублей');
  await ctx2.close();

  // --- офлайн
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await ctx.setOffline(true);
  await page.reload();
  await page.waitForSelector('[data-act="start"]', { timeout: 5000 });
  ok(true, 'офлайн: приложение открывается');
  await page.click('[data-tab="home"]');
  await page.click('[data-act="start"]');
  await page.waitForSelector('.abtn');
  ok(true, 'офлайн: раздача работает');
  await ctx.setOffline(false);

  ok(!errors.length, 'нет ошибок JavaScript ' + errors.join(' | '));
  await browser.close();
}

try {
  await run('iPhone 14');
  await run('iPhone 15');
} finally {
  server.kill();
}
console.log(failures ? `\nПровалено проверок: ${failures}` : '\nВсе проверки пройдены');
process.exit(failures ? 1 : 0);
