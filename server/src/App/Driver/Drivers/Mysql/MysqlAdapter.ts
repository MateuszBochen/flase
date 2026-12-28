import DriverInterface from '../../DriverInterface';
import DatabaseInterface from '../../Interface/Data/DatabaseInterface';
import {Observable} from 'rxjs';
import {Pool, PoolConnection, QueryError} from 'mysql2';
import RecordType from '../../../../Driver/Type/Data/RecordType';
import ColumnInterface from '../../Interface/Data/ColumnInterface';
import SelectFromType from '../../../../Driver/Type/Data/SelectFromType';
import MysqlColumnReference from './Type/MysqlColumnReference';
import ReferenceTableInterface from '../../Interface/Data/ReferenceTableInterface';
import TableInformationInterface from '../../Interface/Data/TableInformationInterface';
import ConnectionRequestInterface from '../../../Connection/Interface/ConnectionRequestInterface';
import {ParsedDsn} from '@soluble/dsn-parser';
import DriverSessionInterface from '../../DriverSessionInterface';
import MysqlSession, {MYSQL_FOREIGN_KEY_CHECKS_OFF} from './MysqlSession';
import ReadOnlyGuard, {ReadOnlyRuleType} from '../../Query/ReadOnlyGuard';
import {ForeignKeyChecksOffInterface} from '../../ForeignKeyChecks';
import MysqlDdlBuilder from './MysqlDdlBuilder';
import ProcessInterface from '../../Interface/Data/ProcessInterface';
import MysqlDumper from './MysqlDumper';
import {DumpOptionsInterface} from '../../Interface/Data/TransferInterface';
import SelectAnalyser from '../../Query/SelectAnalyser';
import MysqlUsers from './MysqlUsers';
import {UserManagerInterface} from '../../Interface/Data/UserInterface';
import SqlDialectType from '../../Query/SqlDialectType';
import {StructureChangeType} from '../../Interface/Data/StructureChangeInterface';
import {DatabaseSearchResultInterface, SearchModeType} from '../../Interface/Data/DatabaseSearchInterface';
import TableInterface from '../../Interface/Data/TableInterface';
import RowChangeInterface, {RowValuesType} from '../../Interface/Data/RowChangeInterface';
import RowChangeStatementInterface from '../../Interface/Data/RowChangeStatementInterface';
import TableStructureInterface, {
  StructureColumnInterface,
  StructureForeignKeyInterface,
  StructureIndexInterface,
  StructureTableInfoInterface,
  StructureTriggerInterface,
} from '../../Interface/Data/TableStructureInterface';
import {deserializeBinaryValue, deserializeBinaryWriteValues} from '../BinaryValue';
import {nodeTlsOptions, tlsOfDsn} from '../../Tls/DsnTls';
import Settings from '../../../Settings/Settings';
import {installMysqlTlsIdentityCheck} from './MysqlTlsIdentity';
import {closeConnectionNow, failWithConnection} from './MysqlConnectionClose';
import MysqlDatabaseOperations from './MysqlDatabaseOperations';
import SshTunnel from '../../Ssh/SshTunnel';
import MysqlServerAdmin from './MysqlServerAdmin';
import {ServerAdminInterface} from '../../Interface/Data/ServerInterface';
import {
  BinaryValueRequestInterface,
  BinaryValueResultInterface,
  FindReplaceRequestInterface,
  FindReplaceResultInterface,
  MAX_BINARY_VALUE_BYTES,
  mimeTypeOf,
} from '../../Interface/Data/CellToolsInterface';
import {DatabaseObjectsInterface, ObjectRefInterface, ServerOptionsInterface} from '../../Interface/Data/DatabaseObjectsInterface';
import {DatabaseOperationType, MaintenanceResultInterface} from '../../Interface/Data/DatabaseOperationInterface';
import {DumpProgressCallbackType} from '../../../Transfer/DumpParts';
import {MYSQL_SYNTAX} from './MysqlSyntax';
import DriverFeaturesInterface from '../../DriverFeaturesInterface';
import serverAddress from '../../serverAddress';
import {alterableTables} from './MysqlGrants';
import {TableAccessInterface} from '../../../Relations/VirtualRelationInterface';
const mysql = require('mysql2');

/** idle connection of pool is closed by driver after this time */
const IDLE_CONNECTION_MS = 10 * 60 * 1000;

/** statements refused on read only connection - besides rules of read only mode common to all databases */
const READ_ONLY_RULES: ReadOnlyRuleType[] = [
  // text of statement built at run time cannot be checked (PREPARE FROM 'text' is checked as text)
  [/\bprepare\b[\s\S]*?\bfrom\s+@|\bexecute\s+immediate\b/i, 'statement built at run time cannot be executed'],
  [/^\s*kill\b/i, 'processes cannot be stopped'],
  [/\binto\s+(outfile|dumpfile)\b/i, 'files cannot be written'],
];
const { Parser } = require('node-sql-parser');

class MysqlAdapter implements DriverInterface {
  readonly dialect: SqlDialectType = 'mysql';
  readonly syntax = MYSQL_SYNTAX;
  readonly features: DriverFeaturesInterface = {columnPosition: true, databasesAboveSchemas: false};
  private consoleLog = true;
  /** short queries (structure, lists, DDL) - never held while waiting for other connection */
  private pool: Pool | null = null;
  /**
   * sessions of tabs (select, console, import) and dumps - they hold connection and meanwhile load structure of tables
   * from the other pool; in one pool many tabs at once would take all connections and wait for each other forever
   */
  private sessionPool: Pool | null = null;
  /** credentials were verified and disconnect was not called */
  private connected = false;
  private keepaliveIntervalId: NodeJS.Timeout | null = null;
  private connectionData: ConnectionRequestInterface;
  private parser: typeof Parser;
  private analyser: SelectAnalyser;
  private dsnOptions: ParsedDsn;
  /** database behind SSH server - pools connect to local end of tunnel */
  private tunnel: SshTunnel | null = null;

  constructor(connectionData: ConnectionRequestInterface, dsnOptions: ParsedDsn) {
    this.connectionData = connectionData;
    this.parser = new Parser();
    this.analyser = new SelectAnalyser(this.parser, this.syntax);
    this.dsnOptions = dsnOptions;
  }

  async connect(): Promise<DriverInterface> {
    const {ssh} = this.connectionData.connectionData;
    this.tunnel = await SshTunnel.open(ssh, this.connectionData.userData.ssh, {host: this.dsnOptions.host, port: this.dsnOptions.port || 3306});
    return this.connectToDatabase().catch((e) => {
      this.tunnel?.close();
      this.tunnel = null;
      throw e;
    });
  }

