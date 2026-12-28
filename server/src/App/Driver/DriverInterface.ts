import DatabaseInterface from './Interface/Data/DatabaseInterface';
import {Observable} from 'rxjs';
import ColumnInterface from './Interface/Data/ColumnInterface';
import SelectFromType from '../../Driver/Type/Data/SelectFromType';
import TableInformationInterface from './Interface/Data/TableInformationInterface';
import DriverSessionInterface from './DriverSessionInterface';
import TableInterface from './Interface/Data/TableInterface';
import RowChangeInterface from './Interface/Data/RowChangeInterface';
import RowChangeStatementInterface from './Interface/Data/RowChangeStatementInterface';
import TableStructureInterface from './Interface/Data/TableStructureInterface';
import ProcessInterface from './Interface/Data/ProcessInterface';
import {DumpOptionsInterface} from './Interface/Data/TransferInterface';
import SqlDialectType from './Query/SqlDialectType';
import {TableAccessInterface} from '../Relations/VirtualRelationInterface';
import {UserManagerInterface} from './Interface/Data/UserInterface';
import {StructureChangeType} from './Interface/Data/StructureChangeInterface';
import {DatabaseSearchResultInterface, SearchModeType} from './Interface/Data/DatabaseSearchInterface';
import {DatabaseObjectsInterface, ObjectRefInterface, ServerOptionsInterface} from './Interface/Data/DatabaseObjectsInterface';
import {DatabaseOperationType, MaintenanceResultInterface} from './Interface/Data/DatabaseOperationInterface';
import {ServerAdminInterface} from './Interface/Data/ServerInterface';
import {
  BinaryValueRequestInterface,
  BinaryValueResultInterface,
  FindReplaceRequestInterface,
  FindReplaceResultInterface,
} from './Interface/Data/CellToolsInterface';
import {DumpProgressCallbackType} from '../Transfer/DumpParts';
import {SqlSyntaxInterface} from './Query/SqlSyntax';
import DriverFeaturesInterface from './DriverFeaturesInterface';
import {ForeignKeyChecksOffInterface, ForeignKeyChecksScopeType} from './ForeignKeyChecks';

interface DriverInterface {
  /** syntax family of SQL - the same family has the same syntax and features */
  readonly dialect: SqlDialectType;

  /** lexical rules of SQL - splitting of imported scripts, quoting of names */
  readonly syntax: SqlSyntaxInterface;

  readonly features: DriverFeaturesInterface;

  /**
   * Connect to the server and check credentials.
   */
  connect(): Promise<DriverInterface>;

  /**
   * User accounts and privileges
   */
  users(): UserManagerInterface;

  /**
   * Status, variables, character sets and engines of server
   */
  server(): ServerAdminInterface;

  /**
   * Close all connections of driver
   */
  disconnect(): void;

  /**
   * Close database connections while nobody uses them, they are opened again on next query
   */
  releaseConnections(): void;

  /**
   * Open dedicated session with given database selected
   */
  openSession(database: string | null, tabId?: string): Promise<DriverSessionInterface>;

  /**
   * Stop query running in session of given tab (KILL QUERY), false when nothing runs
   */
  cancel(tabId: string): Promise<boolean>;

  /** address of server (with database of PostgreSQL, SSH server) - the same for all users of the server */
  readonly address: string;

  /**
   * Tables and views of database visible for the user, and those whose structure the user can change
   */
  getTableAccess(databaseName: string): Promise<TableAccessInterface>;

  /**
   * Databases of PostgreSQL server (level above schemas), null for MySQL
   */
  getCatalogs(): Promise<{name: string, canConnect: boolean, current: boolean, size: number | null}[] | null>;

  /**
   * Threads of database server (SHOW FULL PROCESSLIST)
   */
  getProcessList(): Promise<ProcessInterface[]>;

  /**
   * KILL QUERY (stop statement) or KILL (close connection) of thread
   */
  killProcess(id: number, connection: boolean): Promise<void>;

  /**
   * SQL dump written as stream, write resolves when output can take more data;
   * onProgress gets current table and rows (called often - receiver throttles it)
   */
  dump(options: DumpOptionsInterface, write: (text: string) => Promise<void>, onProgress?: DumpProgressCallbackType): Promise<{tables: number, rows: number, withoutPrimaryKey?: string[]}>;

