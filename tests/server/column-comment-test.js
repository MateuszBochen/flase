// comments of columns in list of tables (ER diagram, query builder), also of views: node column-comment-test.js <baseUrl>
const WebSocket = require('ws');
const BASE = process.argv[2] || 'http://php_flase:3001';

let failures = 0;
const check = (name, ok, info = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  -- ' + String(info).slice(0, 400) : ''}`);
};
const TEXT = "Kwota zamówienia 订单金额 'x'";
const QUOTED = TEXT.replace(/'/g, "''");
const DROP_MY = ['DROP VIEW IF EXISTS cc_view', 'DROP TABLE IF EXISTS cc_orders'];
const DROP_PG = ['DROP MATERIALIZED VIEW IF EXISTS cc_mat', 'DROP VIEW IF EXISTS cc_view', 'DROP TABLE IF EXISTS cc_orders'];
const MY = [...DROP_MY, `CREATE TABLE cc_orders (id INT PRIMARY KEY, ord_amt INT COMMENT '${QUOTED}')`, 'CREATE VIEW cc_view AS SELECT id, ord_amt FROM cc_orders'];
const PG = [...DROP_PG, 'CREATE TABLE cc_orders (id INT PRIMARY KEY, ord_amt INT)', 'CREATE VIEW cc_view AS SELECT * FROM cc_orders', 'CREATE MATERIALIZED VIEW cc_mat AS SELECT * FROM cc_orders',
  ...['cc_orders', 'cc_view', 'cc_mat'].map((name) => `COMMENT ON COLUMN ${name}.ord_amt IS '${QUOTED}'`)];

const run = async (label, dsn, database, create, drop, relations) => {
  const connection = {id: `cc-${label}`, dsn, username: 'flase', displayName: label, changeConfirmationRequired: false};
  const user = await (await fetch(`${BASE}/api/login`, {method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({userData: {username: 'flase', password: 'flase'}, connectionData: connection})})).json();
  const ws = new WebSocket(`${BASE.replace('http', 'ws')}/ws/${user.token}`);
  const messages = [];
  ws.on('message', (m) => messages.push(JSON.parse(m)));
  await new Promise((resolve) => ws.on('open', resolve));
  const send = (command, payload) => ws.send(JSON.stringify({connectionData: {user, connection}, command, payload}));
  const until = async (find) => {
    for (let i = 0; i < 300; i++) {
      const found = messages.find(find);
      if (found) return found;
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
    return null;
  };
  const execute = async (tabId, statements) => {
    send('EXECUTE_STATEMENTS', {tabId, database, statements});
    await until((m) => m.message === 'EXECUTION_FINISHED' && m.payload.tabId === tabId);
    return messages.filter((m) => m.message === 'STATEMENT_FINISHED' && m.payload.tabId === tabId && m.payload.error).map((m) => m.payload.error).join();
  };
  const error = await execute('create', create);
  check(`${label}: test tables created`, !error, error);
  send('RELOAD_TABLES_LIST', {name: database});
  for (const relation of relations) {
    const table = (await until((m) => m.payload?.tableName === relation && m.payload.preload === false))?.payload;
    const comments = JSON.stringify(table?.columns.map((column) => column.comment ?? null));
    check(`${label}: comment of column of ${relation}, none of the other`, comments === JSON.stringify([null, TEXT]), comments);
    const view = relation === 'cc_mat' ? 'materialized' : relation === 'cc_view' ? 'view' : undefined;
    const kinds = messages.filter((m) => m.payload?.tableName === relation).map((m) => m.payload.view);
    check(`${label}: ${relation} is ${view || 'table'} in short and full list`, kinds.length === 2 && kinds.every((kind) => kind === view), kinds.join());
  }
  await execute('drop', drop);
  ws.close();
};

(async () => {
  await run('mysql', 'mysql://mysql', 'shop', MY, DROP_MY, ['cc_orders', 'cc_view']);
  await run('mariadb', 'mysql://mariadb', 'shop', MY, DROP_MY, ['cc_orders', 'cc_view']);
  await run('postgres', 'postgresql://postgres:5432/shop', 'public', PG, DROP_PG, ['cc_orders', 'cc_view', 'cc_mat']);
  console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
  process.exit(failures ? 1 : 0);
})();
