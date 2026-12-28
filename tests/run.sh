#!/usr/bin/env bash
# Flase tests - every test starts with fresh test data.
#
#   tests/run.sh               all tests (server + browser)
#   tests/run.sh server        server tests only (websocket / HTTP API, ~3 min)
#   tests/run.sh ui            browser tests only (~15 min)
#   tests/run.sh ui console    only tests with "console" in the name (works for server too)
#   tests/run.sh image         production image (docker/production/Dockerfile): build, run, browser smoke test
#
# Requires running `docker compose up` (php_flase with server on :3001 and front on :3000,
# flase_mysql, flase_mariadb, flase_postgres, flase_ssh). Tests run in docker containers, nothing is installed on host.
# flase_ssh (docker/ssh) is the SSH server of ssh-test.
# engines-test runs also on TiDB, CockroachDB and YugabyteDB when they are started: docker compose --profile engines up -d
# Not run here (need server with JWT_TOKEN_EXPIRE=20s): server/refresh-test.js, ui/ui-reconnect.js
set -u

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TESTS="$ROOT/tests"
GROUP="${1:-all}"
FILTER="${2:-}"
NODE_IMAGE=node:22.11
PLAYWRIGHT_IMAGE=mcr.microsoft.com/playwright:v1.49.1-noble
# configuration of server for predefined-test (password in DSN must never reach browser)
PREDEFINED_CONNECTIONS='[{"name": "Shop prod", "dsn": "mysql://mariadb:3306", "username": "flase", "readOnly": true, "color": "#d9534f"}, "postgresql://user:secret@postgres:5432/shop", {"name": "bad", "dsn": "ftp://x"}]'

passed=()
failed=()

reset_data() {
  # role and database of the same name - default database of PostgreSQL connection without database in DSN
  docker exec flase_postgres psql -q -U flase -d shop -c "DO \$\$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'flase_owner') THEN CREATE ROLE flase_owner LOGIN PASSWORD 'flase'; END IF; END \$\$;" > /dev/null
  docker exec flase_postgres sh -c "psql -U flase -d shop -Atc \"SELECT 1 FROM pg_database WHERE datname = 'flase_owner'\" | grep -q 1 || psql -q -U flase -d shop -c 'CREATE DATABASE flase_owner OWNER flase_owner'" > /dev/null
  # tables as created by Hibernate / Flyway in application database
  docker exec -i -e PGPASSWORD=flase flase_postgres psql -q -h 127.0.0.1 -U flase_owner -d flase_owner -v ON_ERROR_STOP=1 < "$TESTS/fixtures/postgres-hibernate.sql" 2>&1 | grep -v NOTICE

  docker exec -i flase_mysql mysql -uroot -proot shop < "$TESTS/fixtures/mysql.sql" 2>/dev/null
  docker exec -i flase_mariadb mariadb -uroot -proot shop < "$TESTS/fixtures/mysql.sql"
  docker exec -i flase_mariadb mariadb -uroot -proot shop < "$TESTS/fixtures/mariadb.sql"
  docker exec -i flase_postgres psql -q -U flase -d shop -v ON_ERROR_STOP=1 < "$TESTS/fixtures/postgres.sql" 2>&1 | grep -v NOTICE
}

