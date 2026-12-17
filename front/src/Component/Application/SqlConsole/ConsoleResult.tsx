import toast from 'react-hot-toast';
import React, {useCallback, useEffect, useRef} from 'react';
import RecordsView from '../../Table/RecordsView';
import RecordsViewRefInterface from '../../Table/Interface/RecordsViewRefInterface';
import ResultBuffer from '../../../Library/Console/ResultBuffer';
import ConnectionDataInterface from '../../../Library/Connection/Interface/ConnectionDataInterface';
import ColumnInterface from '../../../Library/Table/Interface/ColumnInterface';
import {CellValueType} from '../../Table/Interface/RecordsViewPropsInterface';
import DriverFactory from '../../../Library/Database/Driver/DriverFactory';
import openTableTab from '../TableRecords/openTableTab';
import './ConsoleResult.css';
import useRowChanges from '../../Table/Edit/useRowChanges';
import useConnectionSettings from '../../../Library/Connection/useConnectionSettings';
import QueryTiming from '../../../Library/Timing/QueryTiming';

interface ConsoleResultPropsInterface {
  buffer: ResultBuffer;
  connection: ConnectionDataInterface;
  /** file name of export */
  name: string;
  /** count of changes of rows which were not submitted */
  onPendingCount?: (tabId: string, count: number) => void;
}

/** ConsoleResult - rows of one statement in the data grid - rows identified by primary key can be changed and deleted */
export default (props: ConsoleResultPropsInterface) => {
  const recordsRef = useRef<RecordsViewRefInterface | null>(null);
  const connection = useConnectionSettings(props.connection);
  const {submitting, onPreviewChanges, onSubmitChanges, previewElement} = useRowChanges(props.connection, null, props.buffer.tabId, recordsRef);

  const {onPendingCount} = props;
  const bufferTabId = props.buffer.tabId;
  const pendingCountChanged = useCallback((count: number) => onPendingCount?.(bufferTabId, count), [onPendingCount, bufferTabId]);

  useEffect(() => {
    const view = recordsRef.current!;
    const {buffer} = props;
    // result received while its tab was hidden - render is measured from now
    if (buffer.finished !== null) QueryTiming.shown(buffer.tabId);
    const finish = (rows: number) => {
      view.setLimit(0, Math.max(rows, 1));
      view.setTotal(rows);
      view.setFinished(rows);
    };

    // what came before the view was shown
    if (buffer.columns) {
      view.setColumns(buffer.columns, buffer.editable, buffer.readOnlyReason);
    }
    view.addRows(buffer.rows);
    if (buffer.finished !== null) {
      finish(buffer.finished);
    }

    return buffer.subscribe((event) => {
      if (event.type === 'columns') {
        view.setColumns(event.columns, event.editable, event.readOnlyReason);
      } else if (event.type === 'rows') {
        view.appendRows(event.rows);
      } else {
        finish(event.rows);
      }
    });
  }, [props.buffer]);

  /** foreign keys work in console results too */
  const onOpenReference = useCallback((column: ColumnInterface, value: CellValueType, newTab: boolean) => {
    const reference = column.reference;
    if (!reference) return;
    let query: string;
    try {
      query = DriverFactory.getDriver(props.connection).getRowsQuery(reference.table, reference.table.databaseName, [{column: reference.columnName, value}]);
    } catch (e: any) {
      // long binary value - only its preview is known
      toast.error(e.message);
      return;
    }
    openTableTab(props.connection, reference.table, {query, newTab: true});
  }, [props.connection]);

  return (
    <div className="console-result-grid">
      <RecordsView
        ref={recordsRef}
        connection={props.connection}
        sqlLiteral={DriverFactory.getDriver(props.connection).sql}
        onPageChange={() => {}}
        onSort={() => {}}
        queryLoading={false}
        cellRender={undefined}
        onOpenReference={onOpenReference}
        exportName={props.name}
        timingTabId={props.buffer.tabId}
        onPreviewChanges={onPreviewChanges}
        onSubmitChanges={connection.readOnly ? undefined : onSubmitChanges}
        submitting={submitting}
        withoutInsert
        onPendingCount={pendingCountChanged}
      />
      {previewElement}
    </div>
  );
}
