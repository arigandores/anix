require('./_failfast');
// Отказ бекенда code 1 на входе: с декабря 2026 Anixart так отвечает сторонним клиентам (docs/TECHNICAL.md →
// «Вход в аккаунт»). Вместо «Не удалось войти (код 1)» — понятный текст «…Попробуйте ещё раз». Поддельный бекенд
// отвечает {"code":1} на все auth/*; проверяются настоящие экраны: вход по паролю, ВКонтакте (окно соцсети и обмен
// токена подменены в странице), регистрация через соцсеть, регистрация, восстановление пароля.
// Запуск: npx electron test/auth-limited.js
const http = require('http');
const { app, BrowserWindow } = require('electron');

let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'ok' : 'FAIL'} ${what}`); if (!ok) failed++; };

app.whenReady().then(async () => {
  const hits = [];
  const upstream = http.createServer((req, res) => {
    const p = req.url.split('?')[0];
    if (req.method === 'POST') hits.push(p);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    if (p === '/auth/checkLogin') return res.end('{"code":0,"available":true}');
    res.end(p.startsWith('/auth/') ? '{"code":1}' : '{"code":0}');
  });
  await new Promise((ok) => upstream.listen(0, '127.0.0.1', ok));
  process.env.ANIXART_API_BASE = `http://127.0.0.1:${upstream.address().port}/`;
  const { start } = require('../server');
  const srv = await start(0);
  const win = new BrowserWindow({ width: 1100, height: 760, show: false, webPreferences: { backgroundThrottling: false } });
  await win.loadURL(srv.url);
  const js = (c) => win.webContents.executeJavaScript(c, true);
  await js(`new Promise((ok) => { const t0 = Date.now(); (function w() { if (document.querySelector('#viewport .screen') || Date.now() - t0 > 8000) ok(); else setTimeout(w, 50); })(); })`);
  // Соцсеть без настоящего окна: кнопка ВКонтакте видна, окно «вернуло» токен, обмен прошёл
  await js(`(() => {
    window.anixartNative = { ...(window.anixartNative || {}), socialAuth: async () => ({ ok: true, params: {} }) };
    const of = window.fetch;
    const json = (o) => Promise.resolve(new Response(JSON.stringify(o), { headers: { 'Content-Type': 'application/json' } }));
    window.fetch = (u, o) => {
      const s = String(u);
      if (s.startsWith('/__features')) return json({ social: { vk: true } });
      if (s.startsWith('/social/request')) return json({ url: 'about:blank' });
      if (s.startsWith('/social/exchange')) return json({ field: 'vkAccessToken', token: 'test-token' });
      return of(u, o);
    };
  })(); 1`);

  // Запускает сценарий на экране и ждёт тост; возвращает его текст
  const run = (screen, params, steps) => js(`(async () => {
    const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
    const toastEl = () => document.getElementById('toast');
    if (toastEl()) { toastEl().textContent = ''; toastEl().classList.remove('show'); }
    (await import('/js/router.js')).navigate(${JSON.stringify(screen)}, ${JSON.stringify(params)});
    const scr = () => document.querySelector('#viewport .screen[data-screen="${screen}"]:last-child');
    let t0 = Date.now();
    while (Date.now() - t0 < 5000 && !(scr() && scr().querySelector('.auth-wrap button'))) await sleep(50);
    const s = scr();
    if (!s) return 'нет экрана';
    const inputs = [...s.querySelectorAll('.auth-wrap input.input')];
    const fill = (i, v) => { inputs[i].value = v; inputs[i].dispatchEvent(new Event('input', { bubbles: true })); };
    const btn = (text) => [...s.querySelectorAll('button')].find((b) => b.textContent.trim() === text || b.title === text);
    ${steps}
    t0 = Date.now();
    while (Date.now() - t0 < 5000 && !(toastEl() && toastEl().classList.contains('show') && toastEl().textContent)) await sleep(50);
    return toastEl() ? toastEl().textContent : 'нет тоста';
  })()`);

  const cases = [
    ['вход по паролю', 'auth', {}, `fill(0, 'someone'); fill(1, 'secret12'); btn('Войти').click();`, '/auth/signIn', 'вход'],
    ['вход через ВКонтакте', 'auth', {}, `t0 = Date.now(); while (Date.now() - t0 < 3000 && !btn('Войти через ВКонтакте')) await sleep(50); btn('Войти через ВКонтакте').click();`, '/auth/vk', 'вход'],
    ['регистрация через ВКонтакте', 'social-register', { provider: 'vk', label: 'ВКонтакте', field: 'vkAccessToken', token: 'test-token' },
      `fill(0, 'someone12'); fill(1, 'someone@example.com'); btn('Создать профиль').click();`, '/auth/vk', 'регистрацию'],
    ['регистрация', 'signup', {}, `fill(0, 'someone12'); fill(1, 'someone@example.com'); fill(2, 'secret12'); fill(3, 'secret12');
      s.querySelector('input[type=checkbox]').checked = true; btn('Создать профиль').click();`, '/auth/signUp', 'регистрацию'],
    ['восстановление пароля', 'restore', {}, `fill(0, 'someone'); fill(1, 'secret12'); fill(2, 'secret12'); btn('Продолжить').click();`, '/auth/restore', 'восстановление пароля'],
  ];
  for (const [name, screen, params, steps, endpoint, what] of cases) {
    const before = hits.length;
    const text = await run(screen, params, steps);
    const sent = hits.slice(before).includes(endpoint);
    check(sent && text === `Anixart сейчас ограничивает ${what} через сторонние приложения. Попробуйте ещё раз.`,
      `${name}: запрос ${endpoint} ${sent ? 'ушёл' : 'НЕ ушёл'}, тост «${text}»`);
    await js(`history.back(); 1`); await new Promise((ok) => setTimeout(ok, 300));
  }

  console.log(failed ? `FAIL: ${failed}` : 'ALL OK');
  srv.server.close(); upstream.close();
  app.exit(failed ? 1 : 0);
});
