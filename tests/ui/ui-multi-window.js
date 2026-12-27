// Flase open in more browser tabs: each keeps its own tabs, console text, sidebar and logins. node ui-multi-window.js
const {chromium} = require('playwright');
const OUT = process.env.SHOTS || '/pw/shots';
const API = 'http://localhost:3001';

let failures = 0;
const check = (name, ok, info = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  -- ' + String(info).slice(0, 500) : ''}`);
};

(async () => {
  const post = (path, body) => fetch(`${API}${path}`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
  const login = async (connection) => (await post('/api/login', {userData: {username: 'flase', password: 'flase'}, connectionData: connection})).json();
  const make = (id, displayName, dsn) => ({id, displayName, dsn, username: 'flase', changeConfirmationRequired: false});
  const prod = make('win-prod', 'Prod win', 'mysql://mariadb');
  const local = make('win-local', 'Local win', 'mysql://mysql');
  const users = {[prod.id]: await login(prod), [local.id]: await login(local)};
  const entry = (connection) => ({[connection.id]: {user: users[connection.id], connection}});

  const browser = await chromium.launch();
  const context = await browser.newContext({viewport: {width: 1400, height: 850}});
  const errors = [];
  context.on('page', (page) => page.on('pageerror', (e) => errors.push(e.message)));
  const established = (page) => page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('established_connections') || '{}')).sort().join());
  const labels = async (page) => (await page.locator('.tab-label-list-item').allInnerTexts()).map((text) => text.split('\n')[0].trim());
  const consoleText = async (page) => (await page.locator('.cmp-sql-console:visible .monaco-editor .view-lines').first().innerText()).replace(/\s+/g, ' ').trim();
  const reload = async (page) => {
    await page.reload();
    await page.locator('.cmp-sql-console:visible .monaco-editor .view-lines').first().waitFor();
    await page.waitForTimeout(1000);
  };
  const consoleOf = async (page, connection, sql) => {
    await page.getByText(connection.displayName, {exact: true}).first().click();
    await page.locator('button[title="SQL console"]:visible').first().dispatchEvent('mousedown');
    await page.locator('.cmp-sql-console:visible .monaco-editor').first().click();
    await page.keyboard.type(sql, {delay: 5});
    await page.keyboard.press('Escape');
    await page.waitForTimeout(700);
  };

  // --- first browser tab knows only login of local, the other one only login of prod
  const seed = await context.newPage();
  await seed.goto('http://localhost:3000/robots.txt');
  const store = (values) => seed.evaluate((values) => Object.entries(values).forEach(([key, value]) => localStorage.setItem(key, JSON.stringify(value))), values);
  await store({connections: [prod, local], established_connections: entry(local)});
  const first = await context.newPage();
  await first.goto('http://localhost:3000');
  await first.waitForTimeout(1500);
  await store({established_connections: entry(prod)});
  const second = await context.newPage();
  await second.goto('http://localhost:3000');
  await second.waitForTimeout(1500);
  await store({established_connections: {...entry(prod), ...entry(local)}});

  await consoleOf(first, local, 'SELECT 1 AS local_text');
  await consoleOf(second, prod, 'SELECT 2 AS prod_text');

  // --- prod was used last, local is reloaded
  await reload(first);
  await first.screenshot({path: `${OUT}/multi-window-01.png`});
  check('first browser tab keeps its tabs', (await labels(first)).includes('Console: Local win') && !(await labels(first)).includes('Console: Prod win'), JSON.stringify(await labels(first)));
  check('first browser tab keeps its console text', /local_text/.test(await consoleText(first)), await consoleText(first));
  const open = (page) => page.evaluate(() => sessionStorage.getItem('open-connections'));
  check('sidebar of first browser tab', await open(first) === JSON.stringify([local.id]), await open(first));
  await reload(second);
  check('second browser tab keeps its tabs and text', (await labels(second)).includes('Console: Prod win') && /prod_text/.test(await consoleText(second)), await consoleText(second));

  // --- new browser tab: tabs and texts of the same (last used) browser tab
  const third = await context.newPage();
  await third.goto('http://localhost:3000');
  await third.locator('.cmp-sql-console:visible .monaco-editor .view-lines').first().waitFor();
  await third.waitForTimeout(1000);
  const names = (await labels(third)).join();
  const text = await consoleText(third);
  check('new browser tab starts with last used state', /Prod win/.test(names) ? /prod_text/.test(text) : /Local win/.test(names) && /local_text/.test(text), `${names}: ${text}`);
  await third.close();

  // --- logout in one browser tab keeps login of connection which the tab does not know
  await store({established_connections: entry(prod)});
  await reload(second);
  await store({established_connections: {...entry(prod), ...entry(local)}});
  // server ends session of prod - the browser tab drops its login after reconnect
  await post('/api/disconnect', {token: users[prod.id].token});
  await second.waitForFunction((id) => !JSON.parse(localStorage.getItem('established_connections') || '{}')[id], prod.id, {timeout: 20000}).catch(() => {});
  check('ended session removes only its own login', await established(second) === local.id, await established(second));

  // --- new login adds to logins of other browser tabs; ended old session does not remove newer login
  await reload(first);
  const newer = await login(local);
  await store({established_connections: {[local.id]: {user: newer, connection: local}}});
  await post('/api/disconnect', {token: users[local.id].token});
  await first.getByText(/Local win was closed/).first().waitFor({timeout: 20000}).catch(() => {});
  await first.waitForTimeout(500);
  const token = await first.evaluate((id) => JSON.parse(localStorage.getItem('established_connections') || '{}')[id]?.user.token, local.id);
  check('newer login of other browser tab stays', token === newer.token);

  // --- not logged in: tabs stay
  await store({established_connections: {}});
  await reload(first);
  check('tabs stay when connection is not logged in', (await labels(first)).includes('Console: Local win') && /local_text/.test(await consoleText(first)), JSON.stringify(await labels(first)));

  check('no page errors', errors.length === 0, errors.join(' | '));
  await post('/api/disconnect', {token: newer.token});
  await browser.close();
  console.log(`\n${failures ? failures + ' FAILED' : 'ALL PASSED'}`);
  process.exit(failures ? 1 : 0);
})();