# tables without foreign key and users: rel_reader only reads, rel_table changes structure of rel_a, rel_role the same by role
relation_data() {
  local tables="CREATE TABLE rel_b (id INT, code VARCHAR(10), title VARCHAR(20), PRIMARY KEY (id, code));
    CREATE TABLE rel_a (id INT PRIMARY KEY, b_id INT, b_code VARCHAR(10), other_id INT);
    INSERT INTO rel_b VALUES (1, 'x', 'first'), (1, 'y', 'second'); INSERT INTO rel_a VALUES (1, 1, 'x', 1), (2, 1, 'y', 1);
    CREATE VIEW rel_view AS SELECT id, b_id, b_code FROM rel_a;"
  for db in "flase_mariadb mariadb" "flase_mysql mysql"; do
    docker exec ${db% *} ${db#* } -uroot -proot shop -e "$tables
      CREATE ROLE rel_group; GRANT SELECT, ALTER ON shop.rel_a TO rel_group; GRANT SELECT ON shop.rel_b TO rel_group;
      CREATE USER rel_reader IDENTIFIED BY 'relpass'; GRANT SELECT ON shop.* TO rel_reader;
      CREATE USER rel_table IDENTIFIED BY 'relpass'; GRANT SELECT, ALTER ON shop.rel_a TO rel_table; GRANT SELECT ON shop.rel_b TO rel_table;
      CREATE USER rel_role IDENTIFIED BY 'relpass'; GRANT rel_group TO rel_role;
      $([ "${db#* }" = mysql ] && echo "SET DEFAULT ROLE ALL TO rel_role" || echo "SET DEFAULT ROLE rel_group FOR rel_role");" 2>&1 | grep -v "Using a password"
  done
  docker exec flase_postgres psql -q -U flase -d shop -v ON_ERROR_STOP=1 -c "$tables
    CREATE ROLE rel_group; CREATE ROLE rel_reader LOGIN PASSWORD 'relpass'; CREATE ROLE rel_table LOGIN PASSWORD 'relpass'; CREATE ROLE rel_role LOGIN PASSWORD 'relpass';
    GRANT rel_group TO rel_role; GRANT rel_group TO rel_table; GRANT USAGE ON SCHEMA public TO rel_group, rel_reader;
    ALTER TABLE rel_a OWNER TO rel_group; GRANT SELECT ON rel_b TO rel_group; GRANT SELECT ON rel_a, rel_b, rel_view TO rel_reader;"
}

relation_cleanup() {
  for db in "flase_mariadb mariadb" "flase_mysql mysql"; do
    docker exec ${db% *} ${db#* } -uroot -proot shop -e "DROP VIEW IF EXISTS rel_view; DROP TABLE IF EXISTS rel_a, rel_b;
      DROP USER IF EXISTS rel_reader, rel_table, rel_role; DROP ROLE IF EXISTS rel_group;" 2>/dev/null
  done
  docker exec flase_postgres psql -q -U flase -d shop -c "DROP VIEW IF EXISTS rel_view; DROP TABLE IF EXISTS rel_a, rel_b;" \
    -c "DO \$\$ DECLARE r text; BEGIN FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN ('rel_reader', 'rel_table', 'rel_role', 'rel_group') LOOP
      EXECUTE 'DROP OWNED BY ' || r; EXECUTE 'DROP ROLE ' || r; END LOOP; END \$\$;" 2>&1 | grep -v NOTICE
}

# extra data some tests expect
prepare() {
  case "$1" in
    relation-test.js|ui-relations.js) relation_cleanup; relation_data ;;
    ui-browse.js) docker exec flase_mariadb mariadb -uroot -proot shop -e "UPDATE edit_test SET note = '' WHERE id = 2;" ;;
    ui-test4.js) docker exec flase_mariadb mariadb -uroot -proot shop -e "TRUNCATE edit_test; INSERT INTO edit_test (name) SELECT CONCAT('row ', a.d*100+b.d*10+c.d+1) FROM digits a, digits b, digits c WHERE a.d*100+b.d*10+c.d < 150 ORDER BY a.d*100+b.d*10+c.d;" ;;
    # many databases around shop (without separator - not grouped by prefix)
    ui-table-list-loader.js) docker exec flase_mariadb mariadb -uroot -proot -e "CREATE DATABASE IF NOT EXISTS emptylist; GRANT ALL ON emptylist.* TO 'flase'@'%';" ;;
    ui-sidebar-fold.js) docker exec flase_mariadb mariadb -uroot -proot -e "$(for i in $(seq -w 1 15); do echo "CREATE DATABASE IF NOT EXISTS afold$i; CREATE DATABASE IF NOT EXISTS zfold$i; GRANT ALL ON afold$i.* TO 'flase'@'%'; GRANT ALL ON zfold$i.* TO 'flase'@'%';"; done)" ;;
    # source and target of schema compare (PostgreSQL schemas are created by the test)
    schema-compare-test.js|ui-schema-compare.js)
      for db in "flase_mariadb mariadb" "flase_mysql mysql"; do
        docker exec ${db% *} ${db#* } -uroot -proot -e "CREATE DATABASE IF NOT EXISTS cmp_src; CREATE DATABASE IF NOT EXISTS cmp_dst; GRANT ALL ON cmp_src.* TO 'flase'@'%'; GRANT ALL ON cmp_dst.* TO 'flase'@'%';" 2>/dev/null
      done
      if [ "$1" = ui-schema-compare.js ]; then
        docker exec flase_mariadb mariadb -uroot -proot -e "
          CREATE TABLE cmp_src.customers (id INT AUTO_INCREMENT PRIMARY KEY, email VARCHAR(150) NOT NULL, city VARCHAR(50));
          CREATE TABLE cmp_src.tags (id INT PRIMARY KEY, name VARCHAR(30));
          CREATE TABLE cmp_dst.customers (id INT AUTO_INCREMENT PRIMARY KEY, email VARCHAR(100) NOT NULL, phone VARCHAR(20));
          CREATE TABLE cmp_dst.legacy (id INT PRIMARY KEY);"
      fi ;;
  esac
}

