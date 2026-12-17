// SQL console, cancel, processlist: node console-test.js
const WebSocket = require('ws');
const BASE = 'http://php_flase:3001';
let failures = 0;
const check = (name, ok, info = '') => { if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  -- ' + info : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  for (const dsn of ['mysql://mariadb', 'mysql://mysql']) {
    console.log(`\n=== ${dsn}`);
    const connection = {id: 'c-' + dsn, dsn, username: 'flase', displayName: dsn, changeConfirmationRequired: false};
    const user = await (await fetch(`${BASE}/api/login`, {method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({userData: {username: 'flase', password: 'flase'}, connectionData: connection})})).json();
    const ws = new WebSocket(`ws://php_flase:3001/ws/${user.token}`);
    const messages = [];
    ws.on('message', (m) => messages.push(JSON.parse(m)));
    await new Promise((r) => ws.on('open', r));
    const send = (command, payload) => ws.send(JSON.stringify({connectionData: {user, connection}, command, payload}));
    let seq = 0;
    const waitFor = async (fn, ms = 15000) => { const start = Date.now(); while (Date.now() - start < ms) { const v = fn(); if (v) return v; await sleep(30); } return fn(); };

    const execute = async (statements, extra = {}) => {
      const tabId = 'con' + (++seq) + Math.random();
      send('EXECUTE_STATEMENTS', {tabId, database: null, statements, ...extra});
      const done = await waitFor(() => messages.find((m) => m.payload?.tabId === tabId && m.message === 'EXECUTION_FINISHED'));
      const finished = messages.filter((m) => m.payload?.tabId === tabId && m.message === 'STATEMENT_FINISHED').map((m) => m.payload);
      const rowsOf = (i) => messages.filter((m) => m.payload?.tabId === `${tabId}:${i}` && m.message === 'SELECT_RECORDS').flatMap((m) => m.payload.rows);
      const columnsOf = (i) => messages.find((m) => m.payload?.tabId === `${tabId}:${i}` && m.message === 'SINGLE_SELECT_COLUMN')?.payload;
      return {tabId, done: done?.payload, finished, rowsOf, columnsOf};
    };

    // --- one session for all statements
    let r = await execute([
      'SELECT DATABASE() AS db',
      'USE shop',
      'SELECT COUNT(*) AS n FROM customers',
      'SET @x = 5',
      'SELECT @x + 1 AS y',
      'CREATE TEMPORARY TABLE tmp_console (a INT)',
      'INSERT INTO tmp_console VALUES (1), (2), (3)',
      'UPDATE tmp_console SET a = a + 1 WHERE a < 3',
      'SELECT * FROM tmp_console ORDER BY a',
    ]);
    check('all executed', r.done?.executed === 9 && r.done.failed === 0, JSON.stringify(r.done));
    check('no database at start', r.rowsOf(0)[0]?.db === null, JSON.stringify(r.rowsOf(0)));
    check('USE changes database for next statements', String(r.rowsOf(2)[0]?.n) === '200');
    check('session variable kept', String(r.rowsOf(4)[0]?.y) === '6');
    const insert = r.finished[6].result;
    const update = r.finished[7].result;
    check('insert result', insert.kind === 'ok' && insert.affectedRows === 3, JSON.stringify(insert));
    check('update result', update.kind === 'ok' && update.affectedRows === 2 && update.changedRows === 2, JSON.stringify(update));
    check('rows result', r.finished[8].result.kind === 'rows' && r.rowsOf(8).map((x) => x.a).join() === '2,3,3', JSON.stringify(r.rowsOf(8)));
    check('result of temporary table read only', r.columnsOf(8)?.editable === null && /temporary/.test(r.columnsOf(8)?.readOnlyReason), JSON.stringify(r.columnsOf(8)?.readOnlyReason));

    // --- editable results: one table with its primary key
    r = await execute(['USE shop', 'SELECT name, id AS temp FROM edit_test', 'SELECT name FROM edit_test', 'SELECT * FROM edit_nopk',
      'SELECT o.id, c.id FROM orders o JOIN customers c ON c.id = o.customer_id LIMIT 1', 'SELECT id, COUNT(*) FROM edit_test GROUP BY id', 'SELECT id, UPPER(name) AS u FROM edit_test']);
    check('result with primary key is editable', JSON.stringify(r.columnsOf(1)?.editable) === JSON.stringify({table: {databaseName: 'shop', name: 'edit_test'}, primaryKey: ['temp']}), JSON.stringify(r.columnsOf(1)?.editable));
    const reasons = [2, 3, 4, 5].map((i) => r.columnsOf(i)?.editable === null && r.columnsOf(i).readOnlyReason);
    check('other results are read only with reason', /primary key column/.test(reasons[0]) && /no primary key/.test(reasons[1]) && /JOIN/.test(reasons[2]) && /Grouped/.test(reasons[3]), JSON.stringify(reasons));
    check('expression is not editable', !!r.columnsOf(6)?.editable && r.columnsOf(6).columns.map((c) => !!c.editable).pop() === false);
    // table hidden by temporary one
    r = await execute(['USE shop', 'CREATE TEMPORARY TABLE edit_test (id INT PRIMARY KEY, name VARCHAR(10))', "INSERT INTO edit_test VALUES (1, 'tmp')", 'SELECT * FROM edit_test']);
    check('temporary table hiding other one is not editable', r.columnsOf(3)?.editable === null && r.rowsOf(3)[0]?.name === 'tmp', JSON.stringify(r.columnsOf(3)?.readOnlyReason));
    check('durations', r.finished.every((f) => typeof f.durationMs === 'number'));

    // --- max rows
    r = await execute(['SELECT * FROM shop.orders'], {maxRows: 10});
    check('max rows: 10 sent, 500 read, truncated', r.rowsOf(0).length === 10 && r.finished[0].result.rows === 500 && r.finished[0].result.truncated === true, JSON.stringify(r.finished[0].result));
    check('columns with metadata (FK)', r.columnsOf(0)?.columns.find((c) => c.name === 'customer_id')?.reference?.table.name === 'customers');
    // LIMIT of query above max rows of console - all asked rows are shown
    r = await execute(['SELECT * FROM shop.orders ORDER BY id LIMIT 50'], {maxRows: 10});
    check('LIMIT above max rows: all asked rows shown', r.rowsOf(0).length === 50 && r.finished[0].result.truncated === false && r.finished[0].result.shownRows === 50, JSON.stringify(r.finished[0].result));
    r = await execute(['SELECT * FROM shop.orders ORDER BY id LIMIT 10, 30', 'SELECT * FROM shop.orders ORDER BY id LIMIT 40 OFFSET 5',
      'SELECT id FROM shop.orders UNION ALL SELECT id FROM shop.orders LIMIT 25', 'SELECT * FROM (SELECT * FROM shop.orders LIMIT 300) x'], {maxRows: 10});
    check('LIMIT offset, n / LIMIT n OFFSET m / LIMIT of UNION', r.rowsOf(0).length === 30 && r.rowsOf(1).length === 40 && r.rowsOf(2).length === 25,
      [0, 1, 2].map((i) => r.rowsOf(i).length).join());
    check('LIMIT of sub query does not count', r.rowsOf(3).length === 10 && r.finished[3].result.truncated === true && r.finished[3].result.shownRows === 10, JSON.stringify(r.finished[3].result));
    r = await execute(['SELECT a.id FROM shop.orders a CROSS JOIN shop.orders b LIMIT 150000'], {maxRows: 10});
    check('LIMIT is capped by maximum of console', r.rowsOf(0).length === 100000 && r.finished[0].result.rows === 150000 && r.finished[0].result.shownRows === 100000, JSON.stringify(r.finished[0].result));

    // --- rows come in batches, all of them and in order
    r = await execute(['SELECT a.id * 1000 + b.id AS n FROM shop.orders a CROSS JOIN shop.orders b ORDER BY a.id, b.id LIMIT 5000'], {maxRows: 5000});
    const batches = messages.filter((m) => m.payload?.tabId === `${r.tabId}:0` && m.message === 'SELECT_RECORDS').map((m) => m.payload.rows.length);
    const numbers = r.rowsOf(0).map((x) => Number(x.n));
    check('rows in batches', numbers.length === 5000 && batches.length > 1 && batches.every((size) => size > 0 && size <= 200), `${numbers.length} rows, batches ${batches.join(',')}`);
    check('batched rows in order', numbers.every((n, i) => i === 0 || n > numbers[i - 1]));
    const rowsBeforeFinished = messages.findIndex((m) => m.payload?.tabId === `${r.tabId}:0` && m.message === 'QUERY_FINISHED')
      > messages.findLastIndex((m) => m.payload?.tabId === `${r.tabId}:0` && m.message === 'SELECT_RECORDS');
    check('all rows before QUERY_FINISHED', rowsBeforeFinished);

    // --- errors
    r = await execute(['SELECT 1 AS a', 'SELEC 2', 'SELECT 3 AS c']);
    check('stop on error', r.done.executed === 1 && r.done.failed === 1 && r.done.skipped === 1 && /syntax/.test(r.finished[1].error), JSON.stringify(r.done));
    r = await execute(['SELECT 1 AS a', 'SELEC 2', 'SELECT 3 AS c'], {stopOnError: false});
    check('continue on error', r.done.executed === 2 && r.done.failed === 1 && String(r.rowsOf(2)[0]?.c) === '3', JSON.stringify(r.done));
    r = await execute(['SHOW TABLES FROM shop', 'DESCRIBE shop.orders', 'EXPLAIN SELECT * FROM shop.orders WHERE id = 5']);
    check('SHOW / DESCRIBE / EXPLAIN return rows', r.done.executed === 3 && r.rowsOf(0).length >= 10 && r.rowsOf(1).length >= 4 && r.rowsOf(2).length >= 1, `${r.rowsOf(0).length} ${r.rowsOf(1).length} ${JSON.stringify(r.rowsOf(2)[0])}`);

    // --- cancel console query
    let tabId = 'cancel' + Math.random();
    let started = Date.now();
    send('EXECUTE_STATEMENTS', {tabId, database: null, statements: ['SELECT o.id, BENCHMARK(20000000, MD5(o.id)) AS b FROM shop.orders o', 'SELECT 2 AS after_cancel']});
    await sleep(800);
    send('CANCEL_QUERY', {tabId});
    let cancelled = await waitFor(() => messages.find((m) => m.payload?.tabId === tabId && m.message === 'QUERY_CANCELLED'));
    let done = await waitFor(() => messages.find((m) => m.payload?.tabId === tabId && m.message === 'EXECUTION_FINISHED'));
    let first = messages.find((m) => m.payload?.tabId === tabId && m.message === 'STATEMENT_FINISHED');
    check('console query cancelled', cancelled?.payload.cancelled === true && Date.now() - started < 5000 && /interrupted/i.test(first?.payload.error || '') && done.payload.skipped === 1,
      `${Date.now() - started}ms ${first?.payload.error}`);
    // identical command within 500 ms is skipped as duplicate
    await sleep(600);
    send('CANCEL_QUERY', {tabId});
    cancelled = await waitFor(() => messages.filter((m) => m.payload?.tabId === tabId && m.message === 'QUERY_CANCELLED')[1]);
    check('cancel when nothing runs', cancelled?.payload.cancelled === false);

    // --- cancel data grid query
    tabId = 'grid' + Math.random();
    started = Date.now();
    send('SEND_SELECT_QUERY', {query: 'SELECT o.*, BENCHMARK(20000000, MD5(o.id)) AS b FROM orders o', database: {name: 'shop'}, tabId});
    await sleep(800);
    send('CANCEL_QUERY', {tabId});
    const gridError = await waitFor(() => messages.find((m) => m.payload?.tabId === tabId && m.message === 'QUERY_ERROR'));
    check('data grid query cancelled', /interrupted/i.test(gridError?.payload.error || '') && Date.now() - started < 5000, `${Date.now() - started}ms ${gridError?.payload.error}`);

    // --- processlist and kill
    tabId = 'long' + Math.random();
    send('EXECUTE_STATEMENTS', {tabId, database: null, statements: ['SELECT SLEEP(30) AS s']});
    await sleep(800);
    const listTab = 'pl' + Math.random();
    send('GET_PROCESSLIST', {tabId: listTab});
    const list = (await waitFor(() => messages.find((m) => m.payload?.tabId === listTab && m.message === 'PROCESSLIST')))?.payload.processes || [];
    const sleeping = list.find((p) => (p.info || '').includes('SLEEP(30)'));
    check('processlist shows running query', !!sleeping && sleeping.own === true && sleeping.user === 'flase' && list.length >= 2, JSON.stringify(sleeping));
    started = Date.now();
    send('KILL_PROCESS', {tabId: listTab, id: sleeping?.id, connection: false});
    const killed = await waitFor(() => messages.find((m) => m.payload?.tabId === listTab && m.message === 'PROCESS_KILLED'));
    done = await waitFor(() => messages.find((m) => m.payload?.tabId === tabId && m.message === 'EXECUTION_FINISHED'), 8000);
    check('kill query stops it', !!killed && !!done && Date.now() - started < 5000, `${Date.now() - started}ms`);
    send('KILL_PROCESS', {tabId: listTab, id: -1, connection: false});
    const killError = await waitFor(() => messages.find((m) => m.payload?.tabId === listTab && m.message === 'QUERY_ERROR'));
    check('invalid process id refused', /Invalid process id/.test(killError?.payload.error || ''));

    // read only connection: statements which switch read only mode off are refused, also hidden ones
    {
      const roConnection = {...connection, id: connection.id + '-ro', readOnly: true};
      const roUser = await (await fetch(`${BASE}/api/login`, {method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({userData: {username: 'flase', password: 'flase'}, connectionData: roConnection})})).json();
      const roWs = new WebSocket(`ws://php_flase:3001/ws/${roUser.token}`);
      const roMessages = [];
      roWs.on('message', (m) => roMessages.push(JSON.parse(m)));
      await new Promise((resolve) => roWs.on('open', resolve));
      const roRun = async (statements) => {
        const tabId = 'ro' + Math.random();
        roWs.send(JSON.stringify({connectionData: {user: roUser, connection: roConnection}, command: 'EXECUTE_STATEMENTS', payload: {tabId, database: 'shop', statements, stopOnError: false}}));
        await waitFor(() => roMessages.find((m) => m.payload?.tabId === tabId && ['EXECUTION_FINISHED', 'QUERY_ERROR'].includes(m.message)));
        return roMessages.filter((m) => m.payload?.tabId === tabId && ['STATEMENT_FINISHED', 'QUERY_ERROR'].includes(m.message)).map((m) => m.payload.error || 'ok');
      };
      const write = "UPDATE edit_test SET name = 'read only broken' WHERE id = 2";
      for (const [name, statements] of [
        ['executable comment', ['/*!50000 SET SESSION TRANSACTION READ WRITE */', write]],
        ['PREPARE from variable', ["SET @s = CONCAT('SET SESSION TRANSACTION READ ', 'WRITE')", 'PREPARE st FROM @s', 'EXECUTE st', write]],
        ['PREPARE from text', ["PREPARE st FROM 'SET SESSION TRANSACTION READ WRITE'", write]],
      ]) {
        const results = await roRun(statements);
        check(`read only: ${name} refused`, results.length === 1 && /read only/.test(results[0]), JSON.stringify(results));
      }
      check('read only: SELECT works', JSON.stringify(await roRun(['SELECT 1', 'SELECT 2'])) === '["ok","ok"]');
      const name = (await execute(['SELECT name FROM shop.edit_test WHERE id = 2'])).rowsOf(0)[0]?.name;
      check('read only: row not changed', name === 'b', name);
      roWs.close();
      await fetch(`${BASE}/api/disconnect`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({token: roUser.token})});
    }

    // BEGIN without COMMIT - session goes back to the pool without its transaction (locks would block other connections)
    r = await execute(['USE shop', 'BEGIN', "UPDATE edit_test SET name = 'locked by console' WHERE id = 1"]);
    await sleep(300);
    const direct = require('mysql2').createConnection({host: dsn.replace('mysql://', ''), user: 'flase', password: 'flase', database: 'shop'});
    const directQuery = (q) => new Promise((resolve) => direct.query(q, (error, rows) => resolve(error ? error.message : rows)));
    await directQuery('SET SESSION innodb_lock_wait_timeout = 2');
    const lockResult = await directQuery("UPDATE edit_test SET name = name WHERE id = 1");
    const lockedName = await directQuery('SELECT name FROM edit_test WHERE id = 1');
    direct.end();
    check('open transaction of console is rolled back, row not locked', typeof lockResult === 'object' && lockedName[0]?.name !== 'locked by console',
      `${typeof lockResult === 'string' ? lockResult : 'updated'} ${JSON.stringify(lockedName)}`);

    ws.close();
    await fetch(`${BASE}/api/disconnect`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({token: user.token})});
  }
  console.log(`\n${failures ? failures + ' FAILED' : 'ALL PASSED'}`);
  process.exit(failures ? 1 : 0);
})();
