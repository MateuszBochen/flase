import React, {useState} from 'react';
import Popup from '../../../UI/Popup/Popup';
import Button from '../../../UI/Button/Button';
import TableInformationInterface from '../../../Library/Table/Interface/TableInformationInterface';
import {VirtualRelationInterface} from '../../../Library/Relations/Relations';
import '../TableRecords/Structure/style.css';

interface VirtualRelationFormPropsInterface {
  tables: TableInformationInterface[];
  relation: VirtualRelationInterface;
  /** relation exists already - it is changed */
  isEdited: boolean;
  others: VirtualRelationInterface[];
  /** why the relation cannot be shared, null when it can */
  sharingRefused: string | null;
  busy: boolean;
  onSave: (relation: VirtualRelationInterface) => void;
  onCancel: () => void;
}

const signature = (relation: VirtualRelationInterface): string => JSON.stringify([relation.from, relation.to, relation.columns.map((pair) => [pair.from, pair.to]).sort()]);

/** VirtualRelationForm - pairs of columns of two tables or views; nothing is changed in database */
const VirtualRelationForm = (props: VirtualRelationFormPropsInterface) => {
  const [relation, setRelation] = useState<VirtualRelationInterface>(props.relation);
  const columnsOf = (name: string) => props.tables.find((table) => table.tableName === name)?.columns.map((column) => column.name) || [];
  const fromColumns = columnsOf(relation.from);
  const toColumns = columnsOf(relation.to);
  const setColumns = (columns: VirtualRelationInterface['columns']) => setRelation((previous) => ({...previous, columns}));
  const update = (index: number, values: Partial<{from: string, to: string}>) =>
    setColumns(relation.columns.map((pair, pairIndex) => pairIndex === index ? {...pair, ...values} : pair));

  const complete = !!relation.to && relation.columns.every((pair) => fromColumns.includes(pair.from) && toColumns.includes(pair.to));
  const exists = props.others.some((other) => other.id !== relation.id && signature(other) === signature(relation));
  const valid = complete && !exists;
  const save = () => {
    if (valid && !props.busy) props.onSave({...relation, name: relation.name?.trim() || undefined});
  };

  /** column removed from table since the relation was saved stays empty and has to be chosen again */
  const columnSelect = (value: string, columns: string[], label: string, onChange: (column: string) => void) => (
    <select value={columns.includes(value) ? value : ''} onChange={(event) => onChange(event.target.value)} aria-label={label}>
      <option value="" disabled>— column —</option>
      {columns.map((column) => <option key={column} value={column}>{column}</option>)}
    </select>
  );

  return (
    <Popup
      openOnMount
      label={`${props.isEdited ? 'Virtual relation' : 'Add virtual relation'} of ${relation.from}`}
      onClickOk={save}
      onClose={props.onCancel}
      buttons={[
        <Button key="save" size="small" colorVariant="success" label="Save" onClick={save} loading={props.busy} disabled={!valid} />,
        <Button key="cancel" size="small" label="Cancel" onClick={props.onCancel} />,
      ]}
    >
      <form className="cmp-structure-form" onSubmit={(event) => { event.preventDefault(); save(); }}>
        <label>
          Related to
          <select
            value={relation.to}
            onChange={(event) => setRelation({...relation, to: event.target.value, columns: relation.columns.map((pair) => ({...pair, to: ''}))})}
            aria-label="Related table"
          >
            {props.tables.map((table) => <option key={table.tableName} value={table.tableName}>{table.tableName}</option>)}
          </select>
        </label>
        <div className="foreign-key-pairs">
          {relation.columns.map((pair, index) => (
            <div className="foreign-key-pair" key={index}>
              {columnSelect(pair.from, fromColumns, `Column ${index + 1}`, (from) => update(index, {from}))}
              <span className="arrow">→</span>
              {columnSelect(pair.to, toColumns, `Related column ${index + 1}`, (to) => update(index, {to}))}
              {relation.columns.length > 1 && (
                <button type="button" onClick={() => setColumns(relation.columns.filter((item, itemIndex) => itemIndex !== index))} title="Remove column">✕</button>
              )}
            </div>
          ))}
          <button type="button" className="structure-section-action" onClick={() => setColumns([...relation.columns, {from: '', to: ''}])}>+ column (composite key)</button>
        </div>
        <label>
          Name
          <input value={relation.name || ''} maxLength={256} onChange={(event) => setRelation({...relation, name: event.target.value})} placeholder="optional, e.g. billing address" aria-label="Relation name" />
        </label>
        <label className="checkbox" title={props.sharingRefused || undefined}>
          <input
            type="checkbox"
            checked={relation.shared}
            disabled={!!props.sharingRefused}
            onChange={(event) => setRelation({...relation, shared: event.target.checked})}
          />
          Share with all users of this database
        </label>
        <div className="hint">
          {exists
            ? 'This relation already exists.'
            : `Used by ER diagram and query builder, nothing is changed in the database. ${props.sharingRefused || (relation.shared ? 'Stored on the server of Flase.' : 'Stored only in this browser.')}`}
        </div>
        <button type="submit" hidden />
      </form>
    </Popup>
  );
};

export default VirtualRelationForm;