  private connectToDatabase(): Promise<DriverInterface> {
    const pool = this.createPool();

    // check credentials with first connection
    return new Promise((resolve, reject) => {
      pool.getConnection((err: NodeJS.ErrnoException | null, connection: PoolConnection) => {
        if (err) {
          this.log(err);
          pool.end();
          // other server (e.g. PostgreSQL) on the port accepts connection but never sends MySQL handshake
          if (err.code === 'ETIMEDOUT' || err.code === 'PROTOCOL_SEQUENCE_TIMEOUT' || /^Handshake inactivity timeout/.test(err.message)) {
            err.message = `Server did not answer as MySQL / MariaDB in ${Math.round(Settings.getConnectTimeoutMs() / 1000)} s - check port and driver of DSN (${err.message})`;
          }
          reject(err);
          return;
        }
        connection.release();

        this.pool = pool;
        this.connected = true;
        this.keepaliveIntervalId = setInterval(this.keepalive, 1000 * 60 * 5);
        this.warmUpSessionPool();
        resolve(this);
      });
    });
  }

  users(): UserManagerInterface {
    return new MysqlUsers((sql, params) => this.queryRows(sql, params));
  }

  server(): ServerAdminInterface {
    return new MysqlServerAdmin((sql, params) => this.queryRows(sql, params), () => this.isMariaDb());
  }

  disconnect(): void {
    this.connected = false;
    if (this.keepaliveIntervalId) {
      clearInterval(this.keepaliveIntervalId);
      this.keepaliveIntervalId = null;
    }
    this.releaseConnections();
    this.tunnel?.close();
    this.tunnel = null;
  }

  releaseConnections(): void {
    [this.pool, this.sessionPool].forEach((pool) => pool?.end((err) => err && this.log(err)));
    this.pool = null;
    this.sessionPool = null;
    // SSH connection of idle session too - opened again with next pool connection
    this.tunnel?.release();
  }

  private createPool(): Pool {
    // throws for invalid sslmode / certificate - login reports it
    const dsnTls = tlsOfDsn(this.dsnOptions.params);
    const tlsOptions = nodeTlsOptions(dsnTls);
    if (dsnTls.mode === 'verify-full') {
      installMysqlTlsIdentityCheck();
    }
    const address = this.tunnel?.address();
    return mysql.createPool({
      host: address?.host ?? this.dsnOptions.host,
      ssl: tlsOptions ? {...tlsOptions, ...(dsnTls.mode === 'verify-full' ? {expectedHost: this.dsnOptions.host} : {})} : undefined,
      // undefined falls back to the driver default (3306)
      port: address?.port ?? this.dsnOptions.port,
      user: this.connectionData.userData.username,
      password: this.connectionData.userData.password,
      connectTimeout: Settings.getConnectTimeoutMs(),
      // caching_sha2_password (default of MySQL 8.4) without TLS needs RSA public key of server for the first login
      // after restart of server / change of password - fetched from server as mysqlnd of phpMyAdmin does
      allowPublicKeyRetrieval: true,
      multipleStatements: true,
      connectionLimit: 5,
      // idle connections stay open (driver closes them after 60 s) - the session releases them after
      // IDLE_CONNECTION_RELEASE_SECONDS, opening of connection costs round trips of handshake with remote database
      maxIdle: 5,
      idleTimeout: IDLE_CONNECTION_MS,
      // JSON as it is in database (driver parses it to object by default)
      jsonStrings: true,
      // values must stay as they are in database - dates without timezone shift, big numbers without rounding
      dateStrings: true,
      supportBigNumbers: true,
      bigNumberStrings: true,
    });
  }

  /** sessions running for tabs - cancel kills their query */
  private readonly runningSessions = new Map<string, MysqlSession>();

  openSession(database: string | null, tabId?: string): Promise<DriverSessionInterface> {
    return new Promise((resolve, reject) => {
      this.getSessionPool().getConnection((err: NodeJS.ErrnoException | null, connection: PoolConnection) => {
        if (err) {
          reject(err);
          return;
        }

        const createSession = () => {
          const session = new MysqlSession(connection, this.analyser, tabId ? () => {
            if (this.runningSessions.get(tabId) === session) {
              this.runningSessions.delete(tabId);
            }
          } : undefined);
          if (tabId) {
            this.runningSessions.set(tabId, session);
          }
          return session;
        };

        const done = (useErr: QueryError | null | undefined) => {
          if (useErr) {
            connection.release();
            reject(useErr);
            return;
          }
          resolve(createSession());
        };

        // pooled connection keeps database, SET variables (sql_mode, FOREIGN_KEY_CHECKS, @x) and temporary tables
        // of previous session - every session starts with clean connection
        // database is selected by the same command (no USE - one round trip less with remote database)
        connection.changeUser(database ? {database} : {}, done);
      });
    });
  }

  async cancel(tabId: string): Promise<boolean> {
    const session = this.runningSessions.get(tabId);
    const threadId = session?.threadId;
    if (!session || !threadId) {
      return false;
    }
    // import checks it between statements, KILL stops the running one
    session.markCancelled();
    // must run on other connection - the session connection is busy with the query
    await this.queryRows('KILL QUERY ?', [threadId]);
    return true;
  }

  get address(): string {
    return serverAddress(this.dialect, this.dsnOptions, this.connectionData.connectionData.ssh);
  }

  async getTableAccess(databaseName: string): Promise<TableAccessInterface> {
    const [tables, grants] = await Promise.all([
      this.queryRows('SELECT `TABLE_NAME` AS `name` FROM `information_schema`.`TABLES` WHERE `TABLE_SCHEMA` = ?', [databaseName]),
      this.queryRows('SHOW GRANTS'),
    ]);
    const visible = tables.map((row: any) => String(row.name));
    return {visible, alterable: alterableTables(grants.map((row: any) => String(Object.values(row)[0])), databaseName, visible)};
  }

  /** MySQL has no level above databases */
  async getCatalogs(): Promise<null> {
    return null;
  }

  async getProcessList(): Promise<ProcessInterface[]> {
    // connections of pools of the driver (queue with toArray)
    const ownThreads = new Set<number>([this.pool, this.sessionPool]
      .flatMap((pool) => (pool as any)?._allConnections?.toArray() || [])
      .map((connection: any) => connection.threadId));
    const rows = await this.queryRows('SHOW FULL PROCESSLIST');
    return rows.map((row) => ({
      id: Number(row.Id),
      user: row.User,
      host: row.Host,
      db: row.db,
      command: row.Command,
      time: Number(row.Time),
      state: row.State || null,
      info: row.Info,
      own: ownThreads.has(Number(row.Id)),
    }));
  }

