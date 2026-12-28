// Virtual relations: ER diagram (own, shared, of view, composite), joins of query builder, rights of other user.
// Tables rel_* and user rel_reader are created by run.sh. node ui-relations.js mariadb|mysql|postgres
const fs = require('fs');
const {chromium} = require('playwright');
const OUT = process.env.SHOTS || '/pw/shots';
const API = 'http://localhost:3001';
const engine = process.argv[2] || 'mariadb';
const pg = engine === 'postgres';
const database = pg ? 'public' : 'shop';
const q = (sql) => pg ? sql.replace(/`/g, '"') : sql;

let failures = 0;
const check = (name, ok, info = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  [${engine}] ${name}${ok || !info ? '' : '  -- ' + String(info).slice(0, 500)}`);
};

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const open = async (username, password, readOnly = false) => {
    const connection = {id: `ui-rel-${username}-${readOnly}`, dsn: pg ? 'postgresql://postgres:5432/shop' : `mysql://${engine}`, username, displayName: username, changeConfirmationRequired: false, readOnly};
    const user = await (await fetch(`${API}/api/login`, {method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({userData: {username, password}, connectionData: connection})})).json();
    const context = await browser.newContext({viewport: {width: 1600, height: 900}});
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('http://localhost:3000/robots.txt');
    await page.evaluate(([connection, user, database]) => {
      const tab = (id, type) => ({id, type, tabName: id, props: {database}, connectionId: connection.id});
      localStorage.setItem('connections', JSON.stringify([connection]));
      localStorage.setItem('established_connections', JSON.stringify({[connection.id]: {user, connection}}));
      localStorage.setItem('open-tabs', JSON.stringify({tabs: [tab('er', 'er-diagram'), tab('qb', 'query-builder')], currentTab: 0}));
    }, [connection, user, database]);
    const er = page.locator('.cmp-er-diagram:visible');
    const load = async () => {
      await page.goto('http://localhost:3000');
      await er.getByPlaceholder('Filter (with related tables)').fill('rel_');
      await er.locator('[data-column="rel_a.b_id"]').waitFor();
      await page.waitForTimeout(700);
    };
    await load();
    const popup = () => page.locator('.popup-root').last();
    const lines = (column) => er.locator(`[data-relation="${column}"]`);
    const menuOf = async (column) => {
      const point = await lines(column).first().evaluate((path) => {
        const middle = path.getPointAtLength(path.getTotalLength() / 2);
        const matrix = path.getScreenCTM();
        return {x: middle.x * matrix.a + matrix.e, y: middle.y * matrix.d + matrix.f};
      });
      await page.mouse.click(point.x, point.y, {button: 'right'});
    };
    const item = (name) => page.getByRole('menuitem', {name});
    const link = async (from, to) => {
      const start = er.getByRole('button', {name: 'Add virtual relation'});
      if (await start.count()) await start.click();
      await er.locator(`[data-column="${from}"]`).click();
      await er.locator(`[data-column="${to}"]`).click();
      await popup().getByLabel('Relation name').waitFor();
    };
    const save = async () => {
      await popup().getByRole('button', {name: 'Save'}).click();
      await page.locator('.popup-root').waitFor({state: 'detached'});
    };
    return {page, er, load, popup, lines, menuOf, item, link, save, connection, user};
  };

  const admin = await open('flase', 'flase');
  const share = () => admin.popup().getByLabel('Share with all users of this database');

  // --- shared composite relation of view
  await admin.link('rel_view.b_id', 'rel_b.id');
  check('form is filled from clicked columns', await admin.popup().getByLabel('Related table').inputValue() === 'rel_b'
    && await admin.popup().getByLabel('Column 1', {exact: true}).inputValue() === 'b_id' && await admin.popup().getByLabel('Related column 1').inputValue() === 'id');
  await admin.popup().getByRole('button', {name: '+ column'}).click();
  check('incomplete pair cannot be saved', await admin.popup().getByRole('button', {name: 'Save'}).isDisabled());
  await admin.popup().getByLabel('Column 2', {exact: true}).selectOption('b_code');
  await admin.popup().getByLabel('Related column 2').selectOption('code');
  await share().check();
  await admin.page.screenshot({path: `${OUT}/relations-form-${engine}.png`});
  await admin.save();
  check('line for every pair of columns', await admin.lines('rel_view.b_id').count() === 1 && await admin.lines('rel_view.b_code').count() === 1);
  check('virtual line is dashed', await admin.er.locator('.er-relation.virtual').first().evaluate((path) => getComputedStyle(path).strokeDasharray) !== 'none');

  // --- two relations of the same tables: shared composite and own
  await admin.link('rel_a.b_id', 'rel_b.id');
  await admin.popup().getByRole('button', {name: '+ column'}).click();
  await admin.popup().getByLabel('Column 2', {exact: true}).selectOption('b_code');
  await admin.popup().getByLabel('Related column 2').selectOption('code');
  await admin.popup().getByLabel('Relation name').fill('main');
  await share().check();
  await admin.save();
  await admin.link('rel_a.other_id', 'rel_b.id');
  await admin.popup().getByLabel('Relation name').fill('other');
  await admin.save();
  await admin.link('rel_a.other_id', 'rel_b.id');
  check('the same relation twice is refused', await admin.popup().getByRole('button', {name: 'Save'}).isDisabled() && /already exists/.test(await admin.popup().innerText()));
  await admin.popup().getByRole('button', {name: 'Cancel'}).click();
  await admin.er.getByRole('button', {name: 'Cancel relation'}).click();
  await admin.load();
  check('relations after reload', await admin.lines('rel_a.b_id').count() === 1 && await admin.lines('rel_a.other_id').count() === 1 && await admin.lines('rel_view.b_id').count() === 1);
  await admin.page.screenshot({path: `${OUT}/relations-er-${engine}.png`});

  const [download] = await Promise.all([admin.page.waitForEvent('download'), admin.er.getByRole('button', {name: 'Export SVG'}).click()]);
  const svg = fs.readFileSync(await download.path(), 'utf8');
  check('exported SVG has dashed lines', /er-relation virtual/.test(svg) && /\.er-relation\.virtual\{[^}]*stroke-dasharray/.test(svg));
  fs.writeFileSync(`${OUT}/relations-${engine}.svg`, svg);

  // --- user who only reads
  const reader = await open('rel_reader', 'relpass');
  check('reader sees shared relations only', await reader.lines('rel_a.b_id').count() === 1 && await reader.lines('rel_view.b_id').count() === 1 && await reader.lines('rel_a.other_id').count() === 0);
  await reader.menuOf('rel_view.b_id');
  check('reader cannot change shared relation', await reader.item('Edit virtual relation').isDisabled() && await reader.item('Remove shared virtual relation').isDisabled());
  await reader.page.keyboard.press('Escape');
  await reader.link('rel_a.other_id', 'rel_b.id');
  check('reader cannot share', await reader.popup().getByLabel('Share with all users of this database').isDisabled() && /change its structure/.test(await reader.popup().innerText()));
  await reader.save();
  check('reader has own relation', await reader.lines('rel_a.other_id').count() === 1);

  // --- read only connection
  const readOnly = await open('flase', 'flase', true);
  check('read only connection: virtual relation only', await readOnly.er.getByRole('button', {name: 'Add relation', exact: true}).count() === 0
    && await readOnly.er.getByRole('button', {name: 'Add virtual relation'}).count() === 1);

  // --- query builder
  const {page} = admin;
  const openTab = (index) => page.evaluate((index) => {
    const tabs = JSON.parse(sessionStorage.getItem('open-tabs') || localStorage.getItem('open-tabs'));
    tabs.currentTab = index;
    sessionStorage.setItem('open-tabs', JSON.stringify(tabs));
  }, index).then(() => page.goto('http://localhost:3000'));
  await openTab(1);
  const qb = page.locator('.cmp-query-builder:visible');
  await qb.getByLabel('Filter tables').fill('rel_');
  const add = (table) => qb.locator('.qb-tables button', {hasText: new RegExp(`^\\s*${table}$`)}).click();
  const sql = async () => (await qb.locator('.qb-sql pre, .qb-sql code').first().innerText()).replace(/\u00a0/g, ' ').trim();
  await add('rel_b');
  await page.waitForTimeout(700);
  await add('rel_view');
  await page.waitForTimeout(300);
  check('join of view by composite relation', (await sql()).includes(q('INNER JOIN `rel_view` ON `rel_b`.`id` = `rel_view`.`b_id` AND `rel_b`.`code` = `rel_view`.`b_code`')), await sql());
  check('one relation - no question', await page.getByRole('menuitem').count() === 0);
  await add('rel_a');
  await page.waitForTimeout(300);
  const composite = q('`rel_b`.`id` = `rel_a`.`b_id` AND `rel_b`.`code` = `rel_a`.`b_code`');
  check('more relations - the first is used', (await sql()).includes(composite), await sql());
  check('more relations - menu', await admin.item(/rel_a\.b_id = rel_b\.id AND rel_a\.b_code = rel_b\.code \(main\)/).count() === 1 && await admin.item(/\(other\)/).count() === 1);
  await page.screenshot({path: `${OUT}/relations-qb-${engine}.png`});
  await admin.item(/\(other\)/).click();
  await page.waitForTimeout(300);
  check('chosen relation', (await sql()).includes(q('INNER JOIN `rel_a` ON `rel_b`.`id` = `rel_a`.`other_id`')) && !(await sql()).includes(composite), await sql());

  // kind of composite join is changed from its second line
  await qb.getByRole('button', {name: 'Remove rel_a'}).click();
  const second = qb.locator('[data-join="rel_b.code=rel_view.b_code"]');
  const point = await second.evaluate((path) => {
    const middle = path.getPointAtLength(path.getTotalLength() / 2);
    const matrix = path.getScreenCTM();
    return {x: middle.x * matrix.a + matrix.e, y: middle.y * matrix.d + matrix.f};
  });
  await page.mouse.click(point.x, point.y, {button: 'right'});
  await admin.item('LEFT JOIN').click();
  await page.waitForTimeout(300);
  check('kind of composite join', (await sql()).includes(q('LEFT JOIN `rel_view` ON `rel_b`.`id` = `rel_view`.`b_id` AND')), await sql());
  const text = await sql();
  const rows = await page.evaluate(([connection, user, database, text]) => new Promise((resolve) => {
    const ws = new WebSocket(`ws://localhost:3001/ws/${user.token}`);
    ws.onopen = () => ws.send(JSON.stringify({connectionData: {user, connection}, command: 'EXECUTE_STATEMENTS', payload: {tabId: 'rel', database, statements: [text]}}));
    ws.onmessage = (event) => {
      const {message, payload} = JSON.parse(event.data);
      if (message === 'STATEMENT_FINISHED') { ws.close(); resolve(payload.error || 'ok'); }
    };
  }), [admin.connection, admin.user, database, text]);
  check('SQL runs in database', rows === 'ok', rows);

  // --- shared relation becomes own, then it is removed
  await openTab(0);
  await admin.load();
  await admin.menuOf('rel_view.b_id');
  await admin.item('Edit virtual relation').click();
  await admin.popup().getByLabel('Relation name').fill('mine');
  await share().uncheck();
  await admin.save();
  check('not shared anymore, still here', /own virtual relation: mine/.test(await admin.lines('rel_view.b_id').locator('title').textContent()));
  await admin.menuOf('rel_a.b_id');
  await admin.item('Remove shared virtual relation').click();
  await admin.popup().getByRole('button', {name: 'Remove'}).click();
  await page.locator('.popup-root').waitFor({state: 'detached'});
  check('shared relation removed', await admin.lines('rel_a.b_id').count() === 0);
  await admin.menuOf('rel_view.b_id');
  await admin.item('Remove virtual relation').click();
  await page.waitForTimeout(300);
  check('own relation removed', await admin.lines('rel_view.b_id').count() === 0);
  await reader.load();
  check('reader does not see removed relations, own one stays', await reader.lines('rel_a.b_id').count() === 0 && await reader.lines('rel_view.b_id').count() === 0 && await reader.lines('rel_a.other_id').count() === 1);

  check('no page errors', !errors.length, errors.join(' | '));
  await browser.close();
  console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.log('FAIL ', e); process.exit(1); });
