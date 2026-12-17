// Editing of results in SQL console: change, delete, preview, switching of results, discard, confirmation, read only.
// node ui-console-edit.js <mariadb|mysql|postgres>
const {chromium} = require('playwright');
const OUT = process.env.SHOTS || '/pw/shots';
const engine = process.argv[2] || 'mariadb';
const DSN = {mariadb: 'mysql://mariadb', mysql: 'mysql://mysql:3306', postgres: 'postgresql://postgres:5432/shop'}[engine];
const DATABASE = engine === 'postgres' ? 'public' : 'shop';

let failures = 0;
const check = (name, ok, info = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  -- ' + String(info).slice(0, 500) : ''}`);
};

(async () => {
  const connection = {id: `ui-console-edit-${engine}`, dsn: DSN, username: 'flase', displayName: 'Edit test', changeConfirmationRequired: false};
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
  const waitIdle = async () => { await page.waitForTimeout(300); for (let i = 0; i < 100 && await consoleTab().getByRole('button', {name: 'Cancel'}).count(); i++) await page.waitForTimeout(100); await page.waitForTimeout(500); };
  const run = async (text) => { await type(text); await page.keyboard.press('Control+Shift+Enter'); await waitIdle(); };
  const tab = (name) => consoleTab().getByRole('tab', {name});
  const rows = () => page.locator('.console-result-grid:visible .data-table-row');
  const cell = (row, column) => rows().nth(row).locator('.data-table-cell').nth(column);
  const pending = () => page.locator('.console-result-grid:visible .pending-count');
  const edit = async (row, column, value) => {
    await cell(row, column).dblclick();
    await page.locator('.cell-editor-input:visible').fill(value);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(200);
  };
  const hold = async (name) => {
    const box = await page.getByRole('button', {name}).boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(2500);
    await page.mouse.up();
    await page.waitForTimeout(300);
  };
  const toasts = async () => (await page.locator('[role="status"]').allInnerTexts()).join(' | ');

  const both = 'SELECT id, name FROM edit_test ORDER BY id;\nSELECT id, email FROM customers ORDER BY id LIMIT 3;';
  await run(both);
  await tab(/^Result 1/).click();
  await edit(0, 1, "O'Brien");
  check('change is pending', await pending().innerText() === '1 pending');
  await tab(/^Result 2/).click();
  await page.waitForTimeout(300);
  check('only active result is shown', await rows().count() === 3 && (await cell(0, 1).innerText()).includes('@') && await pending().count() === 0);
  await tab(/^Messages/).click();
  check('result with changes is marked', /•/.test(await tab(/^Result 1/).innerText()) && !/•/.test(await tab(/^Result 2/).innerText()));
  await tab(/^Result 1/).click();
  check('change survives switching of results', await pending().innerText() === '1 pending' && (await cell(0, 1).innerText()) === "O'Brien");

  await page.getByRole('button', {name: 'Preview SQL'}).click();
  await page.locator('.cmp-sql-preview').waitFor();
  const preview = await page.locator('.cmp-sql-preview').innerText();
  check('preview of UPDATE by primary key', /^UPDATE .*edit_test.* SET .*name.* = 'O(''|\\')Brien' WHERE .*id.* = '?1'?( LIMIT 1)?;$/.test(preview), preview);
  await page.screenshot({path: `${OUT}/console-edit-${engine}.png`});
  await page.getByRole('button', {name: 'Close'}).click();

  // next run asks, cancel keeps changes
  await page.evaluate(() => window.monaco.editor.getEditors().find((item) => item.getContainerDomNode().closest('.cmp-sql-console')).focus());
  await page.keyboard.press('Control+Shift+Enter');
  await page.getByText('were not submitted').waitFor({timeout: 5000});
  await page.getByRole('button', {name: 'Cancel'}).click();
  await page.waitForTimeout(300);
  check('cancelled run keeps changes', await pending().innerText() === '1 pending');

  await cell(1, 0).click();
  await page.keyboard.press('Control+s');
  await page.waitForTimeout(1000);
  check('saved by Ctrl+S', await pending().count() === 0 && (await cell(0, 1).innerText()) === "O'Brien", await toasts());
  await tab(/^Result 2/).click();
  await tab(/^Result 1/).click();
  check('saved value stays after switching', (await cell(0, 1).innerText()) === "O'Brien");

  // menu: no insert
  await cell(1, 1).click({button: 'right'});
  const items = await page.getByRole('menuitem').allInnerTexts();
  check('menu edits and deletes, does not insert', items.some((i) => /Edit row/.test(i)) && items.some((i) => /Delete row/.test(i)) && !items.some((i) => /Clone row|Add row/.test(i)), items.join());
  await page.keyboard.press('Escape');
  await page.mouse.click(5, 895);

  // delete
  await cell(2, 0).click();
  await page.keyboard.press('Delete');
  await page.waitForTimeout(200);
  await page.getByRole('button', {name: 'Submit', exact: true}).click();
  await page.waitForTimeout(1000);
  check('deleted row is gone', await rows().count() === 2, await toasts());
  await run('SELECT id, name FROM edit_test ORDER BY id;');
  check('changes are in database', await rows().count() === 2 && (await cell(0, 1).innerText()) === "O'Brien", await rows().allInnerTexts());

  // discard
  await edit(0, 1, 'lost');
  await type('SELECT id, name FROM edit_test ORDER BY id DESC;');
  await page.keyboard.press('Control+Shift+Enter');
  await page.getByText('were not submitted').waitFor({timeout: 5000});
  await hold('Hold to discard and run');
  await waitIdle();
  check('confirmed run discards changes', await pending().count() === 0 && await cell(0, 0).innerText() === '2' && (await cell(1, 1).innerText()) === "O'Brien", await rows().allInnerTexts());

  // read only results
  await run('SELECT name FROM edit_test;');
  check('without primary key read only with reason', /primary key/.test(await page.locator('.console-result-grid:visible .pending-bar.read-only').getAttribute('title')));
  await cell(0, 0).dblclick();
  check('read only result has no editor', await page.locator('.cell-editor-input').count() === 0);

  // settings of connection
  const reloadWith = async (settings) => {
    await page.evaluate(([id, settings]) => {
      localStorage.setItem('connections', JSON.stringify(JSON.parse(localStorage.getItem('connections')).map((item) => ({...item, ...settings}))));
      const established = JSON.parse(localStorage.getItem('established_connections'));
      Object.assign(established[id].connection, settings);
      localStorage.setItem('established_connections', JSON.stringify(established));
    }, [connection.id, settings]);
    await page.reload();
    await consoleTab().waitFor();
    await page.waitForTimeout(2000);
    await run('SELECT id, name FROM edit_test ORDER BY id;');
  };
  await reloadWith({changeConfirmationRequired: true});
  await edit(0, 1, 'confirmed');
  await page.getByRole('button', {name: 'Submit', exact: true}).click();
  await page.locator('.cmp-sql-preview').waitFor();
  check('confirmation shows SQL before save', await page.getByText('Confirm changes').count() === 1 && await pending().innerText() === '1 pending');
  await page.getByRole('button', {name: 'Execute'}).click();
  await page.waitForTimeout(1000);
  check('confirmed change is saved', await pending().count() === 0 && (await cell(0, 1).innerText()) === 'confirmed', await toasts());

  await reloadWith({readOnly: true});
  check('read only connection: value is in database', (await cell(0, 1).innerText()) === 'confirmed');
  await cell(0, 1).dblclick();
  check('read only connection: no editor', await page.locator('.cell-editor-input').count() === 0);

  check('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
  console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
  process.exit(failures ? 1 : 0);
})();