  /**
   * INSERT of rows (values in order of columns)
   */
  buildInsertStatement(database: string, table: string, columns: string[], rows: (string | null)[][]): string;

  /**
   * Return Database object on ech new result getting from database
   */
  getListOfDatabases(): Observable<DatabaseInterface>;

  /**
   * Return Database object on ech new result getting from database
   */
  getListOfTablesInDatabase(databaseName: string): Observable<TableInformationInterface>;

  /**
   * get list of from type to match table columns
   */
  getSelectFromTypeFromQuery(query:string): SelectFromType[];

  /**
   * Returns list of columns of given table
   */
  getColumnsOfTable(databaseName: string, selectFromType: SelectFromType):Promise<ColumnInterface[]>;

  /**
   * Returns table which rows can be edited in result of given query,
   * or reason why result is read only.
   */
  getEditableTableOfQuery(query: string): {table: SelectFromType | null, reason?: string};

  /** COUNT(*) query of select (without LIMIT and ORDER BY) - the same for every page and sort, key of counted rows */
  getCountQuery(query: string): string;

  /** rows asked by LIMIT of SELECT, null without LIMIT */
  getRowLimitOfQuery(query: string): number | null;

  /** statements turning checks of foreign keys off and on again - sessions use them, preview of changes shows them */
  foreignKeyChecksOff(scope: ForeignKeyChecksScopeType): ForeignKeyChecksOffInterface;

  /** database (schema) selected by statement (USE, SET search_path), null when statement does not change it */
  selectedDatabaseOf(sql: string): string | null;

  /** reason why statement is refused on read only connection (it would switch read only off or work outside of it), null when allowed */
  refuseOnReadOnly(sql: string): string | null;

  /**
   * Build escaped sql statements for row changes of given table
   */
  buildRowChangeStatements(table: TableInterface, changes: RowChangeInterface[]): RowChangeStatementInterface[];

  /**
   * Columns, indexes, keys, triggers and DDL of table (or view)
   */
  getTableStructure(table: TableInterface): Promise<TableStructureInterface>;

  /**
   * Build escaped DDL statements for structure change. Throws for invalid definition.
   */
  buildStructureChangeStatements(table: TableInterface, change: StructureChangeType): Promise<string[]>;

  /**
   * Execute DDL statements one by one (DDL is committed immediately, it cannot be rolled back)
   */
  executeStatements(statements: string[]): Promise<void>;

  /**
   * Tables with sizes, routines, triggers and events of database (schema)
   */
  getDatabaseObjects(database: string): Promise<DatabaseObjectsInterface>;

  /**
   * Collations and storage engines for forms (empty in PostgreSQL)
   */
  getServerOptions(): Promise<ServerOptionsInterface>;

  /**
   * CREATE statement of procedure, function, trigger, event or view
   */
  getObjectDdl(database: string, object: ObjectRefInterface): Promise<string>;

  /**
   * Build escaped statements of operation on database or on more tables. Throws for invalid definition.
   */
  buildDatabaseOperationStatements(operation: DatabaseOperationType): Promise<string[]>;

  /**
   * Execute statements built for operation - messages of maintenance (OPTIMIZE, VACUUM...) are returned
   */
  executeDatabaseOperation(operation: DatabaseOperationType, statements: string[]): Promise<MaintenanceResultInterface[]>;

  /**
   * Find and replace of text in column - dryRun counts changed rows and returns sample of them
   */
  findReplace(request: FindReplaceRequestInterface): Promise<FindReplaceResultInterface>;

  /**
   * Whole binary value of cell (grid has only preview)
   */
  getBinaryValue(request: BinaryValueRequestInterface): Promise<BinaryValueResultInterface>;

  /**
   * Search term in all searchable columns of all tables of database.
   * onResult is called for every table with matches, resolves with number of tables and warnings.
   */
  searchDatabase(
    database: string,
    term: string,
    mode: SearchModeType,
    onResult: (result: DatabaseSearchResultInterface) => void,
  ): Promise<{tables: number, warnings: string[]}>;
}

export default DriverInterface;