  dump(options: DumpOptionsInterface, write: (text: string) => Promise<void>, onProgress?: DumpProgressCallbackType): Promise<{tables: number, rows: number, withoutPrimaryKey?: string[]}> {
    return new MysqlDumper(this.getSessionPool(), options, onProgress).dump(write);
  }

  buildInsertStatement(database: string, table: string, columns: string[], rows: (string | null)[][]): string {
    return mysql.format('INSERT INTO ??.?? (??) VALUES ?', [database, table, columns, rows]);
  }

  async killProcess(id: number, connection: boolean): Promise<void> {
    if (!Number.isInteger(id) || id <= 0) {
      throw new Error('Invalid process id');
    }
    await this.queryRows(connection ? 'KILL CONNECTION ?' : 'KILL QUERY ?', [id]);
  }

  getListOfDatabases():Observable<DatabaseInterface> {
    const query = 'SHOW DATABASES';
    return new Observable(observer => {
      this.streamQueryResults(query).subscribe({
        next: (record) => observer.next({name: `${record.Database}`}),
        error: (error) => observer.error(error),
        complete: () => observer.complete(),
      });
    });
  }

  getListOfTablesInDatabase(databaseName:string): Observable<TableInformationInterface> {
    const showTablesQuery = mysql.format('SHOW FULL TABLES FROM ??', [databaseName]);
    this.log('Show tables');

    return new Observable(observer => {
      const tableNames: string[] = [];
      const views = new Set<string>();
      // columns and keys of all tables by two queries - they were three queries per table, which filled the pool
      // (5 connections) for seconds with remote database and the first opened table waited behind them
      const structure = this.structureOfDatabase(databaseName);
      structure.catch(() => undefined);

      this.streamQueryResults(showTablesQuery).subscribe({
        next: (record) => {
          // name of table and Table_type (BASE TABLE, VIEW, SYSTEM VIEW, SEQUENCE)
          const [name, type] = Object.values(record);
          const tableName = `${name}`;
          tableNames.push(tableName);
          if (/VIEW/.test(`${type}`)) views.add(tableName);
          // send empty object to short loading
          observer.next({
            tableName: tableName,
            columns: [],
            preload: true,
            dataBaseName: databaseName,
            primaryColumns: [],
            uniqueColumns: [],
            view: views.has(tableName) ? 'view' : undefined,
          });
        },
        error: (error) => observer.error(error),
        complete: () => {
          structure.then((tables) => {
            tableNames.forEach((tableName) => {
              const table = tables.get(tableName);
              const columns = table?.columns ?? [];
              observer.next({
                tableName: tableName,
                columns,
                preload: false,
                dataBaseName: databaseName,
                primaryColumns: columns.filter((column) => table!.primary.has(column.name)),
                uniqueColumns: [],
                view: views.has(tableName) ? 'view' : undefined,
              });
            });
            observer.complete();
          }).catch((error) => observer.error(error));
        },
      });
    });
  }

  /** columns (as SHOW COLUMNS of every table) and names of primary key columns of all tables of the database */
  private async structureOfDatabase(databaseName: string): Promise<Map<string, {columns: ColumnInterface[], primary: Set<string>}>> {
    const [columnRows, keyRows, isMariaDb] = await Promise.all([
      this.queryRows(
        'SELECT `TABLE_NAME`, `COLUMN_NAME`, `COLUMN_TYPE`, `IS_NULLABLE`, `COLUMN_KEY`, `COLUMN_DEFAULT`, `EXTRA`, `COLUMN_COMMENT`'
        + ' FROM `information_schema`.`COLUMNS` WHERE `TABLE_SCHEMA` = ? ORDER BY `TABLE_NAME`, `ORDINAL_POSITION`',
        [databaseName],
      ),
      this.queryRows(
        'SELECT `TABLE_NAME`, `CONSTRAINT_NAME`, `COLUMN_NAME`, `REFERENCED_TABLE_SCHEMA`, `REFERENCED_TABLE_NAME`, `REFERENCED_COLUMN_NAME`'
        + ' FROM `information_schema`.`KEY_COLUMN_USAGE`'
        + " WHERE `TABLE_SCHEMA` = ? AND (`REFERENCED_TABLE_NAME` IS NOT NULL OR `CONSTRAINT_NAME` = 'PRIMARY')",
        [databaseName],
      ),
      this.isMariaDb(),
    ]);
    const tables = new Map<string, {columns: ColumnInterface[], primary: Set<string>, references: ReferenceTableInterface[]}>();
    const tableOf = (name: string) => {
      if (!tables.has(name)) tables.set(name, {columns: [], primary: new Set(), references: []});
      return tables.get(name)!;
    };
    keyRows.forEach((row: any) => {
      if (row.REFERENCED_TABLE_NAME) {
        tableOf(row.TABLE_NAME).references.push(MysqlAdapter.toReference(row, databaseName));
      } else {
        tableOf(row.TABLE_NAME).primary.add(row.COLUMN_NAME);
      }
    });
    columnRows.forEach((row: any) => {
      const table = tableOf(row.TABLE_NAME);
      table.columns.push(this.toColumn(databaseName, {table: row.TABLE_NAME}, {
        Field: row.COLUMN_NAME,
        Type: row.COLUMN_TYPE,
        Null: row.IS_NULLABLE,
        Key: row.COLUMN_KEY,
        Default: MysqlAdapter.showColumnsDefault(row.COLUMN_DEFAULT, isMariaDb),
        Extra: row.EXTRA,
        Comment: row.COLUMN_COMMENT,
      }, table.references));
    });
    return tables;
  }

  /**
   * COLUMN_DEFAULT of information_schema as Default of SHOW COLUMNS - MariaDB quotes literals ('abc') and writes
   * DEFAULT NULL as text NULL there, MySQL has the same value in both
   */
  private static showColumnsDefault(value: string | null, isMariaDb: boolean): string | null {
    if (!isMariaDb || value === null) {
      return value;
    }
    if (value === 'NULL') {
      return null;
    }
    const quoted = /^'([\s\S]*)'$/.exec(value);
    return quoted ? quoted[1].replace(/''/g, "'").replace(/\\(.)/g, (_match, char) => ({n: '\n', t: '\t', r: '\r', '0': '\0', Z: '\x1a'} as any)[char] ?? char) : value;
  }

  getSelectFromTypeFromQuery(query:string): SelectFromType[]
  {
    return this.analyser.getFrom(query);
  }

