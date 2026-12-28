# Changelog

All notable changes of Flase are documented here. Format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
versions follow [Semantic Versioning](https://semver.org/). A `v*` tag publishes the Docker image of the version.

## [0.15.0] - 2026-12-28

### Added
- **Comments of columns in ER diagram and query builder** - "Columns" in toolbar shows columns by name, by their comment in
  database or both, also of views and materialized views; tooltip of column has its name, type and the whole comment.
  Columns without comment are shown by name, generated SQL uses names always, exported SVG has the chosen texts
  ([#25](https://github.com/MateuszBochen/flase/issues/25))
- **Virtual relations** - "Add virtual relation" in ER diagram relates tables and views without a foreign key in the
  database (dashed line, also in exported SVG), also by more columns and on read only connections; right click on the line
  edits or removes it ([#26](https://github.com/MateuszBochen/flase/issues/26))
- **Virtual relations shared by all users of a database** - "Share with all users of this database" stores the relation in
  a JSON file on the server of Flase; it needs `FLASE_DATA_DIR` and a volume, without it relations are only in the browser.
  Everybody logged in to the database uses them, they are changed by users who can change structure of the table in the
  database (ALTER privilege, owner in PostgreSQL)
- **Joins of query builder** follow virtual relations too and composite keys are joined by all columns; when more relations
  join the same tables, a menu offers them
- **Views in list of tables** are marked with an eye icon in the sidebar, tooltip tells materialized views

### Fixed
- **Buttons of popups** opened from query builder and other tools were cut and had double border
- **Kind of join in query builder** - INNER / LEFT / RIGHT chosen on second line between the same tables was ignored
- **Enter in filter of tables** - Enter pressed right after typing sometimes did not open the highlighted table

## [0.14.1] - 2026-12-23

### Fixed
- **Flase open in more browser tabs** - every browser tab keeps its own open tabs, texts of SQL console and open servers
  and databases of sidebar; after reload it showed those of the browser tab used last. A new browser tab starts with the
  last used state. Logins of one browser tab are no longer lost when another one refreshes its session or logs out
- **List of connections in more browser tabs** - change of a connection in one browser tab removed connections added in
  another one meanwhile; added, changed and deleted connections show in all open browser tabs at once now
- **Tabs after expired session** - tabs of a connection which is not logged in stay open after reload of page and load
  their data after login; they were closed
- **Labels of referenced rows in long results** - values of foreign keys (e.g. e-mail of user next to `id_user`) were
  loaded only for the first 500 different values, so rows further in a result of SQL console showed only the key; they are
  loaded for up to 10,000 values now, in queries of 500
- **Empty grid after fast scrolling** - a big wheel or touchpad step at the end of a long result scrolled past the last
  row and the grid showed no rows; it stops at the last rows now

## [0.14.0] - 2026-12-16

### Added
- **SQL console from table tab** - button in toolbar of table opens SQL console in new tab with the current query of the
  table (with its filter, sort and page), ready to edit and run
- **Editing of results in SQL console** - rows of SELECT from one table with its primary key can be changed and deleted as
  in data grid (inline edit, value editor, Delete, SQL preview, Ctrl + S, "Confirm every change"). Results of JOIN, GROUP BY,
  UNION..., of tables without primary key and of scripts with temporary tables stay read only - reason is in footer.
  Changes which were not submitted survive switching of results and are discarded by next run only after confirmation
- **Version next to logo** - Docker image built from `v*` tag shows its version after "database manager"
  (`docker build --build-arg FLASE_VERSION=1.2.3` for own build); development and builds without version show no version

### Fixed
- **SQL console ignored "Confirm every change" of connection** - UPDATE, DELETE, INSERT, DDL and other statements changing
  the database were executed at once (only UPDATE / DELETE without WHERE asked); their SQL is shown and executed after
  confirmation now. Connections without this option work as before

## [0.13.2] - 2026-12-10

### Fixed
- **LIMIT of query in SQL console** - console showed at most 1000 rows even when the query asked for more by its
  `LIMIT` (`LIMIT 5000` showed "5,000 rows, first 1,000 shown"); all rows asked by `LIMIT` of SELECT are shown now,
  up to 100,000. Query without `LIMIT` still shows the first 1000 rows

## [0.13.1] - 2026-12-09

### Fixed
- **Login to MySQL 8.4 with its default authentication `caching_sha2_password`** - driver of MySQL / MariaDB is
  `mysql2` (package `mysql` supports only `mysql_native_password`, which MySQL 8.4 disables by default). Without TLS
  the RSA public key of the server is fetched for the first login after restart of the server or change of password,
  as mysqlnd of phpMyAdmin does. Test MySQL of docker-compose uses the default authentication now

## [0.13.0] - 2026-11-26

### Added
- **Loader of list of tables** - sidebar shows "Loading tables…" until all tables of the database with their columns
  are loaded (server tells the end of the list), and "No tables" for an empty database

### Changed
- **First table opens faster with remote database** - list of tables of a MySQL / MariaDB database reads columns and
  keys of all tables by two queries; it was three queries per table, which filled the pool of connections for seconds
  and the first opened table waited behind them in its Metadata step (measured with 30 ms latency to the database:
  first table 1.35 s -> 0.2 s, next tables ~320 ms -> ~200 ms). Structure of tables of the query is loaded while its
  connection is opened, columns and foreign keys of a MySQL table are read at once, MySQL session selects its
  database by the same command (no `USE`), connections are opened right after login; PostgreSQL keeps idle
  connections 10 minutes - they were closed after 10 s, so every table after a pause opened new connections
- **Docker image 377 MB -> 225 MB** - runtime is plain Alpine with the node binary only (npm, yarn, corepack and C
  headers of the node image are not needed to run the application), browser and per dialect builds of
  node-sql-parser (65 MB) and source maps of dependencies are not copied, type packages are development dependencies

### Fixed
- **Render time of hours in query timing** - render was measured until the next animation frame, which a hidden
  browser tab (other tab, minimized window) runs only when the user comes back; then the commit of rows is the end
- **Dialogs of the browser replaced by popups of the application** - name of saved query of SQL console, kill of
  query / connection in processlist and clearing of query history are asked in popups, not by `window.prompt` /
  `window.confirm` of the browser

### Security
- **Dependencies of the server updated** (`npm audit`: 0 known vulnerabilities in production dependencies, there were
  14) - `jws` 3.2.3 (HMAC signature of JWT was not verified correctly, GHSA-869p-cjfg-cm3x), `ws` 7.5.14 (DoS and
  disclosure of uninitialized memory by the websocket server), `express` 4.22 / `body-parser` 1.20.9 / `qs` /
  `path-to-regexp` (DoS of HTTP API), `proxy-addr` (not exploitable - `trust proxy` is not used). Unused
  `@types/socket.io` (brought whole socket.io) and `uuid` (replaced by `crypto.randomUUID`) removed
- **Client** - `axios` replaced by `fetch` of the browser, unused packages `npm` and `i` removed; 91 -> 35 reports,
  none critical - the rest is build tooling of `react-scripts` (not part of the built application) and
  `react-syntax-highlighter` (needs new major version)

## [0.12.1] - 2026-11-23

### Changed
- **Table opens faster** - cell of data grid is one element (value directly in it, mouse events handled by row), so a
  screen of 50 columns has ~2,400 instead of ~5,200 elements; icon of foreign key is CSS of its button, not an SVG,
  and it is shown on hover of the row (always on touch devices) - value of foreign key stays blue;
  rows are laid out on their own (`contain: layout`); SQL parser is warmed up while browser is idle, not when the
  first table is opened. Measured (Chromium, MariaDB, 100 rows): table of 50 columns ~28% faster (CPU ~33% less),
  table with 20 foreign keys ~26% faster
- **Speed comparison with other web database tools** - `tests/ui/bench-tools.js` measures Flase, phpMyAdmin,
  Adminer, pgAdmin 4 and CloudBeaver on the same MariaDB and PostgreSQL tables (results on flase.dev)

### Fixed
- **Change of other row in table without primary key** - row of such table is found by values of its columns and
  `LIMIT 1`; long texts and binary values are compared only by preview, so two rows differing only in them looked the
  same and update / delete could hit the other row (reported as saved). Now the server counts matching rows first and
  refuses the change when more than one matches - nothing is saved, change stays pending. Exact copies (all columns
  compared) are still changed one by one

## [0.12.0] - 2026-11-20

### Changed
- **Drivers are isolated** - code shared by all databases does not know MySQL or PostgreSQL. SQL of a database
  (foreign key checks, transactions, `USE` / `search_path`, rules of read only connection, EXPLAIN and its plan,
  lexical rules of SQL) is in its driver, server and client choose driver from one registry, client asks driver
  features instead of testing DSN (users, grants, server variables, import). A new engine is added by its driver only
- **Rows of result in batches** - server sends rows in messages of up to 200 rows (`SELECT_RECORDS` with `rows`
  instead of `SINGLE_SELECT_RECORD` per row) - less JSON, websocket frames and work of browser for big results
  (console up to 100 000 rows, export of all rows)
- **Slow client does not fill memory of server** - when more than 4 MB wait in websocket buffer, reading of rows from
  database pauses (MySQL / MariaDB pause of connection, PostgreSQL next batch of cursor) until it drops below 1 MB
- **Messages are delivered by tab** - views get only messages of their tab, cost of message does not grow with count
  of open tabs; grid has one subscription instead of seven
- **Events are found by their class** - not by class name, which is shortened in production build

### Fixed
- **Users of CockroachDB and YugabyteDB** - accounts were shown as MySQL users with host (`user@%`) and grants asked
  for database instead of schema - now roles as in PostgreSQL
- **Query of table stopped when tab changes** - opening other table in the same tab (or closing the tab) while its
  query or count of rows was running left it running on server - now it is cancelled
- **Button of "Always select opened table" shows its state** - on and off looked almost the same in dark theme,
  now it is in accent color with background when on

## [0.11.0] - 2026-11-06

### Added
- **Import without checks of foreign keys** - option *Disable foreign key checks* of SQL and CSV import: rows may come
  before rows they reference (tables in any order, CSV of child table first). MySQL / MariaDB `FOREIGN_KEY_CHECKS = 0`,
  PostgreSQL `session_replication_role = replica` (also other triggers are skipped, needs superuser or SET privilege
  of the variable - without it the import stops before the first statement). Only the session of the import is
  affected, checks are on again when it ends
- **Always select opened table** (as in IDE) - button with crosshairs above sidebar. When it is on, switching of tab
  opens in sidebar the connection, database (also its group and database of PostgreSQL server) and table of the tab
  and scrolls the list of tables to it. Tabs without table (console, overview, ER) open their database. Off by default,
  remembered in browser

### Fixed
- **Progress of import** - the bar was full as soon as the file was uploaded, while the import still ran. First half of
  the bar is the upload, second half the import (bytes of the file read by import, compressed bytes of `.gz`).
  Result of import is shown as a box under the button - completed (with database, statements, size and time),
  completed with errors, stopped on error or cancelled - not only as a toast

## [0.10.0] - 2026-11-04

### Changed
- **Rows of big tables are not waiting for COUNT** - data grid gets its rows first and counts them after, on the same
  connection (before, the first page of a table of billions of rows waited until all rows were counted)
- **COUNT has a time limit of 3 s** - longer count is stopped by the database (MySQL / TiDB `max_execution_time`,
  MariaDB `max_statement_time`, PostgreSQL, CockroachDB, YugabyteDB `statement_timeout`) and the footer shows the
  estimate of the database from `EXPLAIN` (`≈ 1,234,567`, `?` without statistics). Button **Count** next to it counts
  exactly, without time limit; Cancel of the footer stops it
- **Count is remembered** - next page, other sort and opening the table again within a minute do not count again
  (the count query is the same). Changes made through Flase (grid, console, structure, import) forget the counts of the
  connection, Refresh counts again. Pages clicked quickly one after another wait for one count, they do not start their
  own counts on other connections of the pool
- Paging without exact count - next page is possible while pages are full
- Export of all rows does not count rows; stopwatch of query has no COUNT step anymore (the count follows the query),
  time of the count is in title of the total

### Fixed
- **Import of big file failed with `Import failed (408)` and left a lock in database** - statements were executed while
  the file was uploaded, so a long statement stopped the upload; Node (after 5 minutes) or a proxy (much sooner)
  closed the request. Upload now goes to a temporary file at speed of network (`FLASE_UPLOAD_DIR`) while the import
  reads it at speed of database, the request ends when the file is uploaded and result of import comes over websocket.
  Interrupted upload stops the import also for `.gz` files (before, import of gzip waited forever and kept its connection)
- **Export of big database was broken off** - closed tab of Flase (also sleep of computer or lost network) released
  database connections of the session after 30 s and an expired token closed the session, also while the browser was
  still downloading the dump; dump of MySQL / MariaDB stopped also when the browser did not read for more than 60 s
  (`net_write_timeout` of server). Running dump and import now keep their session until they end, dump sets
  `net_write_timeout` of its connection to 24 hours, PostgreSQL dump turns off `statement_timeout` and
  `idle_in_transaction_session_timeout` for its transaction
- Incomplete dump (lost connection to database, error) is not a complete looking file anymore - the reason is written
  at its end and the download is broken off, so browser marks it as failed
- Connection returned to the pool is reset - `LOCK TABLES` of an interrupted mysqldump import, temporary tables and SET
  variables (MySQL / MariaDB), advisory locks and SET (PostgreSQL) do not stay on an idle connection and do not block
  other clients. Summary of interrupted import has executed statements and the error, not zeros
- Total of `SELECT MAX(id) FROM t` (aggregate without GROUP BY) was the number of rows of the table instead of 1,
  total of UNION counted only its first SELECT

## [0.9.0] - 2026-10-29

### Added
- **Compatible engines: TiDB, CockroachDB, YugabyteDB** - DSN `tidb://`, `cockroachdb://` (`cockroach://`),
  `yugabytedb://` (`yugabyte://`) with their default ports (4000, 26257, 5433) and tiles in the connection form; they use
  driver of their family (MySQL / PostgreSQL). Functions missing in an engine (sizes of tables and databases, start time,
  definition of triggers in CockroachDB) are found after login and left out instead of failing the whole view.
  Cloud services speaking MySQL / PostgreSQL (Supabase, Neon, RDS, Aurora) connect as before
- **Time of query with steps** - stopwatch in footer of data grid and of results of SQL console shows time from
  request to painted rows; hover shows steps: connection of the pool, metadata of tables, COUNT for paging, execution
  until the first row, fetch of rows, network with size of received data and render. Server reads only borders of
  steps (nothing per row)
- **Server software in Server status** - the same protocol hides different engines; status shows MySQL, MariaDB, TiDB,
  Percona Server, PostgreSQL, CockroachDB or YugabyteDB with its version
- **Export: structure / data per table** - table of export has "Structure & data", "Structure" and "Data" for every
  table (structure and data by default, header sets all selected tables), e.g. big log tables only with structure.
  Views are dumped with structure, triggers with structure of their table
- **Export: progress and cancel** - running dump shows current table, dumped rows of estimated rows (statistics of
  server), percent and sent size; Cancel stops the dump on server and the browser marks the download as failed
  (not as a complete file). Only the session which started the dump can cancel it
- **Export: statements of data** ("Data as") - INSERT, INSERT skipping existing rows (`INSERT IGNORE` /
  `ON CONFLICT DO NOTHING`), INSERT or update existing rows (`ON DUPLICATE KEY UPDATE` / `ON CONFLICT (key) DO UPDATE`)
  and UPDATE of existing rows by primary key; tables without primary key get plain INSERT with a comment and the
  export shows their names. Options "One row per INSERT" (easy to diff) and "TRUNCATE before data" of tables exported
  as Data only

### Changed
- **Faster first table** - SQL editor of query bar is mounted after rows are painted (its loading took about half of
  CPU of opening the first table), icons of grid, headers and buttons are written as plain SVG, rows walk only visible
  columns. Opening of the first table (production build): 50 columns 152 -> 81 ms of script, 500 columns
  477 -> 147 ms, click to painted rows of 500 columns about 640 -> 356 ms
- **Differences of SQL dialects are in drivers** - lexical rules of SQL (strings, names, comments, DELIMITER, $tag$),
  labels, hints, maintenance actions, EXPLAIN, CALL of routines and templates of objects come from the driver of the
  connection through one interface; components and shared code of server no longer check the dialect

### Security
- **Read only connection could be switched to read write** - statements which turn read only mode off were refused
  by text, but MySQL / MariaDB executable comments (`/*!50000 SET SESSION TRANSACTION READ WRITE */`), statements
  built at run time (`PREPARE st FROM @s`, `EXECUTE IMMEDIATE`) and PostgreSQL `set_config('default_transaction_' ||
  'read_only', 'off', false)` passed and the following statements could change data. Executable comments are checked
  as statements, `PREPARE` from a variable and `EXECUTE IMMEDIATE` are refused, and the server checks after every
  statement of a read only console run that the database session is still read only - otherwise the run is stopped
  and read only mode is set again

### Fixed
- **CockroachDB: tables were not listed and console failed** - `pg_class.relispartition` is NULL there and
  `ROLLBACK` without transaction is an error (session reset of pooled connection)
- **Import of mysqldump / phpMyAdmin dumps skipped executable comments** - `/*!40101 SET NAMES utf8mb4 */;`,
  `/*!40014 SET FOREIGN_KEY_CHECKS=0 */;` and triggers written as `/*!50003 CREATE*/ /*!50003 TRIGGER ... */` were
  taken for comments and not executed (import of a mysqldump file failed on binary data, triggers were lost);
  the same in SQL console
- **MySQL / MariaDB dump of views** - views were written in alphabetical order (import failed when a view uses
  a view with later name) and, when the dumped database was not the current database of the connection, with the
  database name (`VIEW \`shop\`.\`v\` AS ... FROM \`shop\`.\`t\``) - import into other database created the views
  in the original one. Views are now written in order of their use and without database name
- **CSV import kept UTF-8 byte order mark** (CSV saved by Excel) in the first value of the file
- **Error of SELECT during dump stopped the server** (MySQL / MariaDB) - e.g. table changed during dump
  (`ER_TABLE_DEF_CHANGED`) or lost connection; now only the dump ends with the error. Connection of stopped dump
  is closed instead of returned to the pool
- **PostgreSQL: import of dump removed foreign keys of other tables** - `DROP TABLE ... CASCADE` (option DROP before
  CREATE) also drops foreign keys of tables which are not created by the dump (not exported or exported as Data only)
  and point to dropped tables; the dump now adds them again after data (only when the table exists and the key is missing)
- **Transaction left open in SQL console locked rows** - `BEGIN` / `START TRANSACTION` (or `autocommit = 0`) without
  `COMMIT` kept the transaction in the pooled connection with its locks, other connections (e.g. the application)
  waited for those rows until the connection was used again. The transaction is now rolled back when the run ends
  (its changes were never kept anyway)
- **PostgreSQL: lost connection during dump stopped the server** - connection closed by the database server while
  the dump waited for the download (restart, `pg_terminate_backend`, timeout) stopped the whole Flase server; now
  the dump ends with the error and the download does not hang

## [0.8.1] - 2026-10-28

### Added
- **UUID as text for BINARY(16) columns** (MySQL / MariaDB) - `WHERE id = '7a8b9c0d-1e2f-…'` in query of table tab and
  in SQL console finds the row: UUID string compared with BINARY(16) / VARBINARY(16) column (`=`, `<>`, `<=>`, `IN (...)`,
  `SET column = ...`, `INSERT ... VALUES`) is sent as `X'hex'`. Query bar keeps the text as typed, log of console shows
  statement as sent. Columns of other types, strings in functions and columns of unknown tables are not changed
- **Formatted DDL of views** - MySQL / MariaDB give definition of view in one line; DDL in structure tab and in editor
  of view is shown with clauses (SELECT, FROM, JOIN, WHERE, GROUP BY…) and columns on own lines and indented subqueries.
  Only whitespace is changed - names, strings and comments stay as written

### Fixed
- **Tabs restored after restart of server loaded forever** - session of the stored login does not exist after restart,
  queued queries and queries of tabs opened later were never answered. Tab now shows "Session of … expired - log in
  again" / "Not connected to … - log in again" and loads its data again by itself after login (grid and structure).
  The same for tabs of a connection which was logged out. Animated skeleton of columns is not shown with error

## [0.8.0] - 2026-10-26

### Added
- **Schema compare** (context menu of database "Compare schema…") - differences of tables, columns, indexes and foreign
  keys of two databases, also on other server of the same kind (MySQL / MariaDB, PostgreSQL), and migration script
  which makes target the same as source. Tables are chosen for the script (dropping of tables only when chosen),
  foreign keys are dropped first and added last, new tables are created referenced first. Script is built by target
  server (its ALTER syntax) and opened in SQL console of target - nothing is executed without the user
- **Execution plan as tree** (Explain in SQL console and in table tab) - steps with estimated rows, cost and bar of
  the most expensive step, full scans / filesort / temporary tables marked, details of selected step. "Analyze"
  executes SELECT and shows actual rows and time of steps (EXPLAIN ANALYZE of PostgreSQL and MySQL, ANALYZE of
  MariaDB); estimate 10× off actual rows is highlighted. Classic EXPLAIN table stays in tab "Table"
- **Parameters of queries** in SQL console - `:name` in statement asks for its value before execution (text is
  quoted and escaped, "SQL" uses value as written - numbers, NULL, expressions); values are offered again.
  `::` casts of PostgreSQL, `:=` and names in strings or comments are not parameters
- **Inspections of SQL** in console - UPDATE / DELETE without WHERE is underlined and executed only after
  confirmation (hold of button); unknown tables of selected database and unknown columns of `alias.column`
  and `INSERT INTO t (columns)` are underlined while typing
- **Sum, average, minimum and maximum** of selected cells in footer of grid (count for texts) - like status bar of
  spreadsheet; sum of DECIMAL values is shown with their number of decimal places

### Changed
- Light theme: sidebar is one white panel - nested levels (connection, group, database, tables) without stacked grey
  backgrounds, with a tree line; table names in normal text color, filter of tables as a white field; tab bar grey
  with white active tab; header of grid distinct from rows. Hint "Connection is open" in edit popup is a highlighted box
- Many databases in sidebar: when a database is open and closed databases would take more than a third of sidebar,
  those above and below it are folded into one row "⋯ 35 databases" (names in its tooltip) - list of tables gets
  the space. Click shows them (and hides again), opening other database folds the rest around it

### Fixed
- Endless loading after repeated action (e.g. Execute of new user again right after error) - server skipped the same
  command sent within 500 ms as duplicate and never answered. User actions (changes of rows, structure, users,
  databases, SQL console...) are skipped only while the same one still runs (double click), then run again
- Long texts (TEXT, LONGTEXT over 64 Ki characters) no longer freeze the grid - server sends their beginning,
  cell shows at most 1000 characters; value editor, copy and export of page load the whole value by primary key,
  export of all rows gets whole values. Page of 100 rows × 1 MB opens in 0.8 s instead of 12 s, scrolling without freezes
- ER diagram of large databases (thousands of tables) is smooth - only tables in view are rendered, moving of mouse
  is applied once per frame, layout without repeated search of relations (pan of 2000 tables 0.1 s instead of 16 s of CPU)

## [0.7.0] - 2026-10-22

### Added
- **SSH tunnel** of connections - database reachable only from a bastion / jump host. Flase server logs in to the SSH
  server and connects to the database through it (host of DSN as seen from SSH server). Login by password, private key
  (file of this computer or pasted, encrypted keys with passphrase) or key file of the server (`FLASE_SSH_KEY_DIR`,
  default `FLASE_CERT_DIR`). Host key of SSH server is confirmed at first connection (Test connection or prompt
  when connecting), changed key stops the connection with a warning. SSH secrets are sent only with login and
  remembered only with "Remember password" (encrypted). TLS of database works inside the tunnel, lost or idle
  SSH connection is opened again by the next query
- Predefined connections (`FLASE_CONNECTIONS`) with `ssh` - tunnel and its secrets only in configuration of server,
  never sent to browser; `hostKey` is required
- Databases (schemas, databases of PostgreSQL server) with the same prefix are grouped in sidebar - e.g. `shop_dev`,
  `shop_prod`, `shop_test` in group `shop_` with count; group needs 3 databases, big groups are split by the next part
  of name (`client_x_` in `client_`). Open groups are remembered, grouping can be turned off per connection in context
  menu of database
- Sort by more columns - Ctrl + click (Cmd on macOS) on sort arrow adds the column to ORDER BY; on a sorted column
  the other arrow changes direction in place and the same arrow removes it. Headers show the active arrow and order
  of sorted columns (1, 2…), also for ORDER BY written by hand; plain click sorts by one column as before

### Changed
- Edit of connection (settings of connection in sidebar) uses the same form as new connection, in popup - engine,
  host / port / database or DSN, TLS, user, name, color and safety options; Test connection and Save & connect.
  While connection is open, engine, server, TLS and user cannot be changed (disconnect in the popup unlocks them).
  Saved password is forgotten when user of connection is changed

## [0.6.0] - 2026-10-20

### Added
- Tabs can be moved as in browser - dragged by mouse (other tabs make room) or by Alt + Shift + → / ←. Content of moved
  tab is kept, order is restored after reload

## [0.5.0] - 2026-10-18

### Added
- "No foreign key checks" option of pending changes when rows are deleted - rows referenced by other tables can be
  deleted (MySQL / MariaDB: `FOREIGN_KEY_CHECKS = 0`, set back after the transaction also when it failed;
  PostgreSQL: `session_replication_role = replica` for the transaction, needs superuser and skips also other triggers).
  SQL preview shows these statements too
- The same option in confirmation of "Truncate table…" and "Drop table…" from toolbar of table tab (it was only in
  operations of tables list) - MySQL / MariaDB: `FOREIGN_KEY_CHECKS = 0`, PostgreSQL: `CASCADE`

### Fixed
- MySQL / MariaDB: statements of structure change were executed on different connections of pool - session settings
  (e.g. `FOREIGN_KEY_CHECKS = 0`) did not apply to the following statements

## [0.4.0] - 2026-10-14

### Added
- Editing of binary values (BLOB, BINARY, VARBINARY, bytea) in value editor - as hex, as UTF-8 text, as UUID (16 bytes)
  or by upload of a file (up to 16 MiB); double click on binary cell, "Edit cell…" and binary field of row form
  open it. Value longer than preview of the grid (4 KiB) can be replaced by file or set to NULL

### Fixed
- Copy and export of rows as JSON, CSV, TSV, XML and other text formats wrote binary values which are not text
  (BINARY hashes, BLOB) as "[BLOB 16 B]" - they are written as hex 0x… now, like in the grid; only values longer
  than preview of the grid (4 KiB) stay label
- Download of binary value after it was changed gave the old file (cache of loaded values)
- Edit row form showed "[object Object]" for binary values of read only columns
- Value editor was wider than its popup on big screens (from about 1600 px) and popup had horizontal scrollbar

## [0.3.1] - 2026-10-14

### Fixed
- After session expired on server (e.g. computer slept longer than token lifetime) open tab kept blue icon of
  connection and every query failed with "Not connected" - websockets of closed session are closed now, the tab
  logs in again with saved password or the icon turns grey and opens login

## [0.3.0] - 2026-10-13

### Added
- Download of binary value (BLOB, BINARY, bytea) as file - "Download value" in menu of cell and button in value editor;
  long value is loaded whole from server (grid has only first 4 KiB), file name is table-column-key
- Sidebar marks tables open in tabs (data, structure, import / export of table) - pale bar, table of the current tab
  has full bar and bold name
- DSN with IPv6 address of host (`mysql://[::1]:3306`) and with slash without database (`mysql://db:3306/`)
- `FLASE_CONNECT_TIMEOUT_SECONDS` (default 10) - login to unreachable PostgreSQL server waited for TCP timeout (minutes)

### Changed
- List of tables in sidebar uses the whole height of sidebar instead of fixed 300 px - it grows to the bottom of window,
  shows all tables when they fit; more open lists share the space (short list keeps all its tables, at least 5 rows each)
- Icon of connection blinks red / blue while connection to server is lost and client reconnects; it can be clicked
  to try again at once (before it stayed blue and could not be clicked). Reconnect attempts are at most 10 s apart
- Login errors of network say what is probably wrong (no answer in time, refused connection, not a MySQL server)
- Certificate in DSN without `sslmode` turns TLS on (`verify-ca` with `sslrootcert`, otherwise `require`) -
  before it was ignored and connection was not encrypted
- Errors of API (e.g. invalid JSON of request) are JSON instead of HTML page with stack trace

### Fixed
- White page after start when data stored in browser were corrupted (connections, open tabs) or tab of other version
  was restored - invalid items are left out; error of one tab is shown in the tab (Try again / Close tab), other tabs
  and sidebar keep working
- Table with backtick in name (`` a`b ``) could not be opened
- Fast closing of tabs (Alt+W) left tabs without the shown one - empty page
- Foreign key to binary key (`BINARY(16)`, `bytea`) opened `WHERE id = '[object Object]'` - binary values are written
  as bytes (`X'..'`, `decode(.., 'hex')`) in navigation, quick filters (now also for short binary values) and copy as
  SQL INSERT; name of referenced row is shown next to binary foreign key too, menu of cell has "Open ... row" for it
- Server stopped (all sessions of all users) after malformed websocket message (`null`, number, array), command
  with `null` payload or import of corrupted / truncated gzip file
- Dump of missing database or table downloaded an empty file - download fails with the error now
- DSN with port 0 was accepted

## [0.2.1] - 2026-10-12

### Added
- UUID kept as 16 bytes (`BINARY(16)`, `bytea`) is shown as UUID - recognized by UUID default of column or by
  version and variant bits of all values on the page (MD5 hashes and other bytes stay hex); "Display column as" shows
  recognized column and can switch it to hexadecimal or force UUID, value is copied as UUID, value editor has UUID view
- Filter of tables in sidebar: arrows choose table (typed filter chooses the first one), Enter opens it,
  Shift+Enter in new tab, Ctrl+Enter in new tab in background, Escape clears filter
- Middle click (or Ctrl+click) on Data / Structure of table opens the view in new tab

### Changed
- Browser tab shows name and icon of Flase instead of "React App"
- Popup is closed by Escape and by click outside of it (like Cancel / Close button)
- Filter and icons of database stay on top in sidebar, only list of tables scrolls

### Fixed
- Tabs of database opened in PostgreSQL tree had no color of the connection
- Ctrl+S right after editing of cell (Enter, Escape) or after closing of popup opened "Save page" of browser instead of
  submitting changes - focus is returned to grid and Ctrl+S goes to the last used grid
- Application stopped answering (until restart of server) when many tabs loaded data at once - e.g. application open
  in two windows restoring the same tabs, or several SQL consoles: queries of tabs took all connections of the pool and
  waited for another connection to read structure of their tables; sessions of tabs have own pool now

## [0.2.0] - 2026-10-12

### Added
- PostgreSQL connection without database in DSN (`postgresql://host:5432`) shows databases of server like pgAdmin -
  database -> schemas -> tables; database is opened with login of the connection (password is not asked again),
  more databases can be open at once, open databases and their tabs are restored after reload
- Database of PostgreSQL connection is shown in overview of schema

### Changed
- PostgreSQL connection opens database named as the user (like psql) when DSN has no database, `postgres` only when
  such database does not exist (it was always `postgres`)

### Fixed
- Link to referenced row in grid could not be clicked when long value (UUID) was shown with label of referenced row

## [0.1.0] - 2026-10-11

### Added
- Database overview (phpMyAdmin "Structure" of database): tables and views with rows, sizes, engine, collation and comment,
  filter, selection of more tables; procedures, functions, triggers and events
- Operations on selected tables: export, truncate, drop (views too), with disabled foreign key checks (MySQL) or CASCADE (PostgreSQL)
- Table maintenance: OPTIMIZE, ANALYZE, CHECK, REPAIR (MySQL / MariaDB), VACUUM, VACUUM FULL, VACUUM ANALYZE, ANALYZE,
  REINDEX (PostgreSQL) with messages for every table - from overview and from context menu of table in sidebar
- Create table form: columns (type, null, default, auto increment, primary key, comment, order), indexes, engine,
  collation and comment, SQL preview
- Table options in structure: engine, collation (also conversion of existing columns), comment, next AUTO_INCREMENT
  (identity / serial sequence in PostgreSQL)
- Create, rename and drop of database (schema in PostgreSQL), collation of database with optional conversion of all tables
- Procedures, functions, triggers, events and views: new from template, edit of definition in SQL editor, drop;
  failed change of MySQL routine restores the previous definition; overloaded PostgreSQL functions
- Execute procedure / function with parameters - CALL / SELECT opened and run in SQL console (OUT values in result)
- Create view from query of SQL console
- Context menus: database in sidebar (overview, new table, console, import / export, search, ER diagram, collation,
  rename, drop) and table in sidebar (rename, copy, truncate, drop, maintenance, export)

- Server tab (gauge icon of connection):
  - live monitor - uptime, connections, queries (transactions) per second, statements (rows) per second, traffic,
    buffer pool / cache hit ratio, slow queries, deadlocks, temporary tables / files; charts of last readings,
    refresh interval and pause
  - status variables (SHOW GLOBAL STATUS, pg_stat_*) with change since previous reading and average per second
  - variables with filter, default value, source, description, restart flags; change by SET GLOBAL / SET PERSIST
    (MySQL 8) / ALTER SYSTEM + reload (PostgreSQL), reset to default, SQL preview
  - advisor - buffer pool / cache, connections, temporary tables, slow log, table cache, joins without indexes,
    deadlocks, idle in transaction, checkpoints, autovacuum... with link to the variable
  - character sets, collations and storage engines (MySQL), databases, collations, access methods and extensions (PostgreSQL)
  - replication - role of server, replica channels with IO / SQL thread, lag and errors, connected replicas, binary log
    position and GTID (MySQL / MariaDB); standbys, replication slots, WAL receiver, publications and subscriptions (PostgreSQL);
    binary logs with their events, WAL files; new binary log, purge of old logs, start / stop replica, switch WAL, drop slot
- Visual query builder: tables from list (click or drag), joins from foreign keys or drawn from column to column,
  INNER / LEFT / RIGHT join, grid of columns with alias, aggregate, sort and filter (WHERE / HAVING, GROUP BY added),
  DISTINCT, LIMIT, live SQL, run in console, create view, state restored after reload
- Export of rows (current page or all rows) as Excel (XLSX), OpenDocument (ODS), XML (format of mysqldump --xml),
  HTML, LaTeX and PDF (printable page, "Save as PDF" of browser); copy of selection also as XML, HTML table and LaTeX
- Chart of loaded rows - bar, line, pie, scatter; label column, more value columns, grouping (sum, average, count,
  min, max), sorting, export as PNG / SVG
- Map of spatial values - MySQL / MariaDB geometries, PostgreSQL geometric types, WKT and GeoJSON values; points, lines
  and polygons, OpenStreetMap background for longitude / latitude, labels, values of clicked row, zoom, export as SVG
- Find and replace in column of table - plain text (exact letter case) or regular expression, count and sample of changed
  rows with marked difference, UPDATE previewed, whole table is changed
- Value of referenced row next to foreign key in grid - display column guessed (name, title, email...) or chosen in
  context menu ("Show from ..."), remembered per referenced table
- Transformations of columns in grid ("Display column as") - image from binary value (whole value is loaded when it is
  longer than preview), image from URL, link (URL, e-mail), Unix time as date, size in bytes, yes / no, hexadecimal;
  remembered per column
- Foreign keys: add (also composite, ON DELETE / ON UPDATE) and drop in structure of table and in ER diagram
  (relation mode - click column, then referenced column; right click on relation drops it)

### Fixed
- MySQL 8: sizes, rows and AUTO_INCREMENT of tables were read from statistics cached up to 24 hours

## [0.0.2] - 2026-10-10

### Added
- TLS / SSL of database connections: `sslmode` in DSN (`disable`, `require`, `verify-ca`, `verify-full`, also MySQL names),
  own CA (`sslrootcert`) and client certificate (`sslcert`, `sslkey`) from `FLASE_CERT_DIR`; section in new connection form
- Remember password in browser - encrypted by AES-GCM with a non-extractable key (HTTPS / localhost), connect without form,
  login again with saved password after expired session, "Forget saved password" in connection settings
- State restored after reload of page: open tabs with their order and active tab, query of table (filter, sort, page),
  text of SQL console, loaded list of databases and open database
- License: GNU Affero General Public License v3 or later (`AGPL-3.0-or-later`)
- Support links (Buy Me a Coffee, buycoffee.to) and badges in README

### Fixed
- `verify-full` of MySQL / MariaDB checks host name of certificate (driver `mysql` checked only the chain)
- `verify-ca` of PostgreSQL does not require host name match (it was the same as `verify-full`)

## [0.0.1] - 2026-10-10

First public version - web database manager for MySQL, MariaDB and PostgreSQL, alternative to phpMyAdmin.

### Connections
- MySQL (`mysql://`), MariaDB (`mariadb://`) and PostgreSQL (`postgresql://`, schemas as an extra tree level)
- New connection form: engine, host / port / database or DSN, test connection, save, save & connect
- Connection settings: name, DSN, user, color, read only mode, confirmation of every change; disconnect and delete
- Read only connections - changes refused by server and database session is read only
- Colored connections and their tabs (e.g. red production)
- Predefined connections of administrator (`FLASE_CONNECTIONS`) with address and read only enforced by server,
  own connections can be disabled (`FLASE_ALLOW_CUSTOM_CONNECTIONS=false`)
- Several servers open at once in the sidebar, open state remembered
- Connection icon: blue when connected, green blink when data are coming

### Data grid
- Virtualized rows and columns - fast with many columns and rows
- Inline editing, Edit cell popup (big text area for texts and JSON, editor by type for numbers, dates, enum)
- Multi selection, delete of selected rows, add / clone / edit row in a form, set NULL
- Pending changes with SQL preview, Ctrl + S submit, optional confirmation
- Copy selection and copy whole selected rows as TSV, CSV, JSON, Markdown or SQL INSERT
- Foreign key navigation, quick filters, sorting, paging, query bar with history and completion
- Resizable columns (drag, double click to fit content), widths remembered per table
- Value editor for JSON, long texts and binary values
- UUID keys (CHAR(36), native UUID of MariaDB, uuid of PostgreSQL) and binary keys (BINARY(16), bytea)
- Shift + wheel scrolls columns, wheel scrolls rows

### Structure
- Columns, indexes, foreign keys, triggers and DDL of tables and views
- Changes of columns, indexes and foreign keys with preview of DDL
- Rename, copy, truncate and drop of tables

### SQL console
- Many statements, results in tabs, messages, history and saved queries
- Run statement under cursor or all statements, EXPLAIN, cancel of running query
- Processlist with kill of queries, search across tables of a database

### Import / export
- Streamed SQL dumps (structure and / or data, gzip)
- SQL and CSV import with progress, column mapping, preview and stop on error
- Export shown as text, import of pasted text

### Other
- ER diagram with movable layout and SVG export
- Users and privileges (accounts, roles, GRANTs)
- Dark and light theme, keyboard shortcuts (F1)

### Deployment
- Production Docker image (`docker/production/Dockerfile`): application, API and websocket on one port
- GitHub Actions workflow publishing the image to Docker Hub on a `v*` tag

[0.12.1]: https://github.com/MateuszBochen/flase/compare/v0.12.0...v0.12.1
[0.12.0]: https://github.com/MateuszBochen/flase/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/MateuszBochen/flase/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/MateuszBochen/flase/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/MateuszBochen/flase/compare/v0.8.1...v0.9.0
[0.8.1]: https://github.com/MateuszBochen/flase/compare/v0.8.0...v0.8.1
[0.8.0]: https://github.com/MateuszBochen/flase/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/MateuszBochen/flase/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/MateuszBochen/flase/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/MateuszBochen/flase/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/MateuszBochen/flase/compare/v0.3.1...v0.4.0
[0.3.1]: https://github.com/MateuszBochen/flase/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/MateuszBochen/flase/compare/v0.2.1...v0.3.0
[0.2.1]: https://github.com/MateuszBochen/flase/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/MateuszBochen/flase/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/MateuszBochen/flase/compare/v0.0.2...v0.1.0
[0.0.2]: https://github.com/MateuszBochen/flase/compare/v0.0.1...v0.0.2
[0.0.1]: https://github.com/MateuszBochen/flase/releases/tag/v0.0.1
