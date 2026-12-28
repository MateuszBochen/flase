import TableInformationInterface from '../../../Library/Table/Interface/TableInformationInterface';
import ColumnInterface from '../../../Library/Table/Interface/ColumnInterface';
import {VirtualRelationInterface} from '../../../Library/Relations/Relations';
import {columnLabel, ColumnLabelModeType, textCells} from '../../../Library/Table/ColumnLabels';

export const HEADER_HEIGHT = 26;
export const ROW_HEIGHT = 18;
const CHAR_WIDTH = 7;
const COLUMN_GAP = 90;
const TABLE_GAP = 28;
/** taller column of tables is wrapped into next column */
const MAX_COLUMN_HEIGHT = 1400;

export type BoxType = {x: number, y: number, width: number, height: number};

/** one relation line - column of table points to column of referenced table */
export type RelationType = {
  from: string,
  fromColumn: string,
  to: string,
  toColumn: string,
  constraint?: string,
  /** line is not a foreign key */
  virtual?: VirtualRelationInterface,
};

export const tableHeight = (table: TableInformationInterface): number => HEADER_HEIGHT + Math.max(1, table.columns.length) * ROW_HEIGHT + 6;

/** longer comment is cut, the whole one is in tooltip */
const MAX_COMMENT_CELLS = 40;
const MAX_WIDTH = 380;
const MAX_WIDTH_WITH_COMMENTS = 620;

export const erColumnLabel = (column: ColumnInterface, mode: ColumnLabelModeType): string => columnLabel(column, mode, MAX_COMMENT_CELLS);

export const tableWidth = (table: TableInformationInterface, mode: ColumnLabelModeType): number => {
  const longest = Math.max(
    table.tableName.length + 2,
    ...table.columns.map((column) => textCells(erColumnLabel(column, mode)) + (column.type || '').length + 6),
  );
  return Math.min(mode === 'name' ? MAX_WIDTH : MAX_WIDTH_WITH_COMMENTS, Math.max(150, longest * CHAR_WIDTH + 16));
};

/** foreign keys of tables in diagram (references to other databases are left out) */
export const relationsOf = (tables: TableInformationInterface[]): RelationType[] => {
  const names = new Set(tables.map((table) => table.tableName));
  return tables.flatMap((table) => table.columns
    .filter((column) => column.reference && column.reference.table.databaseName === table.dataBaseName && names.has(column.reference.table.name))
    .map((column) => ({
      from: table.tableName,
      fromColumn: column.name,
      to: column.reference!.table.name,
      toColumn: column.reference!.columnName,
      constraint: column.reference!.constraintName,
    })));
};

/** virtual relations of tables in diagram - one line for every pair of columns */
export const virtualRelationsOf = (tables: TableInformationInterface[], relations: VirtualRelationInterface[]): RelationType[] => {
  if (!relations.length) return [];
  const names = new Set(tables.map((table) => table.tableName));
  return relations.filter((relation) => names.has(relation.from) && names.has(relation.to))
    .flatMap((relation) => relation.columns.map((pair) => ({from: relation.from, fromColumn: pair.from, to: relation.to, toColumn: pair.to, virtual: relation})));
};

/**
 * Layered layout - referenced tables are left of tables pointing to them.
 * Tables without any relation are placed in grid after related ones.
 */
export const autoLayout = (tables: TableInformationInterface[], relations: RelationType[], mode: ColumnLabelModeType): {[table: string]: BoxType} => {
  // referenced tables of each table - relations are not searched again for every table (thousands of tables)
  const referencedBy = new Map<string, string[]>();
  relations.forEach((relation) => {
    if (relation.to === relation.from) return;
    const referenced = referencedBy.get(relation.from);
    if (referenced) referenced.push(relation.to);
    else referencedBy.set(relation.from, [relation.to]);
  });
  const level = new Map<string, number>();
  const visiting = new Set<string>();
  const levelOf = (name: string): number => {
    if (level.has(name)) return level.get(name)!;
    if (visiting.has(name)) return 0;
    visiting.add(name);
    const referenced = referencedBy.get(name) || [];
    let value = 0;
    referenced.forEach((to) => {
      value = Math.max(value, 1 + levelOf(to));
    });
    visiting.delete(name);
    level.set(name, value);
    return value;
  };

  const related = new Set(relations.flatMap((relation) => [relation.from, relation.to]));
  const connected = tables.filter((table) => related.has(table.tableName));
  const isolated = tables.filter((table) => !related.has(table.tableName));
  const boxes: {[table: string]: BoxType} = {};

  // tables of each layer in one pass
  const byLevel = new Map<number, TableInformationInterface[]>();
  connected.forEach((table) => {
    const current = levelOf(table.tableName);
    const inLevel = byLevel.get(current);
    if (inLevel) inLevel.push(table);
    else byLevel.set(current, [table]);
  });

  // columns of layers, long layer is wrapped
  let x = 20;
  const levels = Array.from(byLevel.keys()).sort((a, b) => a - b);
  levels.forEach((current) => {
    const inLevel = byLevel.get(current)!.sort((a, b) => a.tableName.localeCompare(b.tableName));
    let y = 20;
    let columnWidth = 0;
    inLevel.forEach((table) => {
      const height = tableHeight(table);
      if (y > 20 && y + height > MAX_COLUMN_HEIGHT) {
        x += columnWidth + COLUMN_GAP;
        y = 20;
        columnWidth = 0;
      }
      const width = tableWidth(table, mode);
      boxes[table.tableName] = {x, y, width, height};
      y += height + TABLE_GAP;
      columnWidth = Math.max(columnWidth, width);
    });
    x += columnWidth + COLUMN_GAP;
  });

  // tables without relations - rows of grid
  const startX = connected.length ? x + 40 : 20;
  const perRow = Math.max(1, Math.ceil(Math.sqrt(isolated.length)));
  let rowY = 20;
  for (let index = 0; index < isolated.length; index += perRow) {
    const row = isolated.slice(index, index + perRow);
    let rowX = startX;
    row.forEach((table) => {
      const width = tableWidth(table, mode);
      boxes[table.tableName] = {x: rowX, y: rowY, width, height: tableHeight(table)};
      rowX += width + TABLE_GAP;
    });
    rowY += Math.max(...row.map(tableHeight)) + TABLE_GAP;
  }
  return boxes;
};
