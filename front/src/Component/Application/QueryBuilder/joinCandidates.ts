import TableInformationInterface from '../../../Library/Table/Interface/TableInformationInterface';
import {VirtualRelationInterface} from '../../../Library/Relations/Relations';

/** way to join two tables - pairs of columns with AND */
export interface JoinCandidateInterface {
  label: string;
  virtual: boolean;
  pairs: {left: string, right: string}[];
}

/** relation seen from table with the key */
type DirectedType = {from: string, to: string, name: string, virtual: boolean, columns: {from: string, to: string}[]};

const foreignKeysOf = (table: TableInformationInterface): DirectedType[] => {
  const keys = new Map<string, DirectedType>();
  table.columns.forEach((column) => {
    const {reference} = column;
    if (!reference || reference.table.databaseName !== table.dataBaseName) return;
    // columns of composite key have the same constraint
    const id = JSON.stringify([reference.constraintName || column.name, reference.table.name]);
    const key = keys.get(id) || {from: table.tableName, to: reference.table.name, name: reference.constraintName || '', virtual: false, columns: []};
    key.columns.push({from: column.name, to: reference.columnName});
    keys.set(id, key);
  });
  return Array.from(keys.values());
};

/**
 * Relations of table already in query (left) and new table (right) - foreign keys first, then virtual relations.
 * The same columns are offered once, relation with column which does not exist anymore is left out.
 */
const joinCandidates = (left: TableInformationInterface, right: TableInformationInterface, virtual: VirtualRelationInterface[]): JoinCandidateInterface[] => {
  const virtualOf = (table: TableInformationInterface): DirectedType[] => virtual.filter((relation) => relation.from === table.tableName)
    .map((relation) => ({from: relation.from, to: relation.to, name: relation.name || '', virtual: true, columns: relation.columns}));
  const candidates: JoinCandidateInterface[] = [];
  const add = (relation: DirectedType, fromRight: boolean) => candidates.push({
    label: `${relation.columns.map((pair) => `${relation.from}.${pair.from} = ${relation.to}.${pair.to}`).join(' AND ')}${relation.name ? ` (${relation.name})` : ''}`,
    virtual: relation.virtual,
    pairs: relation.columns.map((pair) => fromRight ? {left: pair.to, right: pair.from} : {left: pair.from, right: pair.to}),
  });
  [foreignKeysOf, virtualOf].forEach((relationsOf) => {
    relationsOf(right).filter((relation) => relation.to === left.tableName).forEach((relation) => add(relation, true));
    // table joined with itself - both directions would be the same relation
    if (left.tableName !== right.tableName) {
      relationsOf(left).filter((relation) => relation.to === right.tableName).forEach((relation) => add(relation, false));
    }
  });
  const has = (table: TableInformationInterface, column: string) => table.columns.some((item) => item.name === column);
  const used = new Set<string>();
  return candidates.filter((candidate) => {
    const id = JSON.stringify(candidate.pairs.map((pair) => [pair.left, pair.right]).sort());
    if (used.has(id) || !candidate.pairs.every((pair) => has(left, pair.left) && has(right, pair.right))) return false;
    used.add(id);
    return true;
  });
};

export default joinCandidates;
