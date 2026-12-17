import AbstractCommandHandler from './AbstractCommandHandler';
import ReadOnlyGuard from '../../Driver/Query/ReadOnlyGuard';
import WsMessage from '../Dto/WsMessage';
import MessageType from '../Enum/MessageType';
import DriverSessionInterface from '../../Driver/DriverSessionInterface';
import {
  ExecuteStatementsRequestInterface,
  ExecutionFinishedInterface,
  StatementFinishedInterface,
  StatementStartedInterface,
} from '../../Driver/Interface/Data/StatementInterface';
import ResultColumnsBuilder from '../Result/ResultColumnsBuilder';
import SingleSelectColumnInterface from '../../Driver/Interface/Data/SingleSelectColumnInterface';
import SelectRecordsInterface from '../../Driver/Interface/Data/SelectRecordsInterface';
import RowBatcher from '../Result/RowBatcher';
import QueryFinishedInterface from '../../Driver/Interface/Data/QueryFinishedInterface';
import QueryStopwatch from '../Result/QueryStopwatch';

const DEFAULT_MAX_ROWS = 1000;
const LIMIT_MAX_ROWS = 100000;
/** temporary table hides table of the same name - rows would be saved into the other one, in other session */
const TEMPORARY_TABLE = /\b(CREATE\s+(OR\s+REPLACE\s+)?|INTO\s+)((GLOBAL|LOCAL)\s+)?TEMP(ORARY)?\b/i;

/**
 * SQL console - statements are executed one by one in one session (USE, variables and transactions are kept).
 * Rows of result N are sent with tabId `${tabId}:${N}` as for data grid, so the same grid can show them.
 * @author Mateusz Bochen
 */
class ExecuteStatementsCommandHandler extends AbstractCommandHandler<ExecuteStatementsRequestInterface> {

  handle = async (data: ExecuteStatementsRequestInterface): Promise<void> => {
    if (!data?.tabId || !Array.isArray(data.statements) || !data.statements.length) {
      this.sendError(new Error('Nothing to execute'), data?.tabId);
      return;
    }
    const maxRows = Math.min(Math.max(1, Number(data.maxRows) || DEFAULT_MAX_ROWS), LIMIT_MAX_ROWS);

    const sessionStopwatch = new QueryStopwatch();
    // structure of tables of the first statement is loaded while the session is opened
    const firstColumnsBuilder = new ResultColumnsBuilder(this.driver, data.database || null, data.statements[0]);
    const firstMetadata = firstColumnsBuilder.loadMetadata().catch(() => undefined);
    let session: DriverSessionInterface;
    try {
      session = await this.driver.openSession(data.database || null, data.tabId);
      if (ReadOnlyGuard.isReadOnly(this.command)) {
        await session.setReadOnly().catch((e) => {
          session.release();
          throw e;
        });
      }
    } catch (e) {
      this.sendError(e, data.tabId);
      return;
    }

    sessionStopwatch.mark('session');
    let executed = 0;
    let failed = 0;
    let database = data.database || null;
    let temporaryTables = false;
    const readOnly = ReadOnlyGuard.isReadOnly(this.command);
    try {
      for (let index = 0; index < data.statements.length; index++) {
        const sql = data.statements[index];
        // LIMIT of query asks for more rows than the console shows by default - all of them are shown (up to the max)
        const limit = this.driver.getRowLimitOfQuery(sql);
        const statementMaxRows = limit && limit > maxRows ? Math.min(limit, LIMIT_MAX_ROWS) : maxRows;
        const resultTabId = `${data.tabId}:${index}`;
        temporaryTables = temporaryTables || TEMPORARY_TABLE.test(sql);
        this.send<StatementStartedInterface>(MessageType.STATEMENT_STARTED, {tabId: data.tabId, index, sql});

        const started = Date.now();
        // the first statement waited for the session, the others start on it
        const stopwatch = index === 0 ? sessionStopwatch : new QueryStopwatch();
        if (index > 0) stopwatch.mark('session');
        try {
          let columnsBuilder: ResultColumnsBuilder;
          if (index === 0) {
            columnsBuilder = firstColumnsBuilder;
            await firstMetadata;
          } else {
            columnsBuilder = new ResultColumnsBuilder(this.driver, database, sql);
            await columnsBuilder.loadMetadata();
          }
          stopwatch.mark('metadata');

          let firstRow = true;
          const batcher = new RowBatcher(this.clientWebsocket, (rows) => this.send<SelectRecordsInterface>(MessageType.SELECT_RECORDS, {tabId: resultTabId, rows}));
          let result;
          try {
            result = await session.execute(
              sql,
              (fields) => this.send<SingleSelectColumnInterface>(MessageType.SINGLE_SELECT_COLUMN, {tabId: resultTabId, ...columnsBuilder.build(fields, {keyRequired: true, readOnly: temporaryTables ? 'Script works with temporary tables' : null})}),
              (row) => {
                if (firstRow) {
                  firstRow = false;
                  stopwatch.mark('firstRow');
                }
                return batcher.add(row);
              },
              statementMaxRows,
            );
          } finally {
            // rows of the statement go before its end (finished or error)
            batcher.flush();
          }
          stopwatch.mark('lastRow');
          executed++;

          if (result.kind === 'rows') {
            result = {...result, shownRows: Math.min(result.rows, statementMaxRows)};
            this.send<QueryFinishedInterface>(MessageType.QUERY_FINISHED, {tabId: resultTabId, rows: result.shownRows!, timing: stopwatch.timing()});
          }
          // following statements use database selected by USE (schema by SET search_path)
          database = this.driver.selectedDatabaseOf(sql) ?? database;

          this.send<StatementFinishedInterface>(MessageType.STATEMENT_FINISHED, {
            tabId: data.tabId, index, sql, durationMs: Date.now() - started, result,
          });
        } catch (e) {
          failed++;
          this.send<StatementFinishedInterface>(MessageType.STATEMENT_FINISHED, {
            tabId: data.tabId, index, sql, durationMs: Date.now() - started, error: AbstractCommandHandler.errorToString(e),
          });
          if (data.stopOnError !== false) {
            break;
          }
        }
        // read only switched off by statement built at run time - the rest of the script is not executed
        // (after the last one the session goes back to the pool, next session sets read only again)
        if (readOnly && index + 1 < data.statements.length && !(await session.isReadOnly().catch(() => false))) {
          await session.setReadOnly().catch(() => undefined);
          failed++;
          this.send<StatementFinishedInterface>(MessageType.STATEMENT_FINISHED, {
            tabId: data.tabId, index: index + 1, sql: data.statements[index + 1], durationMs: 0,
            error: 'Connection is read only - the previous statement switched read only mode off, execution was stopped',
          });
          break;
        }
      }
    } finally {
      session.release();
    }

    this.send<ExecutionFinishedInterface>(MessageType.EXECUTION_FINISHED, {
      tabId: data.tabId,
      executed,
      failed,
      skipped: data.statements.length - executed - failed,
    });
  }

  private send<T>(message: MessageType, payload: T): void {
    this.clientWebsocket.send<T>(new WsMessage<T>(this.command.connectionData.connection, message, payload));
  }
}

export default ExecuteStatementsCommandHandler;