  getColumnsOfTable(databaseName: string, selectFromType:SelectFromType): Promise<ColumnInterface[]> {
    const showColumnsQuery = mysql.format('SHOW COLUMNS FROM ??.??', [databaseName, selectFromType.table]);
    const columnsOfTable = new Promise<any[]>((resolve, reject) => {
      this.getPool().query(showColumnsQuery, (err: QueryError | null, columns: any) => err ? reject(err) : resolve(columns));
    });
    // both queries at once (two connections of pool) - with remote database one round trip instead of two
    const references = this.getReferencesColumns(databaseName, selectFromType.table);
    references.catch(() => undefined);

    return new Promise((resolve, reject) => {
      columnsOfTable.then((columns) => {
        references.then((referencesResult) => {
          const newColumns: ColumnInterface[] = [];

          columns.forEach((column: any) => newColumns.push(this.toColumn(databaseName, selectFromType, column, referencesResult)));

          resolve(newColumns);
        }).catch(reject);
      }).catch(reject);
    });
  }

  /** column of the table from a row of SHOW COLUMNS (Comment only when it was loaded) */
  private toColumn(databaseName: string, selectFromType: SelectFromType, column: any, references: ReferenceTableInterface[]): ColumnInterface {
    const type = `${column.Type}`;
    return {
      table: {databaseName, name: selectFromType.table, alias: selectFromType.as},
      autoIncrement: column.Extra === 'auto_increment',
      defaultValue: column.Default,
      name: column.Field,
      key: column.Field,
      orgName: column.Field,
      type,
      enumValues: MysqlAdapter.parseEnumValues(type),
      comment: column.Comment || undefined,
      editable: MysqlAdapter.isEditableType(type) && !/\b(VIRTUAL|STORED) GENERATED\b/i.test(column.Extra || ''),
      nullable: column.Null === 'YES',
      primaryKey: column.Key === 'PRI',
      reference: this.findReference(column.Field, references),
    };
  }

  foreignKeyChecksOff(): ForeignKeyChecksOffInterface {
    return MYSQL_FOREIGN_KEY_CHECKS_OFF;
  }

