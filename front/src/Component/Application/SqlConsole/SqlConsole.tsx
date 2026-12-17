import React, {MouseEvent as ReactMouseEvent, useCallback, useEffect, useRef, useState} from 'react';
import toast from 'react-hot-toast';
import {FontAwesomeIcon} from '@fortawesome/react-fontawesome';
import {faEye, faFloppyDisk, faForwardFast, faMagnifyingGlassChart, faPlay, faStop} from '@fortawesome/free-solid-svg-icons';
import ApplicationInterface from '../ApplicationInterface';
import ConnectionDataInterface from '../../../Library/Connection/Interface/ConnectionDataInterface';
import Editor from '../../../UI/Editor/Editor';
import {CompletionTableType} from '../../../UI/Editor/SqlCompletion';
import TableManager from '../../../Library/Table/TableManager';
import DriverFactory from '../../../Library/Database/Driver/DriverFactory';
import DatabaseManger from '../../../Library/Database/DatabaseManger';
import ConnectionManager from '../../../Library/Connection/ConnectionManager';
import EventBus from '../../../Library/EventBus/EventBus';
import DatabaseWasReceived from '../../../Library/Database/Event/DatabaseWasReceived';
import useStatementRunner, {StatementLogType} from '../../../Library/Console/useStatementRunner';
import {selectedDatabaseOf, splitSql, statementAt} from '../../../Library/Console/SqlSplitter';
import QueryStore from '../../../Library/Console/QueryStore';
import ConsoleResult from './ConsoleResult';
import QueryLibrary from './QueryLibrary';
import './style.css';
import useConnectionSettings from '../../../Library/Connection/useConnectionSettings';
import TabState from '../../../Library/Tabs/TabState';
import useDatabaseOperation from '../../DatabaseOperations/useDatabaseOperation';
import CreateViewPopup from '../../DatabaseOperations/CreateViewPopup';
import TableInformationWasReceived from '../../../Library/Table/Event/TableInformationWasReceived';
import {bindParameters, parametersOf} from '../../../Library/Console/SqlParameters';
import {inspectSql, isChange, unsafeChangeOf} from '../../../Library/Console/SqlInspections';
import ParametersPopup, {ParameterValuesType} from './ParametersPopup';
import Popup from '../../../UI/Popup/Popup';
import PromptPopup from '../../../UI/Popup/PromptPopup';
import Button from '../../../UI/Button/Button';
import ExplainPopup from '../TableRecords/UI/ExplainPopup';

export interface SqlConsolePropsInterface extends ApplicationInterface {
  connection: ConnectionDataInterface;
  /** database selected when console is opened */
  database?: string | null;
  /** text of new console (e.g. CALL of procedure), draft of console is used after reload */
  initialSql?: string;
  /** initialSql is executed when console is opened */
  autoRun?: boolean;
}

const MAX_ROWS = 1000;
/** owner of markers of inspections in editor model */
const INSPECTIONS = 'flase-inspections';

/** statements waiting for values of :parameters or for confirmation of changes */
type PendingRunType = {kind: 'parameters', statements: string[], names: string[], then: (statements: string[]) => void}
  | {kind: 'discard', statements: string[], count: number}
  | {kind: 'confirm', statements: string[], changes: string[], unsafe: number};

/** RAISE NOTICE / WARNING of PostgreSQL statement */
const noticesOf = (log: StatementLogType): string[] => log.result?.kind === 'ok'
  ? log.result.message.split('\n').filter((line) => /^(NOTICE|WARNING|INFO|LOG|DEBUG):/.test(line))
  : [];