# data of prepare which other tests must not see
cleanup() {
  case "$1" in
    relation-test.js|ui-relations.js) relation_cleanup ;;
    ui-table-list-loader.js) docker exec flase_mariadb mariadb -uroot -proot -e "DROP DATABASE IF EXISTS emptylist; REVOKE ALL PRIVILEGES ON emptylist.* FROM 'flase'@'%';" ;;
    ui-sidebar-fold.js) docker exec flase_mariadb mariadb -uroot -proot -e "$(for i in $(seq -w 1 15); do echo "DROP DATABASE IF EXISTS afold$i; DROP DATABASE IF EXISTS zfold$i; REVOKE ALL PRIVILEGES ON afold$i.* FROM 'flase'@'%'; REVOKE ALL PRIVILEGES ON zfold$i.* FROM 'flase'@'%';"; done)" ;;
    schema-compare-test.js|ui-schema-compare.js)
      for db in "flase_mariadb mariadb" "flase_mysql mysql"; do
        docker exec ${db% *} ${db#* } -uroot -proot -e "DROP DATABASE IF EXISTS cmp_src; DROP DATABASE IF EXISTS cmp_dst; REVOKE ALL PRIVILEGES ON cmp_src.* FROM 'flase'@'%'; REVOKE ALL PRIVILEGES ON cmp_dst.* FROM 'flase'@'%';" 2>/dev/null
      done ;;
  esac
}

# name, log file - test prints PASS / FAIL lines and ALL PASSED at the end
report() {
  local name="$1" log="$2"
  if grep -q "ALL PASSED" "$log" && ! grep -q "^FAIL" "$log"; then
    passed+=("$name")
    echo "  ok      $name"
  else
    failed+=("$name")
    echo "  FAILED  $name"
    # waiting for / at: locator and line of test which timed out (TimeoutError alone does not tell the step)
    grep -E "^FAIL|Error|error|waiting for |at /pw/|at /t/" "$log" | head -20 | sed 's/^/          /'
  fi
}

selected() {
  [ -z "$FILTER" ] || [[ "$1" == *"$FILTER"* ]]
}

LOGS="$(mktemp -d)"
trap 'rm -rf "$LOGS"' EXIT

