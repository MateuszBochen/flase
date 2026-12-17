import QueryPlace from './UI/QueryPlace';
import Box from '../../../UI/Box/Box';

import './style/style.css';
import TableRecordsPropsInterface from './Interface/TableRecordsPropsInterface';
import GridView from './UI/GridView';
import {useCallback, useRef, useState} from 'react';
import StructureView, {StructureViewRefInterface} from './Structure/StructureView';
import TableInterface from '../../../Library/Table/Interface/TableInterface';
import TableManager from '../../../Library/Table/TableManager';
import EventBus from '../../../Library/EventBus/EventBus';
import {TableViewType} from './Interface/QueryPlacePropsInterface';
import TableOperations, {TableOperationsRefInterface, TableOperationType} from './Structure/TableOperations';
import {StructureChangeType} from '../../../Library/Table/Interface/StructureChangeInterface';
import QueryRefreshWasRequested from './Event/QueryRefreshWasRequested';
import openTableTab from './openTableTab';
import openConsole from '../../DatabaseOperations/openConsole';
import ExplainPopup from './UI/ExplainPopup';
import NewTabComponentWasSelected from '../../ApplicationRenderer/Event/NewTabComponentWasSelected';
import TransferTab, {TransferTabPropsInterface} from '../Transfer/TransferTab';
import QueryInterface from '../../../Library/Database/Interface/QueryInterface';
import useConnectionSettings from '../../../Library/Connection/useConnectionSettings';
import FindReplacePopup from './UI/FindReplacePopup';

/** TableRecords */
const TableRecords = (props: TableRecordsPropsInterface) => {
  const connection = useConnectionSettings(props.connection);
  const [view, setView] = useState<TableViewType>(props.initialView || 'data');
  /** table does not exist under this name anymore */
  const [gone, setGone] = useState<string | null>(null);
  const structureRef = useRef<StructureViewRefInterface | null>(null);
  const operationsRef = useRef<TableOperationsRefInterface | null>(null);
  /** current query of data view - written by query place, read by grid */
  const queryRef = useRef<QueryInterface | null>(null);
  /** query shown in EXPLAIN popup */
  const [explainQuery, setExplainQuery] = useState<string | null>(null);
  const [findReplace, setFindReplace] = useState<boolean>(false);

  const tabId = props.tabId || '';
  const table: TableInterface = {databaseName: props.database.name, name: props.table.tableName};

  /** open other table (e.g. from foreign key, copy, rename) in new tab */
  const onOpenTable = useCallback((target: TableInterface) => {
    openTableTab(props.connection, target, {newTab: true});
  }, [props.connection]);

  const onReload = () => {
    if (view === 'data') {
      EventBus.emit<string>(new QueryRefreshWasRequested(tabId));
    } else {
      structureRef.current?.reload();
    }
  };

  /** rename / copy / truncate / drop was executed */
  const onTableOperationApplied = (change: StructureChangeType) => {
    TableManager.getInstance().askForTableList(props.connection, {name: table.databaseName}, true);
    switch (change.kind) {
      case 'truncate':
        EventBus.emit<string>(new QueryRefreshWasRequested(tabId));
        structureRef.current?.reload();
        break;
      case 'copy':
        onOpenTable({databaseName: table.databaseName, name: change.newName});
        break;
      case 'rename':
        setGone(`Table was renamed to ${change.newName}.`);
        setView('structure');
        onOpenTable({databaseName: table.databaseName, name: change.newName});
        break;
      case 'drop':
        setGone('Table was dropped.');
        setView('structure');
        break;
    }
  };

  return (
    <Box className="table-records-root">
      <QueryPlace
        database={props.database}
        connection={props.connection}
        table={props.table}
        tabId={tabId}
        initialQuery={props.initialQuery}
        queryRef={queryRef}
        view={view}
        onViewChange={setView}
        onOpenViewInNewTab={(newView) => openTableTab(props.connection, table, {newTab: true, view: newView})}
        onReload={onReload}
        onTableOperation={(operation: TableOperationType) => operationsRef.current?.start(operation)}
        tableOperationsDisabled={!!gone}
        readOnly={!!connection.readOnly}
        onExplain={() => queryRef.current && setExplainQuery(queryRef.current.query)}
        onOpenConsole={() => queryRef.current && openConsole(props.connection, table.databaseName, {
          sql: `${queryRef.current.query.trim().replace(/;$/, '')};`,
          tabName: `${table.databaseName}.${table.name}`,
        })}
        onFindReplace={() => setFindReplace(true)}
        onTransfer={() => EventBus.emit(new NewTabComponentWasSelected<TransferTabPropsInterface>({
          component: TransferTab,
          props: {connection: props.connection, database: table.databaseName, table: table.name},
          tabName: `Import / export: ${table.databaseName}.${table.name}`,
          isActive: false,
          activate: true,
        }))}
      />
      <div className="table-records-body">
        {/* both views stay mounted - query, history and pending changes survive switching */}
        <div className="table-records-view" style={{display: view === 'data' ? undefined : 'none'}}>
          <GridView
            database={props.database}
            connection={props.connection}
            table={props.table}
            tabId={tabId}
            queryRef={queryRef}
          />
        </div>
        <div className="table-records-view" style={{display: view === 'structure' ? undefined : 'none'}}>
          <StructureView
            ref={structureRef}
            connection={props.connection}
            table={table}
            structureTabId={`${tabId}:structure`}
            dataTabId={tabId}
            visible={view === 'structure'}
            gone={gone}
            onOpenTable={onOpenTable}
          />
        </div>
      </div>
      {explainQuery && (
        <ExplainPopup
          connection={props.connection}
          database={props.database.name}
          query={explainQuery}
          tabId={tabId}
          onClose={() => setExplainQuery(null)}
        />
      )}
      {findReplace && (
        <FindReplacePopup
          connection={props.connection}
          table={table}
          columns={TableManager.getInstance().getTablesListForDatabase(props.connection, props.database).find((item) => item.tableName === table.name)?.columns || props.table.columns}
          tabId={`${tabId}:find-replace`}
          readOnly={!!connection.readOnly}
          onClose={() => setFindReplace(false)}
          onApplied={() => {
            setFindReplace(false);
            EventBus.emit<string>(new QueryRefreshWasRequested(tabId));
          }}
        />
      )}
      <TableOperations
        ref={operationsRef}
        connection={props.connection}
        table={table}
        operationsTabId={`${tabId}:operations`}
        onApplied={onTableOperationApplied}
      />
    </Box>
  );
}

export default TableRecords;
