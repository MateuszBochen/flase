/** `name` or * of SHOW GRANTS */
const NAME = '(\\*|`(?:[^`]|``)*`)';
const GRANT = new RegExp(`^(GRANT|REVOKE) (.+?) ON (?:TABLE )?${NAME}\\.${NAME} (?:TO|FROM) `, 'i');

const unquote = (name: string): string => name === '*' ? '*' : name.slice(1, -1).replace(/``/g, '`');

/** database of grant is a pattern - % and _ are wildcards, \_ and \% are characters */
const matchesDatabase = (pattern: string, database: string): boolean => {
  if (pattern === '*' || pattern === database) return true;
  const source = pattern.replace(/\\([%_])|([%_])|([\s\S])/g, (match, escaped, wildcard, character) => {
    if (wildcard) return wildcard === '%' ? '[\\s\\S]*' : '[\\s\\S]';
    return (escaped || character).replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  });
  return new RegExp(`^${source}$`).test(database);
};

/**
 * tables whose structure can be changed by owner of the grants - lines of SHOW GRANTS (it has grants of active roles too);
 * REVOKE lines are partial revokes of MySQL 8 (global privilege without some databases)
 */
export const alterableTables = (grants: string[], database: string, tables: string[]): string[] => {
  let whole = false;
  const single = new Set<string>();
  let revoked = false;
  grants.forEach((line) => {
    const parsed = GRANT.exec(line);
    if (!parsed) return;
    const kind = parsed[1];
    // lists of columns are left out - column can be named ALTER
    const privileges = parsed[2].replace(/`(?:[^`]|``)*`/g, '').replace(/\([^)]*\)/g, '');
    if (!/(^|,\s*)(ALL PRIVILEGES|ALL|ALTER)\s*(,|$)/i.test(privileges)) return;
    const onDatabase = unquote(parsed[3]);
    const onTable = unquote(parsed[4]);
    if (kind.toUpperCase() === 'REVOKE') {
      if (onDatabase === database) revoked = true;
    } else if (onTable === '*') {
      if (onDatabase === '*') whole = true;
      else if (matchesDatabase(onDatabase, database)) {
        // grant on the database itself is not limited by partial revoke of the global one
        tables.forEach((table) => single.add(table));
      }
    } else if (onDatabase === database) {
      single.add(onTable);
    }
  });
  return tables.filter((table) => (whole && !revoked) || single.has(table));
};
