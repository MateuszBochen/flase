import React from 'react';
import {COLUMN_LABEL_MODES, ColumnLabelModeType, setColumnLabelMode, useColumnLabelMode} from '../../Library/Table/ColumnLabels';

/** ColumnLabelSelect - columns shown by name, comment or both */
export default () => {
  const mode = useColumnLabelMode();
  return (
    <label className="column-label-select" title="Text of columns - columns without comment are shown by name">
      Columns{' '}
      <select value={mode} onChange={(event) => setColumnLabelMode(event.target.value as ColumnLabelModeType)} aria-label="Column labels">
        {COLUMN_LABEL_MODES.map((item) => <option key={item.mode} value={item.mode}>{item.label}</option>)}
      </select>
    </label>
  );
};
