// file of shared relations and reading of privileges, without database: ts-node -T relation-store-test.ts
import {mkdtempSync, readdirSync, readFileSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import path from 'path';
import RelationStore from '../../server/src/App/Relations/RelationStore';
import {alterableTables} from '../../server/src/App/Driver/Drivers/Mysql/MysqlGrants';

let failures = 0;
const check = (name: string, ok: boolean, info: unknown = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? `  -- ${String(info).slice(0, 300)}` : ''}`);
};
const failure = (action: Promise<unknown>): Promise<string> => action.then(() => '', (e) => e.message);
const invalid = (value: unknown): string => {
  try {
    RelationStore.validate(value);
    return '';
  } catch (e: any) {
    return e.message;
  }
};
const relation = (from: string) => RelationStore.validate({from, to: 'b', columns: [{from: 'b_id', to: 'id'}]});

(async () => {
  delete process.env.FLASE_DATA_DIR;
  check('nothing is shared without FLASE_DATA_DIR', !RelationStore.isEnabled() && (await RelationStore.list('s', 'd')).length === 0);
  check('save without FLASE_DATA_DIR is refused', /FLASE_DATA_DIR/.test(await failure(RelationStore.update('s', 'd', () => [relation('a')]))));

  const parent = mkdtempSync(path.join(tmpdir(), 'flase-'));
  const directory = path.join(parent, 'data');
  const file = path.join(directory, 'relations.json');
  process.env.FLASE_DATA_DIR = directory;
  check('missing file is an empty list', (await RelationStore.list('s', 'd')).length === 0);
  await Promise.all(Array.from({length: 50}, (item, index) => RelationStore.update(`s${index % 2}`, 'd', (list) => [...list, relation(`t${index}`)])));
  check('changes at the same time are all saved', (await RelationStore.list('s0', 'd')).length === 25 && (await RelationStore.list('s1', 'd')).length === 25);
  check('other database of the server is separate', (await RelationStore.list('s0', 'other')).length === 0);
  check('no temporary file is left', readdirSync(directory).join() === 'relations.json', readdirSync(directory).join());
  check('refused change', await failure(RelationStore.update('s0', 'd', () => { throw new Error('no'); })) === 'no' && (await RelationStore.list('s0', 'd')).length === 25);
  await RelationStore.update('s0', 'd', () => []);
  check('change after refused one', JSON.parse(readFileSync(file, 'utf8')).databases.length === 1);

  // size of file - own database server of a user must not fill the disk
  const long = 'x'.repeat(256);
  const big = (count: number) => Array.from({length: count}, () => RelationStore.validate({from: long, to: long, columns: Array(32).fill({from: long, to: long})}));
  check('too big database is refused', /too big/.test(await failure(RelationStore.update('big', 'd', () => big(100)))));
  let full = '';
  for (let index = 0; index < 20 && !full; index++) full = await failure(RelationStore.update('big', `d${index}`, () => big(50)));
  check('full file is refused', /is full/.test(full) && readFileSync(file, 'utf8').length < 12 * 1024 * 1024, full);
  check('removing from full file', await failure(RelationStore.update('big', 'd0', () => [])) === '' && (await RelationStore.list('big', 'd0')).length === 0);

  writeFileSync(file, JSON.stringify({databases: [{server: 's', database: 'd', relations: [{from: 'a', to: 'b', columns: [{from: 'x', to: 'y'}]}, {from: 'a'}, null]}]}));
  const manual = await RelationStore.list('s', 'd');
  check('file written by hand - valid relations with stable id', manual.length === 1 && !!manual[0].id && (await RelationStore.list('s', 'd'))[0].id === manual[0].id);
  writeFileSync(file, '{broken');
  check('broken file is reported', /not valid JSON/.test(await failure(RelationStore.list('s', 'd'))));
  check('broken file is not overwritten', /not valid JSON/.test(await failure(RelationStore.update('s', 'd', () => [relation('a')]))) && readFileSync(file, 'utf8') === '{broken');

  check('invalid relations', [null, {}, {from: 'a', to: 'b'}, {from: 'a', to: 'b', columns: []}, {from: 'a', to: 'b', columns: [{from: 'x'}]}, {from: {}, to: 'b', columns: [{from: 'x', to: 'y'}]}]
    .every((value) => invalid(value) !== ''));
  check('unknown fields are left out', !('extra' in RelationStore.validate({from: 'a', to: 'b', columns: [{from: 'x', to: 'y', extra: 1}], extra: 1})));

  const tables = ['a', 'b'];
  const alterable = (...grants: string[]) => alterableTables(grants, 'my_shop', tables).join();
  check('grants: only SELECT', alterable('GRANT SELECT ON `my_shop`.* TO `u`@`%`', 'GRANT USAGE ON *.* TO `u`@`%`') === '');
  check('grants: all privileges', alterable('GRANT ALL PRIVILEGES ON *.* TO `u`@`%` WITH GRANT OPTION') === 'a,b');
  check('grants: ALTER of one table', alterable('GRANT SELECT, ALTER ON `my_shop`.`b` TO `u`@`%`') === 'b');
  check('grants: column named ALTER', alterable('GRANT SELECT (`ALTER`, `x, ALTER, y`, `a) , ALTER`), INSERT ON `my_shop`.`a` TO `u`@`%`', 'GRANT SELECT (id, ALTER, b) ON `my_shop`.`b` TO `u`@`%`') === ''
    && alterable('GRANT SELECT (`id`), ALTER ON `my_shop`.`a` TO `u`@`%`') === 'a');
  check('grants: ALTER ROUTINE is not ALTER', alterable('GRANT ALTER ROUTINE ON `my_shop`.* TO `u`@`%`') === '');
  check('grants: pattern of database', alterable('GRANT ALTER ON `my\\_%`.* TO `u`@`%`') === 'a,b' && alterable('GRANT ALTER ON `other%`.* TO `u`@`%`') === '');
  check('grants: other database', alterable('GRANT ALTER ON `shop`.* TO `u`@`%`') === '' && alterable('GRANT ALTER ON `shop`.`a` TO `u`@`%`') === '');
  check('grants: partial revoke', alterable('GRANT SELECT, ALTER ON *.* TO `u`@`%`', 'REVOKE ALTER ON `my_shop`.* FROM `u`@`%`') === '');

  console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
  process.exit(failures ? 1 : 0);
})();