const describeResult = (log: StatementLogType): string => {
  if (log.status === 'waiting') return 'waiting';
  if (log.status === 'running') return 'running…';
  if (log.status === 'skipped') return 'not executed';
  if (log.error) return log.error;
  if (log.result?.kind === 'rows') {
    return log.result.truncated
      ? `${log.result.rows.toLocaleString()} rows, first ${(log.result.shownRows ?? MAX_ROWS).toLocaleString()} shown`
      : `${log.result.rows.toLocaleString()} row(s)`;
  }
  if (log.result?.kind === 'ok') {
    const parts = [`${log.result.affectedRows} row(s) affected`];
    if (log.result.insertId) parts.push(`insert id ${log.result.insertId}`);
    if (log.result.warningCount) parts.push(`${log.result.warningCount} warning(s)`);
    return parts.join(', ');
  }
  return '';
};

/** SqlConsole - many statements, results in tabs, history and saved queries */
export default (props: SqlConsolePropsInterface) => {
  const [database, setDatabase] = useState<string | null>(props.database ?? null);
  const [databases, setDatabases] = useState<string[]>([]);
  const [activeResult, setActiveResult] = useState<'messages' | number>('messages');
  const [editorHeight, setEditorHeight] = useState<number>(220);
  const editorRef = useRef<any>(null);
  const monacoRef = useRef<any>(null);
  const [pendingRun, setPendingRun] = useState<PendingRunType | null>(null);
  /** SQL waiting for name of saved query */
  const [savingSql, setSavingSql] = useState<string | null>(null);
  const [explainQuery, setExplainQuery] = useState<string | null>(null);
  const store = QueryStore.getInstance();
  const driver = DriverFactory.getDriver(props.connection);
  const connection = useConnectionSettings(props.connection);

  const runner = useStatementRunner(props.connection, `${props.tabId}:console`, (statement, statementDatabase) => {
    store.addHistory(props.connection.id, {
      sql: statement.sql,
      database: statementDatabase,
      executedAt: Date.now(),
      durationMs: statement.durationMs,
      error: statement.error,
    });
    // USE (SET search_path) in console changes selected database
    const selected = selectedDatabaseOf(statement.sql);
    if (selected && !statement.error) {
      setDatabase(selected);
    }
  });

  /** databases of connection for the select */
  useEffect(() => {
    const refresh = () => {
      try {
        const established = ConnectionManager.getInstance().getEstablishedConnection(props.connection);
        setDatabases(DatabaseManger.getInstance().getListOfDatabaseForConnection(established).map((item) => item.name));
      } catch (e) {
        setDatabases([]);
      }
    };
    refresh();
    try {
      const established = ConnectionManager.getInstance().getEstablishedConnection(props.connection);
      if (!DatabaseManger.getInstance().getListOfDatabaseForConnection(established).length) {
        DatabaseManger.getInstance().aksForDatabaseList(established);
      }
    } catch (e) {}
    const eventId = EventBus.subscribe(DatabaseWasReceived, refresh);
    return () => EventBus.unSub(eventId);
  }, [props.connection]);

  // show first result when it comes, messages when nothing returned rows
  useEffect(() => {
    if (runner.resultIndexes.length === 1) {
      setActiveResult(runner.resultIndexes[0]);
    }
  }, [runner.resultIndexes]);

  /** not submitted changes of rows of results - result with changes stays mounted when other one is shown */
  const [pendingCounts, setPendingCounts] = useState<{[resultTabId: string]: number}>({});
  const onPendingCount = useCallback((resultTabId: string, count: number) => {
    // key stays after submit - saved values are only in the grid, not in the buffer
    setPendingCounts((previous) => (count || previous[resultTabId]) ? {...previous, [resultTabId]: count} : previous);
  }, []);
  const pendingOf = (index: number): number => pendingCounts[runner.buffer(index).tabId] || 0;

  const editorText = (): string => editorRef.current?.getValue() || '';

  /** selection, or statement under cursor */
  const currentStatements = (): string[] => {
    const editor = editorRef.current;
    if (!editor) return [];
    const model = editor.getModel();
    const selection = editor.getSelection();
    const selected = selection && !selection.isEmpty() ? model.getValueInRange(selection) : '';
    if (selected.trim()) {
      return splitSql(selected, driver.syntax).map((statement) => statement.sql);
    }
    const statement = statementAt(model.getValue(), model.getOffsetAt(editor.getPosition()), driver.syntax);
    return statement ? [statement.sql] : [];
  };

  const execute = (statements: string[]) => {
    setActiveResult('messages');
    setPendingCounts({});
    runner.run(statements, database, MAX_ROWS);
  };

  /** UPDATE / DELETE without WHERE is executed after confirmation, with "Confirm every change" of connection every change is */
  const confirmAndExecute = (statements: string[]) => {
    const unsafe = statements.filter((sql) => unsafeChangeOf(sql, driver.syntax));
    const changes = connection.changeConfirmationRequired ? statements.filter((sql) => isChange(sql, driver.syntax)) : unsafe;
    if (changes.length) {
      setPendingRun({kind: 'confirm', statements, changes, unsafe: unsafe.length});
    } else {
      execute(statements);
    }
  };

  /** :parameters get values first */
  const withParameters = (statements: string[], then: (statements: string[]) => void) => {
    const names = parametersOf(statements, driver.syntax);
    if (names.length) {
      setPendingRun({kind: 'parameters', statements, names, then});
    } else {
      then(statements);
    }
  };

  const start = (statements: string[]) => {
    if (!statements.length) {
      toast.error('Nothing to execute');
      return;
    }
    const count = runner.resultIndexes.reduce((sum, index) => sum + pendingOf(index), 0);
    if (count) {
      setPendingRun({kind: 'discard', statements, count});
      return;
    }
    withParameters(statements, confirmAndExecute);
  };

  const bindValues = (statements: string[], values: ParameterValuesType): string[] => {
    // values are offered again next time (also after reload)
    TabState.update(props.tabId, {parameters: {...(TabState.get(props.tabId).parameters || {}), ...values}});
    const literals = Object.fromEntries(Object.entries(values).map(([name, value]) => [name, value.sql ? value.value.trim() || 'NULL' : driver.sql.value(value.value)]));
    return statements.map((sql) => bindParameters(sql, driver.syntax, literals));
  };

  const runCurrent = () => start(currentStatements());
  const runAll = () => start(splitSql(editorText(), driver.syntax).map((statement) => statement.sql));
  const explain = () => {
    const [statement] = currentStatements();
    if (!statement) {
      toast.error('Nothing to explain');
      return;
    }
    withParameters([statement], ([bound]) => setExplainQuery(bound));
  };

  // keyboard commands of monaco call the latest handlers
  const handlers = useRef({runCurrent, runAll});
  handlers.current = {runCurrent, runAll};

  const onEditorMount = (editor: any, monaco: any) => {
    editorRef.current = editor;
    monacoRef.current = monaco;
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => handlers.current.runCurrent());
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.Enter, () => handlers.current.runAll());
    // text of console survives reload of page
    const draft = TabState.get(props.tabId).draft;
    if (typeof draft === 'string' && draft) {
      editor.setValue(draft);
    } else if (props.initialSql) {
      editor.setValue(props.initialSql);
      // remembered as draft - console is not executed again after reload
      TabState.update(props.tabId, {draft: props.initialSql});
      if (props.autoRun) {
        setTimeout(() => handlers.current.runAll());
      }
    }
    editor.onDidChangeModelContent(() => {
      TabState.update(props.tabId, {draft: editor.getValue()});
      scheduleInspection();
    });
    scheduleInspection();
    editor.focus();
  };

  /** text from history / saved queries is inserted at cursor */
  const insertText = useCallback((sql: string) => {
    const editor = editorRef.current;
    if (!editor) return;
    const selection = editor.getSelection();
    const model = editor.getModel();
    const before = model.getValueInRange({startLineNumber: 1, startColumn: 1, endLineNumber: selection.startLineNumber, endColumn: selection.startColumn});
    const prefix = before.trim() && !before.endsWith('\n') ? '\n' : '';
    const text = `${prefix}${sql.trim().replace(/;?$/, ';')}\n`;
    editor.executeEdits('query-library', [{range: selection, text, forceMoveMarkers: true}]);
    editor.focus();
  }, []);

  /** view from selection or statement under cursor */
  const [viewSelect, setViewSelect] = useState<string | null>(null);
  const viewOperation = useDatabaseOperation(props.connection, `${props.tabId}:view`, (operation) => {
    setViewSelect(null);
    if (operation.kind === 'createView') {
      TableManager.getInstance().askForTableList(props.connection, {name: operation.database}, true);
    }
  });
  const createView = () => {
    const [statement] = currentStatements();
    if (!statement) {
      toast.error('Write SELECT of the view first');
      return;
    }
    if (!database) {
      toast.error(`Select ${driver.features.databaseLabel.toLowerCase()} of the view`);
      return;
    }
    setViewSelect(statement);
  };

  const saveQuery = () => {
    const statements = currentStatements();
    const sql = statements.join(';\n') || editorText().trim();
    if (!sql) {
      toast.error('Nothing to save');
      return;
    }
    setSavingSql(sql);
  };

  // tables of selected database for completion - also database selected by USE, not opened in sidebar
  useEffect(() => {
    if (database && !TableManager.getInstance().getTablesListForDatabase(props.connection, {name: database}).length) {
      TableManager.getInstance().askForTableList(props.connection, {name: database}, false);
    }
  }, [database, props.connection]);

  /** warnings in editor: UPDATE / DELETE without WHERE, unknown tables and columns of selected database */
  const inspectionTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inspect = () => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    const model = editor?.getModel();
    if (!model || !monaco) return;
    const text = model.getValue();
    const tables = database ? TableManager.getInstance().getTablesListForDatabase(props.connection, {name: database}) : [];
    const problems = inspectSql(text, splitSql(text, driver.syntax), driver.syntax, {
      database,
      tables: tables.length ? tables.map((table) => ({name: table.tableName, columns: table.columns.map((column) => column.name)})) : null,
    });
    monaco.editor.setModelMarkers(model, INSPECTIONS, problems.map((problem) => {
      const start = model.getPositionAt(problem.start);
      const end = model.getPositionAt(problem.end);
      return {
        severity: monaco.MarkerSeverity.Warning,
        message: problem.message,
        startLineNumber: start.lineNumber,
        startColumn: start.column,
        endLineNumber: end.lineNumber,
        endColumn: end.column,
      };
    }));
  };
  const inspectRef = useRef(inspect);
  inspectRef.current = inspect;
  const scheduleInspection = () => {
    if (inspectionTimer.current) clearTimeout(inspectionTimer.current);
    inspectionTimer.current = setTimeout(() => inspectRef.current(), 300);
  };
  // other database or its tables loaded
  useEffect(() => {
    scheduleInspection();
    const eventId = EventBus.subscribe(TableInformationWasReceived, scheduleInspection);
    return () => {
      EventBus.unSub(eventId);
      if (inspectionTimer.current) clearTimeout(inspectionTimer.current);
    };
  }, [database, props.connection]);

  const getCompletionTables = (): CompletionTableType[] => database
    ? TableManager.getInstance().getTablesListForDatabase(props.connection, {name: database}).map((table) => ({
      name: table.tableName,
      columns: table.columns.map((column) => ({name: column.name, type: column.type})),
    }))
    : [];

  /** editor height is changed by dragging the bar under it */
  const startResize = (event: ReactMouseEvent) => {
    event.preventDefault();
    const startY = event.clientY;
    const startHeight = editorHeight;
    const onMove = (moveEvent: MouseEvent) => setEditorHeight(Math.max(80, startHeight + moveEvent.clientY - startY));
    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  };

  const rowsResults = runner.resultIndexes.slice().sort((a, b) => a - b);

  return (
    <div className="cmp-sql-console">
      <div className="console-toolbar">
        {connection.readOnly && <span className="console-read-only" title="Statements changing data or structure fail">READ ONLY</span>}
        <select
          className="console-database"
          value={database || ''}
          title={`${driver.features.databaseLabel} for statements without ${driver.features.databaseLabel.toLowerCase()} name`}
          onChange={(event) => setDatabase(event.target.value || null)}
        >
          <option value="">— no {driver.features.databaseLabel.toLowerCase()} —</option>
          {database && !databases.includes(database) && <option value={database}>{database}</option>}
          {databases.map((name) => <option key={name} value={name}>{name}</option>)}
        </select>
        <button type="button" onClick={runCurrent} disabled={runner.running} title="Execute selection or statement under cursor (Ctrl+Enter)">
          <FontAwesomeIcon icon={faPlay} /> Run
        </button>
        <button type="button" onClick={runAll} disabled={runner.running} title="Execute all statements (Ctrl+Shift+Enter)">
          <FontAwesomeIcon icon={faForwardFast} /> Run all
        </button>
        <button type="button" onClick={explain} disabled={runner.running} title="Execution plan of statement under cursor">
          <FontAwesomeIcon icon={faMagnifyingGlassChart} /> Explain
        </button>
        {runner.running && (
          <button type="button" className="danger" onClick={runner.cancel} title="Stop running statement (KILL QUERY)">
            <FontAwesomeIcon icon={faStop} /> Cancel
          </button>
        )}
        <span className="console-spacer" />
        <button type="button" onClick={createView} disabled={!!connection.readOnly} title="Create view from selection or statement under cursor">
          <FontAwesomeIcon icon={faEye} /> Create view…
        </button>
        <button type="button" onClick={saveQuery} title="Save selection or statement under cursor">
          <FontAwesomeIcon icon={faFloppyDisk} /> Save…
        </button>
      </div>

      <div className="console-workspace" style={{height: editorHeight}}>
        <div className="console-editor">
          <Editor
            defaultText=""
            syntax="sql"
            customKeyWords={driver.keywords}
            completionName={(name) => driver.sql.completionName(name)}
            getCompletionTables={getCompletionTables}
            onEditorMount={onEditorMount}
          />
        </div>
        <QueryLibrary connection={props.connection} onInsert={insertText} onRun={(sql) => start(splitSql(sql, driver.syntax).map((statement) => statement.sql))} />
      </div>
      <div className="console-resize" onMouseDown={startResize} title="Drag to resize" />

      <div className="console-results">
        <div className="console-result-tabs" role="tablist">
          <button type="button" role="tab" className={activeResult === 'messages' ? 'active' : ''} onClick={() => setActiveResult('messages')}>
            Messages{runner.logs.some((log) => log.status === 'error') ? ' ⚠' : ''}
          </button>
          {rowsResults.map((index) => (
            <button key={index} type="button" role="tab" className={activeResult === index ? 'active' : ''} onClick={() => setActiveResult(index)}>
              Result {index + 1}{pendingOf(index) ? ' •' : ''}
            </button>
          ))}
        </div>
        <div className="console-result-content">
          {activeResult === 'messages' && (
            <div className="console-messages">
              {!runner.logs.length && <div className="console-hint">Ctrl+Enter executes selection or statement under cursor, Ctrl+Shift+Enter executes everything.</div>}
              {runner.logs.map((log) => (
                <React.Fragment key={log.index}>
                <div
                  className={`console-log ${log.status} ${rowsResults.includes(log.index) ? 'clickable' : ''}`}
                  onClick={() => rowsResults.includes(log.index) && setActiveResult(log.index)}
                >
                  <span className="log-status">{log.status === 'done' ? '✓' : log.status === 'error' ? '✕' : log.status === 'running' ? '…' : '·'}</span>
                  <span className="log-sql" title={log.sql}>{log.sql.replace(/\s+/g, ' ')}</span>
                  <span className="log-result">{describeResult(log)}</span>
                  <span className="log-time">{log.durationMs !== undefined ? `${log.durationMs} ms` : ''}</span>
                </div>
                {noticesOf(log).map((notice, index) => <div key={index} className="console-log-notice">{notice}</div>)}
                </React.Fragment>
              ))}
            </div>
          )}
          {rowsResults
            .filter((index) => index === activeResult || pendingCounts[runner.buffer(index).tabId] !== undefined)
            .map((index) => (
              <div key={runner.buffer(index).tabId} className="console-result" style={{display: index === activeResult ? undefined : 'none'}}>
                <ConsoleResult
                  buffer={runner.buffer(index)}
                  connection={props.connection}
                  name={`result-${index + 1}`}
                  onPendingCount={onPendingCount}
                />
              </div>
            ))}
        </div>
      </div>
      {viewSelect !== null && database && (
        <CreateViewPopup database={database} select={viewSelect} busy={viewOperation.busy} onPreview={viewOperation.run} onCancel={() => setViewSelect(null)} />
      )}
      {viewOperation.element}
      {pendingRun?.kind === 'parameters' && (
        <ParametersPopup
          names={pendingRun.names}
          values={TabState.get(props.tabId).parameters || {}}
          onRun={(values) => { setPendingRun(null); pendingRun.then(bindValues(pendingRun.statements, values)); }}
          onCancel={() => setPendingRun(null)}
        />
      )}
      {savingSql !== null && (
        <PromptPopup
          label="Save query"
          field="Name"
          submitLabel="Save"
          initialValue={savingSql.split('\n')[0].slice(0, 60)}
          onSubmit={(name) => {
            store.saveQuery(props.connection.id, {name, sql: savingSql, database});
            setSavingSql(null);
            toast.success('Query saved');
          }}
          onCancel={() => setSavingSql(null)}
        />
      )}
      {explainQuery !== null && (
        <ExplainPopup connection={props.connection} database={database} query={explainQuery} tabId={props.tabId || 'console'} onClose={() => setExplainQuery(null)} />
      )}
      {pendingRun?.kind === 'discard' && (
        <Popup
          openOnMount
          label="Discard changes of rows?"
          onClickOk={() => setPendingRun(null)}
          onClose={() => setPendingRun(null)}
          buttons={[
            <Button key="run" size="small" colorVariant="danger" label="Hold to discard and run" onClick={() => { setPendingRun(null); withParameters(pendingRun.statements, confirmAndExecute); }} />,
            <Button key="cancel" size="small" label="Cancel" onClick={() => setPendingRun(null)} />,
          ]}
        >
          <div className="console-unsafe">
            <p>{pendingRun.count} change(s) of rows in results were not submitted - they are lost when statements run again.</p>
          </div>
        </Popup>
      )}
      {pendingRun?.kind === 'confirm' && (
        <Popup
          openOnMount
          label={pendingRun.unsafe ? 'Change all rows?' : 'Confirm changes'}
          onClickOk={() => setPendingRun(null)}
          onClose={() => setPendingRun(null)}
          buttons={[
            <Button key="run" size="small" colorVariant="danger" label="Hold to execute" onClick={() => { setPendingRun(null); execute(pendingRun.statements); }} />,
            <Button key="cancel" size="small" label="Cancel" onClick={() => setPendingRun(null)} />,
          ]}
        >
          <div className="console-unsafe">
            {pendingRun.unsafe > 0 && <p>{pendingRun.unsafe === 1 ? 'Statement has' : `${pendingRun.unsafe} statements have`} no WHERE - every row of the table is changed.</p>}
            {pendingRun.changes.length > pendingRun.unsafe && <p>{pendingRun.changes.length === 1 ? 'This statement changes' : `These ${pendingRun.changes.length} statements change`} the database:</p>}
            {pendingRun.changes.map((sql, index) => <pre key={index} className="cmp-sql-preview">{sql}</pre>)}
          </div>
        </Popup>
      )}
    </div>
  );
}
