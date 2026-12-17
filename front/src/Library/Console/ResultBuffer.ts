import ColumnInterface from '../Table/Interface/ColumnInterface';
import EditableResultInterface from '../Record/Interface/EditableResultInterface';
import {SingleRowType} from '../../Component/Table/Interface/RecordsViewPropsInterface';

export type ResultBufferEventType =
  | {type: 'columns', columns: ColumnInterface[], editable: EditableResultInterface | null, readOnlyReason?: string}
  | {type: 'rows', rows: SingleRowType[]}
  | {type: 'finished', rows: number};

/**
 * Rows of one statement result. Messages can come before the result view is shown,
 * the view reads what is buffered and then listens for the rest.
 */
class ResultBuffer {
  columns: ColumnInterface[] | null = null;
  editable: EditableResultInterface | null = null;
  readOnlyReason?: string;
  rows: SingleRowType[] = [];
  finished: number | null = null;
  private readonly listeners = new Set<(event: ResultBufferEventType) => void>();

  /** tab of the result (`${run}:${index}`) - timing of the query */
  constructor(readonly tabId: string = '') {
  }

  push(event: ResultBufferEventType): void {
    if (event.type === 'columns') {
      this.columns = event.columns;
      this.editable = event.editable;
      this.readOnlyReason = event.readOnlyReason;
    } else if (event.type === 'rows') {
      this.rows.push(...event.rows);
    } else {
      this.finished = event.rows;
    }
    this.listeners.forEach((listener) => listener(event));
  }

  subscribe(listener: (event: ResultBufferEventType) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

export default ResultBuffer;