  /** USE db, USE `db` */
  selectedDatabaseOf(sql: string): string | null {
    const use = /^\s*use\s+(`([^`]+)`|"([^"]+)"|([^`";\s]+))/i.exec(sql);
    return use ? use[2] ?? use[3] ?? use[4] : null;
  }

  refuseOnReadOnly(sql: string): string | null {
    return ReadOnlyGuard.refuseStatement(sql, this.syntax, READ_ONLY_RULES);
  }

  getCountQuery(query: string): string {
    return this.analyser.getCountQuery(query);
  }

  getRowLimitOfQuery(query: string): number | null {
    return this.analyser.getRowLimit(query);
  }

  getEditableTableOfQuery(query: string): {table: SelectFromType | null, reason?: string} {
    return this.analyser.getEditableTable(query);
  }

  buildRowChangeStatements(table: TableInterface, changes: RowChangeInterface[]): RowChangeStatementInterface[] {
    return changes.map((change) => {
      const limit = change.limitOne ? ' LIMIT 1' : '';
      // LIMIT 1 would change any of rows which only look the same
      const matchingRowsSql = change.limitOne && change.partialWhere
        ? mysql.format('SELECT COUNT(*) AS n FROM ??.?? WHERE ', [table.databaseName, table.name]) + MysqlAdapter.buildWhere(change.where)
        : undefined;

      switch (change.kind) {
        case 'update':
          if (!change.values || !Object.keys(change.values).length) {
            throw new Error('Update without values');
          }
          return {
            sql: mysql.format('UPDATE ??.?? SET ? WHERE ', [table.databaseName, table.name, deserializeBinaryWriteValues(change.values)])
              + MysqlAdapter.buildWhere(change.where) + limit,
            expectOneRow: true,
            matchingRowsSql,
          };
        case 'delete':
          return {
            sql: mysql.format('DELETE FROM ??.?? WHERE ', [table.databaseName, table.name])
              + MysqlAdapter.buildWhere(change.where) + limit,
            expectOneRow: true,
            matchingRowsSql,
          };
        case 'insert': {
          const values = deserializeBinaryWriteValues(change.values || {});
          const columns = Object.keys(values);
          return {
            sql: columns.length
              ? mysql.format('INSERT INTO ??.?? (??) VALUES (?)', [table.databaseName, table.name, columns, columns.map((column) => values[column])])
              : mysql.format('INSERT INTO ??.?? () VALUES ()', [table.databaseName, table.name]),
            expectOneRow: false,
          };
        }
        default:
          throw new Error(`Unknown change ${(change as RowChangeInterface).kind}`);
      }
    });
  }

  async getTableStructure(table: TableInterface): Promise<TableStructureInterface> {
    const warnings: string[] = [];
    const db = table.databaseName;
    const name = table.name;
    // missing privileges for one part must not hide the rest
    const load = <T>(part: string, loader: Promise<T>, fallback: T): Promise<T> => loader.catch((e) => {
      warnings.push(`${part}: ${e?.sqlMessage || e?.message || e}`);
      return fallback;
    });

    const info = await load('Table information', this.loadTableInfo(db, name), null);
    if (!info) {
      throw new Error(`Table ${db}.${name} does not exist`);
    }
    const isView = /VIEW/i.test(info.type);

    const [columns, indexes, foreignKeys, referencedBy, triggers, ddl] = await Promise.all([
      load('Columns', this.loadStructureColumns(db, name), []),
      isView ? Promise.resolve([]) : load('Indexes', this.loadIndexes(db, name), []),
      isView ? Promise.resolve([]) : load('Foreign keys', this.loadForeignKeys('k.`TABLE_SCHEMA` = ? AND k.`TABLE_NAME` = ?', db, name), []),
      isView ? Promise.resolve([]) : load('Referenced by', this.loadForeignKeys('k.`REFERENCED_TABLE_SCHEMA` = ? AND k.`REFERENCED_TABLE_NAME` = ?', db, name), []),
      isView ? Promise.resolve([]) : load('Triggers', this.loadTriggers(db, name), []),
      load('DDL', this.loadDdl(db, name), ''),
    ]);

    return {table: {databaseName: db, name}, info, columns, indexes, foreignKeys, referencedBy, triggers, ddl, warnings};
  }

  async buildStructureChangeStatements(table: TableInterface, change: StructureChangeType): Promise<string[]> {
    // generated columns cannot be inserted - copy only real columns
    const copyColumns = change.kind === 'copy' && change.withData
      ? (await this.loadStructureColumns(table.databaseName, table.name))
        .filter((column) => !column.generationExpression)
        .map((column) => column.name)
      : undefined;
    // CONVERT TO CHARACTER SET needs character set of collation
    const charset = change.kind === 'options' && change.collation && change.convert
      ? await this.operations().charsetOf(change.collation)
      : undefined;
    return MysqlDdlBuilder.build(table, change, {copyColumns, charset});
  }

  async findReplace(request: FindReplaceRequestInterface): Promise<FindReplaceResultInterface> {
    const db = request?.table?.databaseName;
    const name = request?.table?.name;
    const columns = await this.getColumnsOfTable(db, {table: name});
    const column = columns.find((item) => item.name === request.column);
    if (!column) {
      throw new Error(`Column ${request.column} does not exist`);
    }
    if (!/char|text/i.test(column.type || '') || /binary|blob/i.test(column.type || '')) {
      throw new Error('Find and replace works with text columns (CHAR, VARCHAR, TEXT)');
    }
    if (typeof request.find !== 'string' || request.find === '') {
      throw new Error('Text to find is required');
    }
    const replace = String(request.replace ?? '');
    const table = mysql.format('??.??', [db, name]);
    const id = mysql.escapeId(column.name);
    const next = mysql.format(request.regex ? 'REGEXP_REPLACE(??, ?, ?)' : 'REPLACE(??, ?, ?)', [column.name, request.find, replace]);
    // comparison of bytes - case of letters counts also with case insensitive collation
    const found = request.regex ? mysql.format('?? REGEXP ?', [column.name, request.find]) : mysql.format('LOCATE(CAST(? AS BINARY), CAST(?? AS BINARY)) > 0', [request.find, column.name]);
    const changed = `${found} AND CAST(${next} AS BINARY) <> CAST(${id} AS BINARY)`;
    const statement = `UPDATE ${table} SET ${id} = ${next} WHERE ${changed}`;
    const keyColumns = columns.filter((item) => item.primaryKey).map((item) => item.name);
    const keyText = (value: any): string | null => value === null || value === undefined ? null : Buffer.isBuffer(value) ? `0x${value.toString('hex')}` : String(value);

    if (!request.dryRun) {
      const result: any = await this.queryRows(statement);
      return {tabId: request.tabId, dryRun: false, statement, count: Number(result.affectedRows), affected: Number(result.affectedRows), keyColumns, rows: []};
    }
    const [[counted], rows] = await Promise.all([
      this.queryRows(`SELECT COUNT(*) AS \`count\` FROM ${table} WHERE ${changed}`),
      this.queryRows(`SELECT ${keyColumns.map((key) => mysql.escapeId(key)).concat([`${id} AS \`__before\``, `${next} AS \`__after\``]).join(', ')} FROM ${table} WHERE ${changed} LIMIT 50`),
    ]);
    return {
      tabId: request.tabId,
      dryRun: true,
      statement,
      count: Number(counted.count),
      keyColumns,
      rows: rows.map((row) => ({key: keyColumns.map((key) => keyText(row[key])), before: keyText(row.__before), after: keyText(row.__after)})),
    };
  }

  async getBinaryValue(request: BinaryValueRequestInterface): Promise<BinaryValueResultInterface> {
    const [row] = await this.queryRows(
      mysql.format('SELECT ?? AS `value` FROM ??.?? WHERE ', [request.column, request.table.databaseName, request.table.name])
        + MysqlAdapter.buildWhere(request.where) + ' LIMIT 1',
    );
    if (!row) {
      throw new Error('Row does not exist anymore');
    }
    const data: Buffer = Buffer.isBuffer(row.value) ? row.value : Buffer.from(String(row.value ?? ''), 'utf8');
    if (data.length > MAX_BINARY_VALUE_BYTES) {
      throw new Error(`Value has ${data.length} bytes - more than ${MAX_BINARY_VALUE_BYTES} bytes are not shown`);
    }
    return {tabId: request.tabId, column: request.column, size: data.length, base64: data.toString('base64'), mimeType: mimeTypeOf(data)};
  }

  private operations(): MysqlDatabaseOperations {
    return new MysqlDatabaseOperations((sql, params) => this.queryRows(sql, params), (sql, params) => this.queryStats(sql, params));
  }

  getDatabaseObjects(database: string): Promise<DatabaseObjectsInterface> {
    return this.operations().getDatabaseObjects(database);
  }

  getServerOptions(): Promise<ServerOptionsInterface> {
    return this.operations().getServerOptions();
  }

  getObjectDdl(database: string, object: ObjectRefInterface): Promise<string> {
    return this.operations().getObjectDdl(database, object);
  }

  buildDatabaseOperationStatements(operation: DatabaseOperationType): Promise<string[]> {
    return this.operations().build(operation);
  }

  async executeDatabaseOperation(operation: DatabaseOperationType, statements: string[]): Promise<MaintenanceResultInterface[]> {
    // CREATE of routine / trigger / event without database name is created in selected database
    const database = 'database' in operation ? operation.database : null;

    if (operation.kind === 'maintenance') {
      const results: MaintenanceResultInterface[] = [];
      await this.runOnOneConnection(null, statements, (rows) => rows.forEach((row) => results.push({
        table: row.Table,
        operation: row.Op,
        type: row.Msg_type,
        message: row.Msg_text,
      })));
      return results;
    }

    if (operation.kind === 'objectDdl' && operation.replace) {
      // DROP + CREATE is not atomic in MySQL - when CREATE fails, previous definition is created again
      const original = await this.getObjectDdl(operation.database, operation.replace).catch(() => null);
      try {
        await this.runOnOneConnection(database, statements);
      } catch (e: any) {
        if (original && e?.statementIndex > 0) {
          const message = e.statementMessage || e.sqlMessage || e.message;
          try {
            await this.runOnOneConnection(database, [original]);
            e.sqlMessage = `${message}. Nothing was changed - previous definition was restored.`;
          } catch (restoreError: any) {
            e.sqlMessage = `${message}. Previous definition could not be restored: ${restoreError?.sqlMessage || restoreError?.message}`;
          }
        }
        throw e;
      }
      return [];
    }

    await this.runOnOneConnection(database, statements);
    return [];
  }

  /**
   * Statements on one connection - session settings (FOREIGN_KEY_CHECKS, selected database) apply to the following
   * statements; connection is reset before it returns to pool.
   */
  private runOnOneConnection(database: string | null, statements: string[], onRows?: (rows: any[]) => void): Promise<void> {
    return new Promise((resolve, reject) => {
      this.getPool().getConnection(async (err: NodeJS.ErrnoException | null, connection: PoolConnection) => {
        if (err) {
          reject(err);
          return;
        }
        const query = (sql: string, params: any[] = []) => new Promise<any>((done, fail) => {
          connection.query(sql, params, (queryError: QueryError | null, rows: any) => queryError ? fail(queryError) : done(rows));
        });
        let failure: any = null;
        try {
          if (database) {
            await query('USE ??', [database]);
          }
          for (let index = 0; index < statements.length; index++) {
            try {
              const rows = await query(statements[index]);
              if (onRows && Array.isArray(rows)) {
                onRows(rows);
              }
            } catch (e: any) {
              e.statementIndex = index;
              e.statementMessage = e?.sqlMessage || e?.message;
              // DDL is committed immediately - tell which statements were already executed
              if (statements.length > 1 && e?.sqlMessage) {
                e.sqlMessage = `${e.sqlMessage}. Executed ${index} of ${statements.length} statements.`;
              }
              throw e;
            }
          }
        } catch (e) {
          failure = e;
        }
        connection.changeUser({}, (resetError) => {
          if (resetError) {
            closeConnectionNow(connection);
          } else {
            connection.release();
          }
          if (failure) {
            reject(failure);
          } else {
            resolve();
          }
        });
      });
    });
  }

  async searchDatabase(
    database: string,
    term: string,
    mode: SearchModeType,
    onResult: (result: DatabaseSearchResultInterface) => void,
  ): Promise<{tables: number, warnings: string[]}> {
    // binary and spatial columns are not searched as text
    const columns = await this.queryRows(
      `SELECT c.\`TABLE_NAME\`, c.\`COLUMN_NAME\`, c.\`DATA_TYPE\`
       FROM \`information_schema\`.\`COLUMNS\` c
       JOIN \`information_schema\`.\`TABLES\` t ON t.\`TABLE_SCHEMA\` = c.\`TABLE_SCHEMA\` AND t.\`TABLE_NAME\` = c.\`TABLE_NAME\`
       WHERE c.\`TABLE_SCHEMA\` = ? AND t.\`TABLE_TYPE\` = 'BASE TABLE'
         AND c.\`DATA_TYPE\` NOT IN ('blob', 'tinyblob', 'mediumblob', 'longblob', 'binary', 'varbinary', 'bit',
           'geometry', 'point', 'linestring', 'polygon', 'multipoint', 'multilinestring', 'multipolygon', 'geometrycollection')
       ORDER BY c.\`TABLE_NAME\`, c.\`ORDINAL_POSITION\``,
      [database],
    );

    const tables = new Map<string, {name: string, isText: boolean}[]>();
    columns.forEach((row) => {
      if (!tables.has(row.TABLE_NAME)) tables.set(row.TABLE_NAME, []);
      tables.get(row.TABLE_NAME)!.push({
        name: row.COLUMN_NAME,
        isText: /char|text|enum|set|json/i.test(row.DATA_TYPE),
      });
    });
    // numbers and dates are compared as text - otherwise 'abc' = 0 matches and invalid date fails the query
    const searched = (column: {name: string, isText: boolean}) => column.isText
      ? mysql.escapeId(column.name)
      : `CAST(${mysql.escapeId(column.name)} AS CHAR)`;

    // LIKE wildcards in term are searched literally
    const pattern = mode === 'exact' ? term : `%${term.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
    const operator = mode === 'exact' ? '=' : 'LIKE';
    const warnings: string[] = [];

    for (const [table, tableColumns] of Array.from(tables.entries())) {
      const counts = tableColumns.map((column, index) => mysql.format(`SUM(${searched(column)} ${operator} ?) AS ??`, [pattern, `c${index}`])).join(', ');
      const where = tableColumns.map((column) => mysql.format(`${searched(column)} ${operator} ?`, [pattern])).join(' OR ');
      try {
        const [row] = await this.queryRows(`SELECT COUNT(*) AS \`total\`, ${counts} FROM ??.?? WHERE ${where}`, [database, table]);
        const rows = Number(row.total);
        if (rows > 0) {
          onResult({
            table,
            rows,
            columns: tableColumns
              .map((column, index) => ({name: column.name, rows: Number(row[`c${index}`]), text: column.isText}))
              .filter((column) => column.rows > 0),
          });
        }
      } catch (e: any) {
        warnings.push(`${table}: ${e?.sqlMessage || e?.message || e}`);
      }
    }

    return {tables: tables.size, warnings};
  }

  /** one connection - session settings (FOREIGN_KEY_CHECKS = 0) apply to the following statements */
  async executeStatements(statements: string[]): Promise<void> {
    await this.runOnOneConnection(null, statements);
  }

  /**
   * information_schema.TABLES of MySQL 8 keeps sizes, rows and AUTO_INCREMENT up to 24 hours (information_schema_stats_expiry),
   * statistics are read fresh - after change of table they must be current (MariaDB has no such cache, setting fails there)
   */
  private queryStats(sql: string, params: any[] = []): Promise<any[]> {
    return new Promise((resolve, reject) => {
      this.getPool().getConnection((err: NodeJS.ErrnoException | null, connection: PoolConnection) => {
        if (err) {
          reject(err);
          return;
        }
        connection.query('SET SESSION information_schema_stats_expiry = 0', () => {
          connection.query(sql, params, (queryError: QueryError | null, rows: any[]) => {
            connection.release();
            queryError ? reject(queryError) : resolve(rows);
          });
        });
      });
    });
  }

  private queryRows(sql: string, params: any[] = []): Promise<any[]> {
    return new Promise((resolve, reject) => {
      this.getPool().query(sql, params, (err: QueryError | null, rows: any[]) => err ? reject(err) : resolve(rows));
    });
  }

  private static toNumber(value: any): number | null {
    return value === null || value === undefined ? null : Number(value);
  }

  private async loadTableInfo(db: string, name: string): Promise<StructureTableInfoInterface | null> {
    const rows = await this.queryStats(
      `SELECT \`TABLE_TYPE\`, \`ENGINE\`, \`TABLE_COLLATION\`, \`ROW_FORMAT\`, \`TABLE_ROWS\`, \`DATA_LENGTH\`,
              \`INDEX_LENGTH\`, \`AUTO_INCREMENT\`, \`TABLE_COMMENT\`, \`CREATE_TIME\`, \`UPDATE_TIME\`
       FROM \`information_schema\`.\`TABLES\` WHERE \`TABLE_SCHEMA\` = ? AND \`TABLE_NAME\` = ?`,
      [db, name],
    );
    if (!rows.length) {
      return null;
    }
    const row = rows[0];
    return {
      type: row.TABLE_TYPE,
      engine: row.ENGINE,
      collation: row.TABLE_COLLATION,
      rowFormat: row.ROW_FORMAT,
      rows: MysqlAdapter.toNumber(row.TABLE_ROWS),
      dataLength: MysqlAdapter.toNumber(row.DATA_LENGTH),
      indexLength: MysqlAdapter.toNumber(row.INDEX_LENGTH),
      autoIncrement: MysqlAdapter.toNumber(row.AUTO_INCREMENT),
      comment: row.TABLE_COMMENT || '',
      createTime: row.CREATE_TIME,
      updateTime: row.UPDATE_TIME,
    };
  }

  /** SHOW FULL COLUMNS - default is the same on MySQL and MariaDB (information_schema quotes it on MariaDB) */
  private async loadStructureColumns(db: string, name: string): Promise<StructureColumnInterface[]> {
    const [rows, schemaRows, isMariaDb] = await Promise.all([
      this.queryRows('SHOW FULL COLUMNS FROM ??.??', [db, name]),
      this.queryRows(
        'SELECT `COLUMN_NAME`, `COLUMN_DEFAULT`, `GENERATION_EXPRESSION` FROM `information_schema`.`COLUMNS` WHERE `TABLE_SCHEMA` = ? AND `TABLE_NAME` = ?',
        [db, name],
      ),
      this.isMariaDb(),
    ]);
    const schemaColumns = new Map(schemaRows.map((row) => [row.COLUMN_NAME, row]));

    return rows.map((row) => ({
      name: row.Field,
      type: row.Type,
      nullable: row.Null === 'YES',
      defaultValue: row.Default === undefined ? null : row.Default,
      defaultIsExpression: MysqlAdapter.isDefaultExpression(row, schemaColumns.get(row.Field)?.COLUMN_DEFAULT, isMariaDb),
      generationExpression: schemaColumns.get(row.Field)?.GENERATION_EXPRESSION || null,
      extra: row.Extra || '',
      comment: row.Comment || '',
      collation: row.Collation,
      key: row.Key || '',
    }));
  }

  /**
   * MySQL marks expression defaults with DEFAULT_GENERATED.
   * MariaDB quotes literal strings in information_schema, expressions are not quoted.
   */
  private static isDefaultExpression(row: any, schemaDefault: string | null | undefined, isMariaDb: boolean): boolean {
    if (row.Default === null || row.Default === undefined) {
      return false;
    }
    if (/DEFAULT_GENERATED/i.test(row.Extra || '') || /^(current_timestamp|now|localtime|localtimestamp)(\(\d*\))?$/i.test(row.Default)) {
      return true;
    }
    // MySQL returns literal defaults unquoted - without DEFAULT_GENERATED they are values
    if (!isMariaDb || typeof schemaDefault !== 'string' || schemaDefault === 'NULL') {
      return false;
    }
    const isQuoted = schemaDefault.startsWith("'");
    const isNumber = /^-?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(schemaDefault);
    return !isQuoted && !isNumber;
  }

  private mariaDb: Promise<boolean> | null = null;

  /** server flavor, read once per connection */
  private isMariaDb(): Promise<boolean> {
    if (!this.mariaDb) {
      this.mariaDb = this.queryRows('SELECT VERSION() AS `version`')
        .then((rows) => /mariadb/i.test(rows[0]?.version || ''))
        .catch(() => {
          this.mariaDb = null;
          return false;
        });
    }
    return this.mariaDb;
  }

  private async loadIndexes(db: string, name: string): Promise<StructureIndexInterface[]> {
    const rows = await this.queryRows('SHOW INDEX FROM ??.??', [db, name]);
    const indexes = new Map<string, StructureIndexInterface>();
    rows.forEach((row) => {
      if (!indexes.has(row.Key_name)) {
        indexes.set(row.Key_name, {
          name: row.Key_name,
          unique: Number(row.Non_unique) === 0,
          primary: row.Key_name === 'PRIMARY',
          type: row.Index_type,
          columns: [],
          comment: row.Index_comment || '',
        });
      }
      indexes.get(row.Key_name)!.columns.push({
        // functional index (MySQL 8) has expression instead of column
        name: row.Column_name ?? `(${row.Expression})`,
        subPart: MysqlAdapter.toNumber(row.Sub_part),
        descending: row.Collation === 'D',
      });
    });
    return Array.from(indexes.values());
  }

  private async loadForeignKeys(where: string, db: string, name: string): Promise<StructureForeignKeyInterface[]> {
    const rows = await this.queryRows(
      `SELECT k.\`CONSTRAINT_NAME\`, k.\`TABLE_SCHEMA\`, k.\`TABLE_NAME\`, k.\`COLUMN_NAME\`,
              k.\`REFERENCED_TABLE_SCHEMA\`, k.\`REFERENCED_TABLE_NAME\`, k.\`REFERENCED_COLUMN_NAME\`,
              r.\`UPDATE_RULE\`, r.\`DELETE_RULE\`
       FROM \`information_schema\`.\`KEY_COLUMN_USAGE\` k
       JOIN \`information_schema\`.\`REFERENTIAL_CONSTRAINTS\` r
         ON r.\`CONSTRAINT_SCHEMA\` = k.\`CONSTRAINT_SCHEMA\` AND r.\`CONSTRAINT_NAME\` = k.\`CONSTRAINT_NAME\` AND r.\`TABLE_NAME\` = k.\`TABLE_NAME\`
       WHERE ${where} AND k.\`REFERENCED_TABLE_NAME\` IS NOT NULL
       ORDER BY k.\`TABLE_SCHEMA\`, k.\`TABLE_NAME\`, k.\`CONSTRAINT_NAME\`, k.\`ORDINAL_POSITION\``,
      [db, name],
    );
    const keys = new Map<string, StructureForeignKeyInterface>();
    rows.forEach((row) => {
      const id = `${row.TABLE_SCHEMA}.${row.TABLE_NAME}.${row.CONSTRAINT_NAME}`;
      if (!keys.has(id)) {
        keys.set(id, {
          name: row.CONSTRAINT_NAME,
          table: {databaseName: row.TABLE_SCHEMA, name: row.TABLE_NAME},
          columns: [],
          referencedTable: {databaseName: row.REFERENCED_TABLE_SCHEMA, name: row.REFERENCED_TABLE_NAME},
          referencedColumns: [],
          onUpdate: row.UPDATE_RULE,
          onDelete: row.DELETE_RULE,
        });
      }
      keys.get(id)!.columns.push(row.COLUMN_NAME);
      keys.get(id)!.referencedColumns.push(row.REFERENCED_COLUMN_NAME);
    });
    return Array.from(keys.values());
  }

  private async loadTriggers(db: string, name: string): Promise<StructureTriggerInterface[]> {
    const rows = await this.queryRows(
      `SELECT \`TRIGGER_NAME\`, \`ACTION_TIMING\`, \`EVENT_MANIPULATION\`, \`ACTION_STATEMENT\`
       FROM \`information_schema\`.\`TRIGGERS\` WHERE \`EVENT_OBJECT_SCHEMA\` = ? AND \`EVENT_OBJECT_TABLE\` = ?
       ORDER BY \`EVENT_MANIPULATION\`, \`ACTION_TIMING\`, \`ACTION_ORDER\``,
      [db, name],
    );
    return rows.map((row) => ({
      name: row.TRIGGER_NAME,
      timing: row.ACTION_TIMING,
      event: row.EVENT_MANIPULATION,
      statement: row.ACTION_STATEMENT,
    }));
  }

  private async loadDdl(db: string, name: string): Promise<string> {
    const rows = await this.queryRows('SHOW CREATE TABLE ??.??', [db, name]);
    return rows[0]?.['Create Table'] || rows[0]?.['Create View'] || '';
  }

  /** NULL must be compared with IS NULL, `= NULL` never matches */
  private static buildWhere(where?: RowValuesType): string {
    const entries = Object.entries(where || {});
    if (!entries.length) {
      // never change whole table
      throw new Error('Row cannot be identified - missing WHERE values');
    }

    return entries
      .map(([column, value]) => value === null
        ? mysql.format('?? IS NULL', [column])
        // Buffer of binary key is formatted as X'...'
        : mysql.format('?? = ?', [column, deserializeBinaryValue(value)]))
      .join(' AND ');
  }

  /** enum('a','it''s') -> ['a', "it's"] */
  private static parseEnumValues(type: string): string[] | undefined {
    const match = /^enum\((.*)\)$/i.exec(type);
    if (!match) {
      return undefined;
    }
    const values: string[] = [];
    const valueRegex = /'((?:[^']|'')*)'/g;
    let item;
    while ((item = valueRegex.exec(match[1])) !== null) {
      values.push(item[1].replace(/''/g, "'"));
    }
    return values;
  }

  /** binary values (BLOB, BINARY) are edited as bytes by value editor, bit and spatial values are not editable */
  private static isEditableType(type: string): boolean {
    return !/^bit|geometry|point|linestring|polygon/i.test(type);
  }

  /** pool is opened again after releaseConnections */
  private getPool(): Pool {
    if (!this.connected) {
      throw new Error('Not connected');
    }
    if (!this.pool) {
      this.pool = this.createPool();
    }
    return this.pool;
  }

  /**
   * first table of the user does not wait for new connections (TCP, TLS, login): one of the session pool and
   * the second one of the pool (metadata of a table are two queries at once, the first connection is from login)
   */
  private warmUpSessionPool(): void {
    const take = (pool: Pool, count: number) => {
      const taken: PoolConnection[] = [];
      let settled = 0;
      for (let i = 0; i < count; i++) {
        pool.getConnection((err: NodeJS.ErrnoException | null, connection: PoolConnection) => {
          if (!err) taken.push(connection);
          // all are held at once, so the pool opens new ones instead of giving the same idle connection
          if (++settled === count) taken.forEach((item) => item.release());
        });
      }
    };
    try {
      take(this.getSessionPool(), 1);
      take(this.getPool(), 2);
    } catch (e) {
      // not connected anymore
    }
  }

  private getSessionPool(): Pool {
    if (!this.connected) {
      throw new Error('Not connected');
    }
    if (!this.sessionPool) {
      this.sessionPool = this.createPool();
    }
    return this.sessionPool;
  }

  private streamQueryResults = (query:string):Observable<RecordType> => {
    this.log(`Query Stream: ${query}`);

    return new Observable(observer => {
      this.getPool().getConnection((err: NodeJS.ErrnoException | null, connection: PoolConnection) => {
        if (err) {
          observer.error(err);
          return;
        }
        failWithConnection(connection, connection.query(query))
          .on('error', (error: QueryError) => {
            // lost connection is removed from pool by driver
            connection.release();
            observer.error(error);
          })
          .on('result', (row: RecordType) => observer.next(row))
          // 'end' is emitted also after error of server - release / complete are then ignored
          .on('end', () => {
            connection.release();
            observer.complete();
          });
      });
    });
  }

  private getReferencesColumns(databaseName:string, tableName:string):Promise<ReferenceTableInterface[]> {
    const sql = `SELECT
          \`CONSTRAINT_NAME\`,
          \`COLUMN_NAME\`,
          \`REFERENCED_TABLE_SCHEMA\`,
          \`REFERENCED_TABLE_NAME\`,
          \`REFERENCED_COLUMN_NAME\`
      FROM \`INFORMATION_SCHEMA\`.\`KEY_COLUMN_USAGE\`
      WHERE
          \`TABLE_SCHEMA\` = ?
      AND \`TABLE_NAME\` = ?
      AND \`REFERENCED_TABLE_NAME\` IS NOT NULL
      `;

    return new Promise((resolve, reject) => {
      this.getPool().query(sql, [databaseName, tableName], (err: QueryError | null, results: any) => {
        if (err) {
          reject(err);
          return;
        }

        const converted = (results as MysqlColumnReference[]).map((result) => MysqlAdapter.toReference(result, databaseName));

        resolve(converted);
      });
    });
  }

  /** row of KEY_COLUMN_USAGE as reference of the column */
  private static toReference(row: any, databaseName: string): ReferenceTableInterface {
    return {
      columnName: row.REFERENCED_COLUMN_NAME,
      originColumnName: row.COLUMN_NAME,
      constraintName: row.CONSTRAINT_NAME,
      table: {
        // foreign key can point to other database
        databaseName: row.REFERENCED_TABLE_SCHEMA || databaseName,
        name: row.REFERENCED_TABLE_NAME,
      },
    } as ReferenceTableInterface;
  }

  private findReference(columnName:string, references:ReferenceTableInterface[]):undefined|ReferenceTableInterface {
    return references.find((reference) => reference.originColumnName === columnName);
  }

  private log(input:any): void {
    if (this.consoleLog) {
      if(typeof input === 'string') {
        console.log(`\x1b[33m ${input} \x1b[0m`);
      } else {
        console.log(input);
      }
    }
  }

  private keepalive = () => {
    // released pool is not opened just for keepalive
    if (!this.pool) {
      return;
    }
    try {
      this.pool.query('SELECT 1 + 1 AS solution', (err: QueryError | null) => {
        if (err) {
          console.log(err.code); // 'ER_BAD_DB_ERROR'
        }
      });
    } catch (e) {
      console.log(e);
    }
  }
}

export default MysqlAdapter;
