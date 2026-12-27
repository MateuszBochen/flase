// List of connections changed in more browser tabs of Flase: nothing is lost, changes show in the other one. node ui-multi-connections.js
const {chromium} = require('playwright');
const OUT = process.env.SHOTS || '/pw/shots';
const API = 'http://localhost:3001';

let failures = 0;
const check = (name, ok, info = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  -- ' + String(info).slice(0, 500) : ''}`);
};

(async () => {
  const make = (id, displayName) => ({id, displayName, dsn: 'mysql://mariadb', username: 'flase', changeConfirmationRequired: false, color: '#d9534f'});
  const one = make('multi-one', 'Conn one');
  const two = make('multi-two', 'Conn two');
  const user = await (await fetch(`${API}/api/login`, {method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({userData: {username: 'flase', password: 'flase'}, connectionData: two})})).json();
  const browser = await chromium.launch();
  const context = await browser.newContext({viewport: {width: 1400, height: 900}});
  const errors = [];
  context.on('page', (page) => page.on('pageerror', (e) => errors.push(e.message)));
  const first = await context.newPage();
  await first.goto('http://localhost:3000/robots.txt');
  await first.evaluate(([one, two, user]) => {
    localStorage.setItem('connections', JSON.stringify([one, two]));
    localStorage.setItem('established_connections', JSON.stringify({[two.id]: {user, connection: two}}));
  }, [one, two, user]);
  await first.goto('http://localhost:3000');
  const second = await context.newPage();
  await second.goto('http://localhost:3000');
  await second.waitForTimeout(1500);

  const names = () => first.evaluate(() => JSON.parse(localStorage.getItem('connections')).map((item) => item.displayName).join());
  const shown = (page, name) => page.locator('.vertical-slider-label', {hasText: new RegExp(`^${name}$`)}).count();
  const popup = (page) => page.locator('.popup-content');
  const openSettings = async (page, name) => {
    const item = page.locator('.vertical-slider-item', {has: page.locator('.vertical-slider-label', {hasText: new RegExp(`^${name}$`)})}).first();
    const icon = item.locator('[title^="Connection settings"]').first();
    // click on open connection would close it
    if (!await icon.isVisible()) await item.locator('.vertical-slider-label').first().click();
    await icon.click();
    await popup(page).locator('.cmp-new-connection').waitFor();
  };
  const fieldOf = (root, label) => root.locator('label.field', {has: root.page().locator('span', {hasText: new RegExp(`^${label}`)})}).locator('input');

  // --- added in first (form opened by second icon of main menu), then other one renamed in second
  await first.locator('.buttons-bar svg').nth(1).click();
  const form = first.locator('.cmp-new-connection:visible').first();
  await form.waitFor();
  await fieldOf(form, 'Host').fill('mariadb');
  await fieldOf(form, 'User').fill('flase');
  await fieldOf(form, 'Name').fill('Conn three');
  await form.getByRole('button', {name: 'Save', exact: true}).click();
  await second.waitForTimeout(600);
  check('connection added in first', await names() === 'Conn one,Conn two,Conn three' && await shown(first, 'Conn three') === 1, await names());
  check('added connection shown in second', await shown(second, 'Conn three') === 1);

  await openSettings(second, 'Conn one');
  await fieldOf(popup(second), 'Name').fill('Conn renamed');
  await popup(second).getByRole('button', {name: 'Save', exact: true}).click();
  await second.waitForTimeout(600);
  check('change in second keeps connection added in first', await names() === 'Conn renamed,Conn two,Conn three', await names());
  check('new name shown in first', await shown(first, 'Conn renamed') === 1 && await shown(first, 'Conn one') === 0);

  // --- logged in connection deleted in first: second closes it and does not bring it back
  await openSettings(first, 'Conn two');
  // button must be held
  await popup(first).getByRole('button', {name: 'Hold to delete connection'}).click({delay: 3000});
  await second.waitForTimeout(1000);
  check('deleted connection disappears in both', await names() === 'Conn renamed,Conn three' && await shown(first, 'Conn two') === 0 && await shown(second, 'Conn two') === 0, await names());
  check('its login is removed', await first.evaluate(() => localStorage.getItem('established_connections')) === '{}');
  await openSettings(second, 'Conn renamed');
  await fieldOf(popup(second), 'Name').fill('Conn last');
  await popup(second).getByRole('button', {name: 'Save', exact: true}).click();
  await second.waitForTimeout(500);
  check('later change does not bring deleted connection back', await names() === 'Conn last,Conn three', await names());
  await second.screenshot({path: `${OUT}/multi-connections-01.png`});

  check('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
  console.log(`\n${failures ? failures + ' FAILED' : 'ALL PASSED'}`);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.log(`FAIL  ${e.message}`); process.exit(1); });
