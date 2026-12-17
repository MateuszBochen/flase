import React, {RefObject, useCallback, useEffect, useRef, useState} from 'react';
import toast from 'react-hot-toast';
import ConnectionDataInterface from '../../../Library/Connection/Interface/ConnectionDataInterface';
import Database from '../../../Library/Database/Interface/Database';
import EditableResultInterface from '../../../Library/Record/Interface/EditableResultInterface';
import RowChangeInterface from '../../../Library/Record/Interface/RowChangeInterface';
import RowChangesResultInterface from '../../../Library/Record/Interface/RowChangesResultInterface';
import QueryErrorInterface from '../../../Library/Record/Interface/QueryErrorInterface';
import RecordManager from '../../../Library/Record/RecordManager';
import TabMessages from '../../../Library/WebSocket/TabMessages';
import MessageType from '../../../Library/WebSocket/Enum/MessageType';
import CommandType from '../../../Library/WebSocket/Enum/CommandType';
import Popup from '../../../UI/Popup/Popup';
import Button from '../../../UI/Button/Button';
import {RowChangesOptionsType} from '../Interface/RecordsViewPropsInterface';
import RecordsViewRefInterface from '../Interface/RecordsViewRefInterface';

type PendingSubmitType = {
  editable: EditableResultInterface;
  changes: RowChangeInterface[];
  options: RowChangesOptionsType;
};

/**
 * Saving of pending changes of grid (data of table, result of SQL console): SQL preview, confirmation required by
 * connection, execution and writing of saved values into the grid.
 */
const useRowChanges = (
  connection: ConnectionDataInterface,
  /** database selected for the changes, database of the edited table when not set */
  database: Database | null,
  tabId: string,
  recordsRef: RefObject<RecordsViewRefInterface | null>,
  /** rows were inserted - their values must be loaded from database */
  onReloadNeeded?: () => void,
) => {
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [sqlPreview, setSqlPreview] = useState<string[] | null>(null);
  /** changes waiting for preview answer / confirmation */
  const pendingSubmit = useRef<PendingSubmitType | null>(null);
  const onReloadNeededRef = useRef(onReloadNeeded);
  onReloadNeededRef.current = onReloadNeeded;

  useEffect(() => TabMessages.subscribe<any>(tabId, (message) => {
    switch (message.message) {
      case MessageType.QUERY_ERROR:
        // grid and pending changes are kept, error itself is shown as toast
        if ((message.payload as QueryErrorInterface).command === CommandType.APPLY_ROW_CHANGES) setSubmitting(false);
        break;
      case MessageType.ROW_CHANGES_PREVIEW:
        setSubmitting(false);
        setSqlPreview((message.payload as RowChangesResultInterface).statements);
        break;
      case MessageType.ROW_CHANGES_APPLIED:
        setSubmitting(false);
        setSqlPreview(null);
        pendingSubmit.current = null;
        toast.success(`Saved, ${(message.payload as RowChangesResultInterface).affectedRows} row(s) affected`);
        // updated / deleted rows are changed in place, grid stays where it is
        if (recordsRef.current?.commitChanges()) onReloadNeededRef.current?.();
        break;
    }
  }), [tabId, recordsRef]);

  const send = useCallback((editable: EditableResultInterface, changes: RowChangeInterface[], options: RowChangesOptionsType, dryRun: boolean) => {
    setSubmitting(true);
    pendingSubmit.current = {editable, changes, options};
    RecordManager.getInstance().applyRowChanges(connection, {
      tabId,
      database: database || {name: editable.table.databaseName},
      table: editable.table,
      changes,
      dryRun,
      ignoreForeignKeys: options.ignoreForeignKeys,
    });
  }, [connection, database, tabId]);

  const onPreviewChanges = useCallback((editable: EditableResultInterface, changes: RowChangeInterface[], options: RowChangesOptionsType) => {
    send(editable, changes, options, true);
  }, [send]);

  /** with confirmation required, sql is shown first and executed after confirm */
  const onSubmitChanges = useCallback((editable: EditableResultInterface, changes: RowChangeInterface[], options: RowChangesOptionsType) => {
    send(editable, changes, options, !!connection.changeConfirmationRequired);
  }, [send, connection]);

  const executePreviewed = () => {
    const pending = pendingSubmit.current;
    if (pending) send(pending.editable, pending.changes, pending.options, false);
  };

  const previewElement = sqlPreview && (
    <Popup
      openOnMount
      label={connection.changeConfirmationRequired ? 'Confirm changes' : 'SQL preview'}
      onClickOk={() => setSqlPreview(null)}
      onClose={() => setSqlPreview(null)}
      buttons={[
        <Button key="execute" size="small" colorVariant="success" label="Execute" loading={submitting} onClick={executePreviewed} />,
        <Button key="close" size="small" label="Close" onClick={() => setSqlPreview(null)} />,
      ]}
    >
      <pre className="cmp-sql-preview">{sqlPreview.map((statement) => `${statement};`).join('\n')}</pre>
    </Popup>
  );

  return {submitting, onPreviewChanges, onSubmitChanges, previewElement};
};

export default useRowChanges;
