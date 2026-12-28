// Columns of ER diagram and query builder by name, comment or both. node ui-column-comments.js mariadb|mysql|postgres
const fs = require('fs');
const {chromium} = require('playwright');
const OUT = process.env.SHOTS || '/pw/shots';
const API = 'http://localhost:3001';
const engine = process.argv[2] || 'mariadb';
const pg = engine === 'postgres';
const database = pg ? 'public' : 'shop';

let failures = 0;
const check = (name, ok, info = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  [${engine}] ${name}${info ? '  -- ' + String(info).slice(0, 400) : ''}`);
};
const LONG = 'Kwota zamówienia z podatkiem, rabatem i kosztem dostawy, w walucie klienta';
const drop = [...(pg ? ['DROP MATERIALIZED VIEW IF EXISTS cu_mat'] : []), 'DROP VIEW IF EXISTS cu_view', 'DROP TABLE IF EXISTS cu_orders', 'DROP TABLE IF EXISTS cu_customers'];
const create = pg ? [
  ...drop, 'CREATE TABLE cu_customers (cust_id INT PRIMARY KEY, plain INT)',
  'CREATE TABLE cu_orders (id INT PRIMARY KEY, cust_id INT REFERENCES cu_customers (cust_id), ord_amt INT)',
  'CREATE VIEW cu_view AS SELECT cust_id, ord_amt FROM cu_orders', 'CREATE MATERIALIZED VIEW cu_mat AS SELECT cust_id, ord_amt FROM cu_orders',
  "COMMENT ON COLUMN cu_customers.cust_id IS '客户编号'",
  ...['cu_orders', 'cu_view', 'cu_mat'].flatMap((name) => [`COMMENT ON COLUMN ${name}.cust_id IS 'Klient'`, `COMMENT ON COLUMN ${name}.ord_amt IS '${LONG}'`]),
] : [
  ...drop, "CREATE TABLE cu_customers (cust_id INT PRIMARY KEY COMMENT '客户编号', plain INT)",
  `CREATE TABLE cu_orders (id INT PRIMARY KEY, cust_id INT COMMENT 'Klient', ord_amt INT COMMENT '${LONG}', FOREIGN KEY (cust_id) REFERENCES cu_customers (cust_id))`,
  'CREATE VIEW cu_view AS SELECT cust_id, ord_amt FROM cu_orders',
];

(async () => {
  const connection = {id: `ui-cc-${engine}`, dsn: pg ? 'postgresql://postgres:5432/shop' : `mysql://${engine}`, username: 'flase', displayName: 'Comments', changeConfirmationRequired: false};
  const user = await (await fetch(`${API}/api/login`, {method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({userData: {username: 'flase', password: 'flase'}, connectionData: connection})})).json();
  const execute = (statements) => new Promise((resolve) => {
    const ws = new WebSocket(`${API.replace('http', 'ws')}/ws/${user.token}`);
    const found = [];
    ws.addEventListener('open', () => ws.send(JSON.stringify({connectionData: {user, connection}, command: 'EXECUTE_STATEMENTS', payload: {tabId: 'cc', database, statements}})));
    ws.addEventListener('message', (m) => {
      const {message, payload} = JSON.parse(m.data);
      if (payload?.error) found.push(payload.error);
      if (message === 'EXECUTION_FINISHED' || message === 'QUERY_ERROR') { ws.close(); resolve(found.join()); }
    });
  });
  const setup = await execute(create);
  check('test tables created', !setup, setup);

  const browser = await chromium.launch();
  const page = await (await browser.newContext({viewport: {width: 1500, height: 900}})).newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('http://localhost:3000/robots.txt');
  const box = (table, x) => ({alias: table, table, x, y: 20});
  await page.evaluate(([connection, user, database, state]) => {
    const tab = (id, type) => ({id, type, tabName: id, props: {database}, connectionId: connection.id});
    localStorage.setItem('connections', JSON.stringify([connection]));
    localStorage.setItem('established_connections', JSON.stringify({[connection.id]: {user, connection}}));
    localStorage.setItem('open-tabs', JSON.stringify({tabs: [tab('er', 'er-diagram'), tab('qb', 'query-builder')], currentTab: 0}));
    localStorage.setItem('tab-state', JSON.stringify({qb: {queryBuilder: state}}));
  }, [connection, user, database, {tables: [box('cu_customers', 20), box('cu_orders', 290), box('cu_view', 560)], distinct: false, limit: '100', columns: [],
    joins: [{id: 'j', left: {alias: 'cu_orders', column: 'cust_id'}, right: {alias: 'cu_customers', column: 'cust_id'}, kind: 'INNER'}]}]);
  await page.goto('http://localhost:3000');

  // --- ER diagram
  const er = page.locator('.cmp-er-diagram:visible');
  await er.getByPlaceholder('Filter (with related tables)').fill('cu_');
  const row = (table, column) => er.locator(`[data-column="${table}.${column}"]`);
  const text = async (table, column) => (await row(table, column).locator('text').first().textContent()).trim();
  await row('cu_orders', 'ord_amt').waitFor();
  const width = async (table) => Number(await er.locator('.er-table', {has: page.locator(`[data-column="${table}.cust_id"]`)}).locator('.er-table-bg').getAttribute('width'));
  const nameWidth = await width('cu_orders');
  check('ER: names by default', await text('cu_orders', 'ord_amt') === 'ord_amt', await text('cu_orders', 'ord_amt'));
  check('ER: tooltip with type and whole comment', new RegExp(`^ord_amt  int\\S*\\n${LONG}$`).test(await row('cu_orders', 'ord_amt').locator('title').textContent()), await row('cu_orders', 'ord_amt').locator('title').textContent());

  await er.getByLabel('Column labels').selectOption('comment');
  await page.waitForTimeout(400);
  check('ER: comments', /客户编号/.test(await text('cu_customers', 'cust_id')) && /Klient/.test(await text('cu_orders', 'cust_id')) && !/cust_id/.test(await text('cu_orders', 'cust_id')));
  check('ER: long comment is cut', /^Kwota zamówienia.*…$/.test(await text('cu_orders', 'ord_amt')), await text('cu_orders', 'ord_amt'));
  check('ER: column without comment by name', await text('cu_customers', 'plain') === 'plain');
  check('ER: view', /^Kwota/.test(await text('cu_view', 'ord_amt')) && (!pg || /^Kwota/.test(await text('cu_mat', 'ord_amt'))));
  check('ER: table is wider', await width('cu_orders') > nameWidth, `${nameWidth} -> ${await width('cu_orders')}`);
  await er.getByLabel('Column labels').selectOption('both');
  await page.waitForTimeout(400);
  check('ER: name and comment', /cust_id · 客户编号/.test(await text('cu_customers', 'cust_id')), await text('cu_customers', 'cust_id'));
  const overlaps = await er.locator('.er-column-row').evaluateAll((rows) => rows.filter((item) => {
    const [label, type] = item.querySelectorAll('text');
    return label.getBoundingClientRect().right > type.getBoundingClientRect().left;
  }).map((item) => item.getAttribute('data-column')));
  check('ER: text does not cover type', !overlaps.length, overlaps.join());
  await page.screenshot({path: `${OUT}/column-comments-er-${engine}.png`});
  const [file] = await Promise.all([page.waitForEvent('download'), er.getByRole('button', {name: 'Export SVG'}).click()]);
  check('ER: exported SVG has comments', /cust_id · 客户编号/.test(fs.readFileSync(await file.path(), 'utf8')));

  // --- query builder has the same mode
  await page.locator('.tab-label-list-item').filter({hasText: 'qb'}).first().click();
  const qb = page.locator('.cmp-query-builder:visible');
  const qbRow = (table, column) => qb.locator(`[data-column="${table}.${column}"]`);
  await qbRow('cu_orders', 'ord_amt').waitFor();
  const label = (table, column) => qbRow(table, column).locator('label').innerText().then((value) => value.trim());
  check('QB: name and comment', await label('cu_customers', 'cust_id') === 'cust_id · 客户编号', await label('cu_customers', 'cust_id'));
  check('QB: tooltip with whole comment', (await qbRow('cu_orders', 'ord_amt').locator('label').getAttribute('title')).endsWith(LONG));
  await qb.getByLabel('Column labels').selectOption('comment');
  check('QB: comments, also of view', await label('cu_orders', 'cust_id') === 'Klient' && await label('cu_view', 'cust_id') === 'Klient' && await label('cu_customers', 'plain') === 'plain');
  await qbRow('cu_orders', 'ord_amt').locator('input').check();
  const field = qb.getByLabel('Column 1', {exact: true});
  check('QB: comment in choice of field', /^cu_orders\.Kwota/.test(await field.locator('option:checked').innerText()), await field.locator('option:checked').innerText());
  const sql = await qb.locator('.qb-sql').innerText();
  check('QB: SQL uses names', /ord_amt/.test(sql) && !/Kwota|Klient/.test(sql), sql.replace(/\s+/g, ' '));
  const boxes = await qb.locator('.qb-box').evaluateAll((items) => items.map((item) => item.getBoundingClientRect()).map((rect) => [rect.left, rect.right]));
  check('QB: tables do not overlap', boxes.every((item, index) => !index || item[0] >= boxes[index - 1][1]), JSON.stringify(boxes));
  await page.screenshot({path: `${OUT}/column-comments-qb-${engine}.png`});

  await page.reload();
  await qbRow('cu_orders', 'cust_id').waitFor();
  check('choice is remembered', await label('cu_orders', 'cust_id') === 'Klient');
  await qb.getByLabel('Column labels').selectOption('name');
  check('QB: back to names', await label('cu_orders', 'cust_id') === 'cust_id');
  // --- views are marked in list of tables
  await page.getByText('Comments', {exact: true}).first().click();
  await page.waitForTimeout(300);
  await page.locator('button[title="Load database list"]').first().dispatchEvent('mousedown');
  await page.waitForTimeout(800);
  await page.locator('.database-list-menu-root, aside, body').first().getByText(database, {exact: true}).first().click();
  const list = page.locator('.table-list-menu-root').first();
  await list.locator('input[placeholder="Filter tables…"]').fill('cu_');
  await list.locator('li', {hasText: /^cu_view$/}).waitFor();
  await page.waitForTimeout(500);
  const marks = await list.locator('li').evaluateAll((items) => items.map((item) => `${item.innerText.trim()}:${item.querySelector('.table-list-view')?.title || ''}`).join());
  check('sidebar marks views', marks === `cu_customers:,${pg ? 'cu_mat:Materialized view,' : ''}cu_orders:,cu_view:View`, marks);
  await page.screenshot({path: `${OUT}/sidebar-views-${engine}.png`, clip: {x: 0, y: 0, width: 420, height: 500}});

  check('no page errors', !errors.length, errors.join(' | '));
  await browser.close();
  await execute(drop);
  console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.log(`FAIL  ${e.message}`); process.exit(1); });
