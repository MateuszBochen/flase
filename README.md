# Flase - modern web database manager, phpMyAdmin alternative

[![Website](https://img.shields.io/badge/website-flase.dev-3574f0)](https://flase.dev)
[![License: AGPL v3+](https://img.shields.io/badge/License-AGPL%20v3%2B-blue.svg)](LICENSE)
[![Docker Image Version](https://img.shields.io/docker/v/backen/flase?sort=semver&label=Docker%20Hub)](https://hub.docker.com/r/backen/flase)
[![Docker Pulls](https://img.shields.io/docker/pulls/backen/flase)](https://hub.docker.com/r/backen/flase)
[![Buy Me a Coffee](https://img.shields.io/badge/Buy%20me%20a%20coffee-FFDD00?logo=buymeacoffee&logoColor=black)](https://buymeacoffee.com/djbacken)
[![buycoffee.to](https://img.shields.io/badge/buycoffee.to-postaw%20kaw%C4%99-6F4E37)](https://buycoffee.to/djbacken)

**Flase** is a fast, open source **web-based database client** for **MySQL**, **MariaDB** and **PostgreSQL**,
also **TiDB**, **CockroachDB**, **YugabyteDB** and cloud services like Supabase, Neon, RDS or Aurora.
It is a modern **alternative to phpMyAdmin and Adminer** with the comfort of desktop tools like DataGrip, DBeaver or HeidiSQL -
but running in the browser, in one Docker container.

Website: **[flase.dev](https://flase.dev)**

Browse and edit data in a spreadsheet-like grid, change table structure with SQL preview, run queries in an SQL console,
import and export dumps, draw ER diagrams and manage users - all from one self-hosted web application.

![Data grid of Flase](docs/screenshot-data-grid.png)

## Why Flase

- **Made for daily work** - virtualized data grid with thousands of cells, inline editing, multi selection, keyboard shortcuts.
- **Safe for production** - read only connections enforced by the server, colored connections, SQL preview and optional
  confirmation of every change, also in SQL console.
- **Works where your database is** - deploy one container next to the database; connections can be predefined
  by administrator, so the database is reachable only from the Flase server.
- **One tool for MySQL, MariaDB and PostgreSQL** - the same UI for all of them and for compatible engines
  (TiDB, CockroachDB, YugabyteDB).

## Features

### Data grid
- Fast virtualized grid (only visible rows and columns are rendered) - comfortable with 50+ columns
- Inline cell editing (double click) and **Edit cell** popup with big text area for long texts and JSON
- Multi selection (drag, Shift + click, Ctrl + click), delete of selected rows, add / clone / edit row in a form
- Pending changes with **SQL preview**, submit with Ctrl + S, optional confirmation of every change
- Delete of rows referenced by other tables without foreign key checks (option of pending changes)
- Copy selection or whole selected rows as **TSV, CSV, JSON, XML, Markdown, HTML, LaTeX or SQL INSERT**
- Export rows as **CSV, Excel (XLSX), OpenDocument (ODS), JSON, XML, SQL, HTML, LaTeX or PDF**
- **Charts** of results (bar, line, pie, scatter, grouping) and **map** of spatial values (OpenStreetMap background)
- Foreign key navigation (open referenced row in the same or a new tab)
- Quick filters from cell values, sorting by more columns (Ctrl + click), paging (big tables: rows first, COUNT limited to 3 s with estimate of database and exact Count on request), query bar with history and SQL completion
- **Find and replace** in column (text or regular expression) with preview of changed rows
- Value of **referenced row next to foreign key** (display column) and **transformations** - image, link, date from Unix time, size, yes / no
- Resizable columns (drag the header edge, double click to fit content) remembered per table
- **Count, sum, average, min and max** of selected cells in footer
- Value editor for JSON (format / minify), long texts and binary values - edited as hex, text, UUID or uploaded file
- UUID and binary (BINARY(16), bytea) primary keys, tables without primary key; UUID typed as text in query of BINARY(16) column is sent as bytes

### Structure
- Columns, indexes, foreign keys, triggers and DDL of tables and views
- **Create table** form - columns, primary key, indexes, engine, collation, comment
- Add, change and drop columns, indexes and **foreign keys** - **every DDL statement is previewed** before execution
- Table options - engine, collation (with conversion of columns), comment, AUTO_INCREMENT
- Rename, copy, truncate and drop tables

### Databases
- **Database overview** - tables and views with rows and sizes, procedures, functions, triggers and events
- Operations on **selected tables**: export, truncate, drop, **OPTIMIZE / ANALYZE / CHECK / REPAIR**
  (MySQL, MariaDB) or **VACUUM / ANALYZE / REINDEX** (PostgreSQL)
- Create, rename and drop databases (schemas), change collation of database and its tables
- Many databases with the same prefix (`client_a`, `client_b`…) are **grouped** in the sidebar
- **Stored procedures, functions, triggers, events and views** - create from template, edit in SQL editor, drop,
  execute procedure with parameters, create view from query

### SQL console
- Many statements in one run, results in tabs, messages with timing and affected rows
- **Edit and delete rows of results** - SELECT from one table with its primary key, the same SQL preview and confirmation as in data grid
- Run statement under cursor (Ctrl + Enter) or everything (Ctrl + Shift + Enter)
- Query history and saved queries, cancel of running query (KILL QUERY / pg_cancel_backend)
- SQL completion of tables, columns and keywords (Monaco editor)
- **Execution plan as tree** - cost, rows and share of every step, full scans marked; **Analyze** shows actual rows and time
- **Parameters** `:name` - values are asked before execution
- **Inspections** - UPDATE / DELETE without WHERE is underlined and needs confirmation (every change
  with **Confirm every change** of connection), unknown tables and columns are underlined

![SQL console of Flase](docs/screenshot-sql-console.png)

### Import / export
- Streamed **SQL dump** of databases and tables (also **gzip**) - structure and data, structure only or data only
  **per table**, progress with rows and size, cancel; data as INSERT, INSERT IGNORE, **upsert** or UPDATE by primary key,
  one row per INSERT, TRUNCATE before data
- SQL and **CSV import** with progress, column mapping and preview, stop on error
- Export as text in the browser (like phpMyAdmin "view output as text") and import of pasted text

### Server
- **Live monitor** - connections, queries per second, traffic, cache hit ratio, slow queries with charts
- **Status variables** and **server variables** with change (SET GLOBAL / SET PERSIST / ALTER SYSTEM) and SQL preview
- **Advisor** - checks of buffer pool, connections, temporary tables, slow log, idle transactions, checkpoints...
- Character sets, collations, storage engines; PostgreSQL databases, access methods and extensions
- **Replication** - replicas / standbys, lag, slots, publications, binary logs with events, WAL files

### More
- **Visual query builder** - tables and joins on canvas, columns with filters, sort and aggregates, live SQL
- **ER diagram** of a database with movable layout, SVG export and drawing of relations (foreign keys)
- **Virtual relations** - relations of tables and views without a foreign key, drawn in ER diagram and used for joins of
  query builder; own ones in the browser or [shared](#shared-virtual-relations) by all users of the database
- **Comments of columns** in ER diagram and query builder - columns shown by name, comment or both
- **Schema compare** - differences of two databases (also on other servers) and migration script of target
- **Users and privileges** - accounts, roles and GRANTs of MySQL, MariaDB and PostgreSQL
- Processlist with kill of queries, search across all tables of a database
- **Dark and light theme**, keyboard shortcuts (F1 shows all of them)
- Several servers open at once in the sidebar, tabs colored by connection
- PostgreSQL tree like pgAdmin - databases, schemas, tables (connection without database in DSN)
- **State survives reload** - open tabs (with query, sort and filter of tables and text of SQL console), open servers and databases
- **Remember password** in the browser - encrypted (AES-GCM) with a key the page cannot read, never stored on the server
- **TLS / SSL** connections to the database (`sslmode` in DSN, own CA, client certificates)
- **SSH tunnel** - database reachable only from a bastion / jump host (password, private key or key file of the server,
  host key confirmed at first connection) - phpMyAdmin cannot do this

![New connection](docs/screenshot-new-connection.png)

## Performance compared with other web database tools

Time from click (or run of query) to rendered rows, measured in Chromium (Playwright, headless, window 1920 x 1080)
on the same MariaDB 11.4 and PostgreSQL 17 tables, median of 7 runs after a warm-up run, AMD Ryzen 5 3600.
Flase 0.12.1, phpMyAdmin 5.2.3, pgAdmin 4 9.18, Adminer 6.3.0, CloudBeaver 26.2.5 (official Docker images).
Method, setup and all values (CPU time, DOM elements, JS heap, data received): **[flase.dev/benchmark.html](https://flase.dev/benchmark.html)**,
features of the tools compared: **[flase.dev/benchmark.html#features](https://flase.dev/benchmark.html#features)**.

| Test | Flase | phpMyAdmin | pgAdmin 4 | Adminer | CloudBeaver |
|---|---:|---:|---:|---:|---:|
| Open table, MariaDB, 100 rows x 50 columns | **146 ms** | 1,207 ms | - | 295 ms | 3,041 ms |
| Table with 20 foreign keys, MariaDB, 100 rows | **206 ms** | 1,136 ms | - | 227 ms | 2,102 ms |
| SQL query, MariaDB, 1000 rows x 50 columns | **228 ms** | 13,631 ms | - | 1,710 ms | 1,696 ms |
| Open table, PostgreSQL, 100 rows x 50 columns | **175 ms** | - | 2,003 ms | 371 ms | 2,961 ms |
| Table with 20 foreign keys, PostgreSQL, 100 rows | **208 ms** | - | 2,007 ms | 241 ms | 2,027 ms |
| SQL query, PostgreSQL, 1000 rows x 50 columns | **220 ms** | - | 356 ms | 1,603 ms | 1,756 ms |

| Resources | Flase | phpMyAdmin | pgAdmin 4 | Adminer | CloudBeaver |
|---|---:|---:|---:|---:|---:|
| Server RAM, idle (`docker stats`) | 30 MB | 26 MB | 243 MB | 19 MB | 303 MB |
| Start of container until it answers | 0.4 s | 0.3 s | 15.5 s | 0.2 s | 2.8 s |
| Docker image | 377 MB | 821 MB | 791 MB | 173 MB | 1,140 MB |
| Browser memory (JS heap), open table | 9.0 MB | 8.6 MB | 80.9 MB | 2.0 MB | 62.5 MB |

- Flase renders only visible rows and columns, so the size of the page stays the same for 100 and 1000 rows -
  phpMyAdmin and Adminer build the whole HTML table, their cost grows with every row.
- Flase sends rows as JSON over WebSocket - more bytes than compressed HTML, but rendered without layout of the
  whole table.

Reproduce: run the tools in Docker network `flase_default` (Flase on port 3010, phpMyAdmin 8090, Adminer 8091,
pgAdmin 8092, CloudBeaver 8093) and
`docker run --rm --network host -v $PWD/tests/ui:/pw -w /pw mcr.microsoft.com/playwright:v1.49.1-noble node bench-tools.js 7`
(script [tests/ui/bench-tools.js](tests/ui/bench-tools.js)).

## Quick start (Docker)

```bash
docker run -d --name flase -p 3001:3001 -e JWT_SECRET=$(openssl rand -hex 32) backen/flase:latest
```

Open http://localhost:3001 and add a connection, for example `mysql://db-host:3306`, `mariadb://db-host:3306`
or `postgresql://db-host:5432/database` - compatible engines have own schemes: `tidb://db-host` (port 4000),
`cockroachdb://db-host/database` (26257), `yugabytedb://db-host/database` (5433). PostgreSQL connection with database in DSN shows schemas of the database;
without database (`postgresql://db-host:5432`) it shows all databases of the server with their schemas, like pgAdmin. Passwords are not stored on the server; optionally they can be remembered in the browser
(encrypted with a non-extractable key of the browser, available over HTTPS or localhost).

![Connecting to a database and listing its tables](docs/tutorial-connect.gif)

### docker compose

```yaml
services:
  flase:
    image: backen/flase:latest
    ports:
      - "3001:3001"
    environment:
      JWT_SECRET: change-me-to-a-long-random-string
      # connections defined by administrator (optional)
      FLASE_CONNECTIONS: >-
        [{"name": "Shop production", "dsn": "mysql://10.0.0.5:3306", "username": "app", "readOnly": true, "color": "#d9534f"},
         "postgresql://10.0.0.6:5432/reports"]
      # users can use only connections above
      FLASE_ALLOW_CUSTOM_CONNECTIONS: "false"
```

## Secure connection (TLS / SSL)

Encryption of the connection between Flase server and the database is set in the query of DSN
(the new connection form has a section for it):

| `sslmode` | Meaning |
|---|---|
| `disable` (default) | not encrypted - only for local / private network |
| `require` | encrypted, certificate of the database server is not checked |
| `verify-ca` | encrypted, certificate must be signed by a trusted CA |
| `verify-full` | `verify-ca` and host name of DSN must match the certificate - the safest |

```text
postgresql://db.example.com:5432/shop?sslmode=verify-full
mysql://db.example.com:3306?sslmode=verify-ca&sslrootcert=company-ca.pem
mysql://db.example.com:3306?ssl-mode=REQUIRED                                  # MySQL names work too
postgresql://db:5432/shop?sslmode=verify-full&sslrootcert=ca.pem&sslcert=client.pem&sslkey=client.key
```

Without `sslrootcert` the CAs trusted by Node.js are used (enough for most cloud databases with public certificates).
A certificate given without `sslmode` turns TLS on: `verify-ca` with `sslrootcert`, otherwise `require`.
Certificate files are read only from `FLASE_CERT_DIR` (`/app/certs` in the image: `-v ./certs:/app/certs:ro`),
so a DSN typed in the browser cannot read other files of the server.

## SSH tunnel

When the database is reachable only from another machine (bastion, jump host, the database server itself with the port
closed to the outside), turn on **SSH tunnel** in the connection form. Flase server logs in to the SSH server and every
database connection goes through it - the host in DSN is then the address of the database **as seen from the SSH
server** (often `127.0.0.1`).

- Login to SSH by password, by private key (loaded from a file of your computer or pasted; sent with login like
  a password, kept only when you choose to remember passwords) or by a key file on the Flase server
  (`FLASE_SSH_KEY_DIR`); encrypted keys with passphrase
- **Host key** of the SSH server is shown at first connection (`SHA256:...`, compare with
  `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`) and saved after you confirm it - a changed key stops
  the connection with a warning
- TLS of the database works inside the tunnel too; SSH connection is closed with idle database connections and
  opened again with the next query, a lost SSH connection is opened again automatically

Predefined connection with a tunnel - settings and secrets stay on the server, the browser never sees them:

```json
[{"name": "Shop production", "dsn": "mysql://127.0.0.1:3306", "username": "app",
  "ssh": {"host": "bastion.example.com", "port": 22, "username": "deploy", "keyFile": "id_ed25519",
          "passphrase": "optional", "hostKey": "SHA256:..."}}]
```

`password` can be used instead of `keyFile`. `hostKey` is required for predefined connections - a failed login prints
the fingerprint to the log of the server and to the user.

## Configuration

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3001` | Port of the server (application, API and websocket) |
| `JWT_SECRET` | random at start | Secret of session tokens. Set it when more instances run behind a load balancer |
| `JWT_TOKEN_EXPIRE` | `1h` | Lifetime of a session token (it is refreshed while the application is open) |
| `IDLE_CONNECTION_RELEASE_SECONDS` | `30` | Database connections of a closed browser are released after this time |
| `FLASE_CONNECTIONS` | - | JSON array of predefined connections: a DSN string or an object with `name`, `dsn`, `username`, `readOnly`, `color`, `confirmChanges`, `ssh` |
| `FLASE_ALLOW_CUSTOM_CONNECTIONS` | `true` | `false` = users can use only predefined connections |
| `FLASE_CERT_DIR` | `/app/certs` | Directory of CA / client certificates for TLS of database connections |
| `FLASE_SSH_KEY_DIR` | `FLASE_CERT_DIR` | Directory of private keys of SSH tunnels (`keyFile`) |
| `FLASE_DATA_DIR` | - | Directory of files stored by Flase ([shared virtual relations](#shared-virtual-relations)), nothing is stored on the server without it |
| `FLASE_CONNECT_TIMEOUT_SECONDS` | `10` | Login to an unreachable database server fails after this time |
| `FLASE_UPLOAD_DIR` | system temp directory | Uploaded import file is kept here while it is imported (as large as the file, deleted at the end) |

Predefined connections are resolved by the server: the address is never taken from the browser and `readOnly`
is enforced for the whole session. Credentials written in a predefined DSN are never sent to the browser.

### Shared virtual relations

Virtual relations are saved in the browser. To share them between users, give Flase a directory on a volume
(`/app/data` of the image is writable for its user):

```bash
docker run -d --name flase -p 3001:3001 -e JWT_SECRET=$(openssl rand -hex 32) \
  -e FLASE_DATA_DIR=/app/data -v flase_data:/app/data backen/flase:latest
```

They are in `relations.json` by address of the database, so everybody who logs in to the same address sees them (a host
name and its IP address are two different addresses). There are no extra accounts or roles: shared relations of a table are
changed by users who can change its structure in the database - `ALTER` privilege in MySQL / MariaDB, owner of the table or
view in PostgreSQL. Users of a read only connection only read them.
One running instance of Flase should use the directory.

The browser of the user needs access to `cdn.jsdelivr.net` (SQL editor), Google Fonts and `tile.openstreetmap.org`
(background of maps, optional); the database is accessed only
by the server.

## Development

```bash
docker compose up          # front on :3000 (also :8070), server on :3001, test MySQL / MariaDB / PostgreSQL
tests/run.sh               # all tests (server + browser), tests/run.sh ui console = only tests with "console"
tests/run.sh image         # build the production image and run browser smoke test against it
```

- `front/` - React 18 + TypeScript (Create React App), Monaco editor
- `server/` - Node.js + Express + WebSocket (express-ws) + TypeScript, drivers `mysql` and `pg`
- `docker/production/Dockerfile` - production image, published to Docker Hub by GitHub Actions on a `v*` tag

Changes of each version are in [CHANGELOG.md](CHANGELOG.md).

## Support

Flase is developed in free time. If it saves you time, you can support it:

- [Buy Me a Coffee](https://buymeacoffee.com/djbacken)
- [buycoffee.to](https://buycoffee.to/djbacken)

Bug reports and ideas are welcome in [GitHub issues](https://github.com/MateuszBochen/flase/issues).

## License

Flase is free software: you can redistribute it and/or modify it under the terms of the
[GNU Affero General Public License](LICENSE) as published by the Free Software Foundation,
either version 3 of the License, or (at your option) any later version (`AGPL-3.0-or-later`).

In short: you can use, modify and share Flase freely, also commercially. When you distribute it or let users interact
with a modified version over a network (e.g. you host it as a service), you must make the source code of your
version available under the same license.

---

*Keywords: phpMyAdmin alternative, Adminer alternative, web database client, MySQL GUI, MariaDB GUI, PostgreSQL GUI,
pgAdmin alternative, database manager, database administration tool, SQL editor, SQL client, self-hosted, Docker, open source.*