if [ "$GROUP" = "all" ] || [ "$GROUP" = "server" ]; then
  echo "Server tests"
  if selected split-test; then
    docker run --rm -v "$ROOT:/repo" -w /repo/server "$NODE_IMAGE" npx ts-node -T ../tests/server/split-test.ts > "$LOGS/split" 2>&1
    report split-test "$LOGS/split"
  fi
  if selected relation-store-test; then
    docker run --rm -v "$ROOT:/repo" -w /repo/server "$NODE_IMAGE" npx ts-node -T ../tests/server/relation-store-test.ts > "$LOGS/relation-store" 2>&1
    report relation-store-test "$LOGS/relation-store"
  fi
  for test in ws-test count-test edit-test structure-test ddl-test search-test console-test transfer-test release-test pg-test database-test server-test foreign-key-test cell-tools-test hibernate-test catalog-test pool-test crash-test schema-compare-test column-comment-test relation-test; do
    selected "$test" || continue
    reset_data
    prepare "$test.js"
    docker run --rm --network flase_default -v "$ROOT/server/node_modules:/nm:ro" -v "$TESTS/server:/t:ro" -e NODE_PATH=/nm \
      "$NODE_IMAGE" node "/t/$test.js" http://php_flase:3001 > "$LOGS/$test" 2>&1
    report "$test" "$LOGS/$test"
    cleanup "$test.js"
  done
  # compatible engines (TiDB, CockroachDB) - only when started: docker compose --profile engines up -d
  if selected engines-test; then
    engines=()
    if docker ps --format '{{.Names}}' | grep -qx flase_tidb; then
      docker run --rm --network flase_default mysql:8.4 mysql -h flase_tidb -P 4000 -uroot \
        -e "CREATE DATABASE IF NOT EXISTS shop; CREATE USER IF NOT EXISTS 'flase'@'%' IDENTIFIED BY 'flase'; GRANT ALL ON *.* TO 'flase'@'%';" > /dev/null 2>&1
      engines+=("tidb://flase_tidb")
    fi
    if docker ps --format '{{.Names}}' | grep -qx flase_cockroach; then
      docker exec flase_cockroach ./cockroach sql --insecure \
        -e "CREATE DATABASE IF NOT EXISTS shop; CREATE USER IF NOT EXISTS flase; GRANT admin TO flase;" > /dev/null 2>&1
      engines+=("cockroachdb://flase_cockroach/shop")
    fi
    if docker ps --format '{{.Names}}' | grep -qx flase_yugabyte; then
      docker exec flase_yugabyte sh -c "bin/ysqlsh -h flase_yugabyte -U yugabyte -tc \"SELECT 1 FROM pg_database WHERE datname = 'shop'\" | grep -q 1 \
        || bin/ysqlsh -h flase_yugabyte -U yugabyte -c 'CREATE DATABASE shop' -c \"CREATE USER flase WITH PASSWORD 'flase' SUPERUSER\"" > /dev/null 2>&1
      engines+=("yugabytedb://flase_yugabyte/shop")
    fi
    if [ ${#engines[@]} -gt 0 ]; then
      docker run --rm --network flase_default -v "$ROOT/server/node_modules:/nm:ro" -v "$TESTS/server:/t:ro" -e NODE_PATH=/nm \
        "$NODE_IMAGE" node /t/engines-test.js http://php_flase:3001 mysql://mariadb postgresql://postgres:5432/shop "${engines[@]}" > "$LOGS/engines-test" 2>&1
      report engines-test "$LOGS/engines-test"
    else
      echo "  skip    engines-test (docker compose --profile engines up -d)"
    fi
  fi
  if selected tls-test; then
    # CA of test MySQL (generated by server) and certificate of test PostgreSQL to certificate directory of server
    mkdir -p "$ROOT/server/certs"
    docker exec flase_mysql cat /var/lib/mysql/ca.pem > "$ROOT/server/certs/mysql-ca.pem"
    docker exec flase_postgres cat /etc/ssl/certs/ssl-cert-snakeoil.pem > "$ROOT/server/certs/postgres-ca.pem"
    docker run --rm --network flase_default -v "$ROOT/server/node_modules:/nm:ro" -v "$TESTS/server:/t:ro" -e NODE_PATH=/nm \
      "$NODE_IMAGE" node /t/tls-test.js http://php_flase:3001 > "$LOGS/tls-test" 2>&1
    report tls-test "$LOGS/tls-test"
  fi
  # SSH tunnel - flase_ssh is the bastion; second server instance (port 3003) with tunnel defined by administrator
  if selected ssh-test; then
    reset_data
    mkdir -p "$ROOT/server/certs"
    docker exec flase_ssh cat /keys/id_ed25519 > "$ROOT/server/certs/ssh-test-key"
    docker exec flase_ssh cat /keys/id_rsa_pass > "$ROOT/server/certs/ssh-test-key-pass"
    host_key=$(docker exec flase_ssh ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub | awk '{print $2}')
    ssh_connections='[{"name": "Behind bastion", "dsn": "mariadb://127.0.0.1:13307/shop", "username": "flase",
      "ssh": {"host": "ssh", "username": "tunnel", "keyFile": "ssh-test-key", "hostKey": "'"$host_key"'"}},
      {"name": "Unknown key", "dsn": "mariadb://127.0.0.1:13307", "ssh": {"host": "ssh", "username": "tunnel", "password": "tunnel"}}]'
    docker exec -d -e PORT=3003 -e FLASE_CONNECTIONS="$ssh_connections" php_flase \
      sh -c 'cd /var/www/html/server && echo $$ > /tmp/flase-ssh.pid && exec node dist/index.js > /tmp/flase-ssh.log 2>&1'
    for i in $(seq 1 50); do docker exec php_flase sh -c "curl -sf http://localhost:3003/api/config > /dev/null" && break; sleep 0.2; done
    docker run --rm --network flase_default -v "$ROOT/server/node_modules:/nm:ro" -v "$TESTS/server:/t:ro" -v "$ROOT/server/certs:/certs:ro" \
      -e NODE_PATH=/nm -e PREDEFINED_URL=http://php_flase:3003 "$NODE_IMAGE" node /t/ssh-test.js http://php_flase:3001 > "$LOGS/ssh-test" 2>&1
    report ssh-test "$LOGS/ssh-test"
    docker exec php_flase sh -c 'kill $(cat /tmp/flase-ssh.pid) 2>/dev/null; rm -f /tmp/flase-ssh.pid'
  fi
  # second server instance (port 3002) with connections defined by administrator, development server is not touched
  if selected predefined-test; then
    reset_data
    docker exec -d -e PORT=3002 -e FLASE_ALLOW_CUSTOM_CONNECTIONS=false -e FLASE_CONNECTIONS="$PREDEFINED_CONNECTIONS" php_flase \
      sh -c 'cd /var/www/html/server && echo $$ > /tmp/flase-predefined.pid && exec node dist/index.js > /tmp/flase-predefined.log 2>&1'
    for i in $(seq 1 50); do docker exec php_flase sh -c "curl -sf http://localhost:3002/api/config > /dev/null" && break; sleep 0.2; done
    docker run --rm --network flase_default -v "$ROOT/server/node_modules:/nm:ro" -v "$TESTS/server:/t:ro" -e NODE_PATH=/nm \
      "$NODE_IMAGE" node /t/predefined-test.js http://php_flase:3002 > "$LOGS/predefined-test" 2>&1
    report predefined-test "$LOGS/predefined-test"
    docker exec php_flase sh -c 'kill $(cat /tmp/flase-predefined.pid) 2>/dev/null; rm -f /tmp/flase-predefined.pid'
  fi
