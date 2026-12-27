// Labels of referenced rows in SQL console result with more different values than one query of labels (500).
// node ui-console-labels.js <mariadb|mysql|postgres>
const {chromium} = require('playwright');
const OUT = process.env.SHOTS || '/pw/shots';
const engine = process.argv[2] || 'mariadb';
const DSN = {mariadb: 'mysql://mariadb', mysql: 'mysql://mysql:3306', postgres: 'postgresql://postgres:5432/shop'}[engine];
const DATABASE = engine === 'postgres' ? 'public' : 'shop';
const ROWS = 1200;

let failures = 0;
const check = (name, ok, info = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  -- ' + String(info).slice(0, 500) : ''}`);
};

(async () => {
  const connection = {id: `ui-console-labels-${engine}`, dsn: DSN, username: 'flase', displayName: 'Labels test', changeConfirmationRequired: false};
  const user = await (await fetch('http://localhost:3001/api/login', {method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({userData: {username: 'flase', password: 'flase'}, connectionData: connection})})).json();
  const browser = await chromium.launch();
  const page = await (await browser.newContext({viewport: {width: 1500, height: 900}})).newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('http://localhost:3000');
  await page.evaluate(([connection, user]) => {
    localStorage.clear();
    localStorage.setItem('connections', JSON.stringify([connection]));
    localStorage.setItem('established_connections', JSON.stringify({[connection.id]: {user, connection}}));
    localStorage.setItem('open-connections', JSON.stringify([connection.id]));
  }, [connection, user]);
  await page.reload();
  await page.waitForTimeout(1500);
  await page.locator('button[title="Load database list"]').first().dispatchEvent('mousedown');
  await page.waitForTimeout(1000);
  await page.locator('.vertical-slider-label', {hasText: new RegExp(`^${DATABASE}$`)}).first().click();
  await page.waitForTimeout(1500);
  await page.locator(`.table-list-filter button[title="SQL console for ${DATABASE}"]`).dispatchEvent('mousedown');
  await page.waitForTimeout(1500);

  const consoleTab = () => page.locator('.cmp-sql-console:visible');
  const type = (text) => page.evaluate((text) => {
    const editor = window.monaco.editor.getEditors().find((item) => item.getContainerDomNode().closest('.cmp-sql-console') && item.getContainerDomNode().offsetParent);
    editor.setValue(text);
    editor.focus();
  }, text);
  const waitIdle = async () => { await page.waitForTimeout(300); for (let i = 0; i < 200 && await consoleTab().getByRole('button', {name: 'Cancel'}).count(); i++) await page.waitForTimeout(100); await page.waitForTimeout(500); };
  const run = async (text) => { await type(text); await page.keyboard.press('Control+Shift+Enter'); await waitIdle(); };
  const rows = () => page.locator('.console-result-grid:visible .data-table-row');

  const values = (make) => Array.from({length: ROWS}, (_, index) => make(index + 1)).join(', ');
  await run([
    'DROP TABLE IF EXISTS label_child;',
    'DROP TABLE IF EXISTS label_parent;',
    'CREATE TABLE label_parent (id INT PRIMARY KEY, email VARCHAR(100) NOT NULL);',
    'CREATE TABLE label_child (id INT PRIMARY KEY, parent_id INT NOT NULL, FOREIGN KEY (parent_id) REFERENCES label_parent (id));',
    `INSERT INTO label_parent (id, email) VALUES ${values((id) => `(${id}, 'user${id}@example.com')`)};`,
    `INSERT INTO label_child (id, parent_id) VALUES ${values((id) => `(${id}, ${id})`)};`,
  ].join('\n'));
  // structure of the new tables is known after reload of the table list
  await page.reload();
  await consoleTab().waitFor();
  await page.waitForTimeout(2000);

  await run('SELECT id, parent_id FROM label_child ORDER BY id;');
  await page.waitForTimeout(2000);
  const labelOf = async (row) => rows().nth(row).locator('.data-table-cell').nth(1).locator('.dtc-label').innerText().catch(() => '');
  check('label of first row', await labelOf(0) === 'user1@example.com', await labelOf(0));

  // last rows of the result - their values are after the first 500 different values
  const box = await page.locator('.console-result-grid:visible .data-table-content').first().boundingBox();
  await page.mouse.move(box.x + 100, box.y + 60);
  // big steps (fast wheel) past the end - last rows stay shown
  for (let i = 0; i < 40; i++) { await page.mouse.wheel(0, 1000); await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve))); }
  await page.waitForTimeout(1000);
  const last = rows().last();
  const id = await last.locator('.data-table-cell').nth(0).innerText();
  const label = await last.locator('.data-table-cell').nth(1).locator('.dtc-label').innerText().catch(() => '');
  check('scrolled to last rows, not past them', id === '1000', id);
  check('label of far row (after 500 values)', label === `user${id}@example.com`, `${id}: ${label}`);
  await page.screenshot({path: `${OUT}/console-labels-${engine}.png`});

  await run('DROP TABLE label_child;\nDROP TABLE label_parent;');
  check('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
  console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
  process.exit(failures ? 1 : 0);
})();
