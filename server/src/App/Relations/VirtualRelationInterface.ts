/** relation of tables or views known only to Flase - there is no foreign key in database */
export interface VirtualRelationInterface {
  id: string;
  /** table (view) pointing to the other one */
  from: string;
  to: string;
  /** pairs of columns, more of them for composite key */
  columns: {from: string, to: string}[];
  /** meaning of relation, shown when more relations join the same tables */
  name?: string;
}

/** tables and views of database as the user sees them */
export interface TableAccessInterface {
  visible: string[];
  /** structure of these can be changed by the user - ALTER privilege (MySQL), owner (PostgreSQL) */
  alterable: string[];
}

export default VirtualRelationInterface;