fi

if [ "$GROUP" = "image" ]; then
  echo "Production image"
  docker build -q -f "$ROOT/docker/production/Dockerfile" -t flase:test "$ROOT" > "$LOGS/image-build" 2>&1
  if [ $? -ne 0 ]; then
    report image-build "$LOGS/image-build"
  else
    docker rm -f flase-image-test > /dev/null 2>&1
    docker run -d --name flase-image-test --network flase_default -p 3005:3001 \
      -e FLASE_CONNECTIONS='[{"name": "Maria image", "dsn": "mysql://mariadb:3306", "username": "flase"}]' flase:test > /dev/null
    for i in $(seq 1 50); do curl -sf http://localhost:3005/api/config > /dev/null && break; sleep 0.2; done
    docker run --rm --network host -v "$TESTS/ui:/pw" -w /pw "$PLAYWRIGHT_IMAGE" node ui-image.js http://localhost:3005 > "$LOGS/ui-image" 2>&1
    report ui-image "$LOGS/ui-image"
    docker rm -f flase-image-test > /dev/null 2>&1
  fi
fi

if [ "$GROUP" = "all" ] || [ "$GROUP" = "ui" ]; then
  echo "Browser tests"
  mkdir -p "$TESTS/ui/shots"
  # key of test SSH server for ui-ssh (key file of Flase server)
  mkdir -p "$ROOT/server/certs"
  docker exec flase_ssh cat /keys/id_ed25519 > "$ROOT/server/certs/ssh-test-key" 2>/dev/null
  if [ ! -d "$TESTS/ui/node_modules/playwright" ]; then
    docker run --rm -v "$TESTS/ui:/pw" -w /pw "$PLAYWRIGHT_IMAGE" npm install --no-audit --no-fund > /dev/null 2>&1
  fi
  # file and arguments
  for test in "ui-test5.js 0" "ui-test.js 0" "ui-test.js 1" "ui-test2.js 0" "ui-test3.js 0" "ui-test4.js 0" "ui-structure.js 0" \
    "ui-ddl.js 0" "ui-browse.js 0" "ui-copy.js 0" "ui-deselect.js 0" "ui-value.js 0" "ui-completion.js 0" "ui-search.js 0" \
    "ui-console.js 0" "ui-transfer.js 0" "ui-postgres.js" "ui-edit-popup.js" "ui-column-resize.js" "ui-new-connection.js" "ui-sidebar.js" "ui-predefined.js" "ui-restore.js" "ui-multi-window.js" "ui-multi-connections.js" "ui-tab-drag.js" "ui-password.js" "ui-connection-edit.js" "ui-ssh.js" "ui-database.js" "ui-database-groups.js" "ui-server.js" "ui-query-builder.js" "ui-column-comments.js mariadb" "ui-column-comments.js mysql" "ui-column-comments.js postgres" "ui-relations.js mariadb" "ui-relations.js mysql" "ui-relations.js postgres" "ui-export-chart.js" "ui-display.js" "ui-catalogs.js" "ui-save-shortcut.js" "ui-row-identity.js mariadb" "ui-row-identity.js postgres" "ui-table-filter.js" "ui-multi-sort.js mariadb" "ui-multi-sort.js postgres" "ui-open-tables.js" "ui-sidebar-height.js" "ui-robustness.js" "ui-blob-download.js mariadb" "ui-blob-download.js postgres" "ui-binary-edit.js mariadb" "ui-binary-edit.js postgres" "ui-connection-state.js" "ui-uuid.js mariadb" "ui-uuid.js mysql" "ui-uuid.js postgres" "ui-perf.js mysql" "ui-perf.js postgres" "ui-long-text.js" "ui-count.js" "ui-sidebar-fold.js" "ui-table-list-loader.js" "ui-timing-hidden.js" "ui-sql-tools.js mariadb" "ui-sql-tools.js mysql" "ui-sql-tools.js postgres" "ui-console-edit.js mariadb" "ui-console-edit.js mysql" "ui-console-edit.js postgres" "ui-console-labels.js mariadb" "ui-console-labels.js mysql" "ui-console-labels.js postgres" "ui-schema-compare.js" "ui-session-expired.js" "ui-reveal-tab.js"; do
    file="${test%% *}"
    selected "$file" || continue
    reset_data
    prepare "$file"
    log="$LOGS/${test// /_}"
    docker run --rm --network host -v "$TESTS/ui:/pw" -w /pw -e SHOTS=/pw/shots "$PLAYWRIGHT_IMAGE" node $test > "$log" 2>&1
    report "$test" "$log"
    cleanup "$file"
  done
fi

reset_data
echo
echo "${#passed[@]} passed, ${#failed[@]} failed"
[ ${#failed[@]} -eq 0 ]
