import ColumnInterface from './ColumnInterface';


interface TableInformationInterface {
  tableName: string,
  dataBaseName: string,
  preload: boolean,
  columns: ColumnInterface[],
  primaryColumns: ColumnInterface[],
  uniqueColumns: ColumnInterface[],
  /** kind of view, missing for table */
  view?: 'view' | 'materialized',
}

export default TableInformationInterface;
