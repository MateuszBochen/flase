// shared virtual relations - who sees and who changes them: node relation-test.js <baseUrl>
// users rel_reader (SELECT), rel_table (structure of rel_a), rel_role (the same by role) are created by run.sh
const WebSocket = require('ws');
const BASE = process.argv[2] || 'http://php_flase:3001';

let failures = 0;
const check = (name, ok, info = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !info ? '' : '  -- ' + String(info).slice(0, 400)}`);
};

const login = async (dsn, username, password, readOnly = false) => {
  const connection = {id: `rel-${username}`, dsn, username, displayName: username, changeConfirmationRequired: false, readOnly};
  const user = await (await fetch(`${BASE}/api/login`, {method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({userData: {username, password}, connectionData: connection})})).json();
  if (!user.token) throw new Error(`${username}: ${user.error}`);
  const ws = new WebSocket(`${BASE.replace('http', 'ws')}/ws/${user.token}`);
  const waiting = new Map();
  ws.on('message', (raw) => {
    const message = JSON.parse(raw);
    waiting.get(message.payload?.tabId)?.(message);
  });
  await new Promise((resolve) => ws.on('open', resolve));
  let count = 0;
  const ask = (command, payload) => new Promise((resolve, reject) => {
    const tabId = `t${++count}`;
    const timer = setTimeout(() => reject(new Error(`${command}: no answer`)), 10000);
    waiting.set(tabId, (message) => { clearTimeout(timer); resolve(message.payload); });
    ws.send(JSON.stringify({connectionData: {user, connection}, command, payload: {...payload, tabId}}));
  });
  return {ask, close: () => ws.close()};
};

const run = async (label, dsn, database) => {
  const admin = await login(dsn, 'flase', 'flase');
  const reader = await login(dsn, 'rel_reader', 'relpass');
  const table = await login(dsn, 'rel_table', 'relpass');
  const role = await login(dsn, 'rel_role', 'relpass');
  const readOnly = await login(dsn, 'flase', 'flase', true);
  const list = (user) => user.ask('GET_RELATIONS', {database});
  const save = (user, relation) => user.ask('SAVE_RELATION', {database, relation});
  const remove = (user, id) => user.ask('DELETE_RELATION', {database, id});
  const own = (answer) => (answer.relations || []).filter((item) => item.from.startsWith('rel_'));
  const refused = (answer) => /only by user who can change its structure/.test(answer.error || '');
  // rest of interrupted run
  for (const item of own(await list(admin))) await remove(admin, item.id);

  const start = await list(admin);
  check(`${label}: sharing is enabled`, start.enabled === true, JSON.stringify(start));
  check(`${label}: administrator changes tables and views`, ['rel_a', 'rel_b', 'rel_view'].every((name) => start.editable.includes(name)), start.editable);
  check(`${label}: reader changes nothing`, (await list(reader)).editable.length === 0);
  const tableAnswer = await list(table);
  check(`${label}: right to one table`, tableAnswer.editable.join() === 'rel_a', tableAnswer.editable);
  const roleAnswer = await list(role);
  check(`${label}: right from role`, roleAnswer.editable.join() === 'rel_a', roleAnswer.editable);
  check(`${label}: read only connection changes nothing`, (await list(readOnly)).editable.length === 0);

  const first = {id: `${label}-1`, from: 'rel_a', to: 'rel_b', columns: [{from: 'b_id', to: 'id'}, {from: 'b_code', to: 'code'}], name: 'main'};
  const saved = await save(table, first);
  check(`${label}: saved by user of the table`, JSON.stringify(own(saved)) === JSON.stringify([first]), JSON.stringify(saved));
  check(`${label}: reader sees it`, JSON.stringify(own(await list(reader))) === JSON.stringify([first]));
  check(`${label}: reader cannot change or remove it`, refused(await save(reader, {...first, name: 'x'})) && refused(await remove(reader, first.id)));
  const view = {id: `${label}-2`, from: 'rel_view', to: 'rel_b', columns: [{from: 'b_id', to: 'id'}]};
  check(`${label}: other source table is refused`, refused(await save(table, view)));
  check(`${label}: relation of view`, own(await save(admin, view)).length === 2);
  // relation of other table cannot be taken over by its id
  check(`${label}: foreign id is refused`, refused(await save(table, {...first, id: view.id})));
  check(`${label}: read only connection cannot save`, /read only/.test((await save(readOnly, first)).error || ''));
  check(`${label}: missing table is refused`, /does not exist/.test((await save(admin, {...first, id: 'n', to: 'rel_missing'})).error || ''));
  check(`${label}: changed by user with role`, own(await save(role, {...first, name: 'renamed'})).find((item) => item.id === first.id)?.name === 'renamed');
  // MySQL hides tables without privileges (rel_view), in PostgreSQL names of all tables are public
  const seen = own(await list(table)).map((item) => item.id).join();
  check(`${label}: relation of invisible table is hidden`, seen === (label === 'postgres' ? `${first.id},${view.id}` : first.id), seen);

  await Promise.all(Array.from({length: 10}, (item, index) => save(index % 2 ? admin : role, {...first, id: `${label}-p${index}`, name: `p${index}`})));
  check(`${label}: saved at the same time by two users`, own(await list(admin)).length === 12);
  for (const item of own(await list(admin))) await remove(admin, item.id);
  check(`${label}: removed`, own(await list(reader)).length === 0);
  [admin, reader, table, role, readOnly].forEach((user) => user.close());
};

(async () => {
  await run('mysql', 'mysql://mysql:3306', 'shop');
  await run('mariadb', 'mariadb://mariadb:3306', 'shop');
  await run('postgres', 'postgresql://postgres:5432/shop', 'public');
  console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.log('FAIL ', e); process.exit(1); });
