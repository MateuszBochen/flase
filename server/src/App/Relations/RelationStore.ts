import {randomUUID} from 'crypto';
import {promises as fs} from 'fs';
import path from 'path';
import Settings from '../Settings/Settings';
import VirtualRelationInterface from './VirtualRelationInterface';

/** relations of one database (schema) of one server */
type DatabaseRelationsType = {server: string, database: string, relations: VirtualRelationInterface[]};
type FileType = {version: 1, databases: DatabaseRelationsType[]};

const FILE_NAME = 'relations.json';
const MAX_NAME = 256;
const MAX_COLUMNS = 32;
const MAX_RELATIONS = 5000;
/** limits of text in file - anybody who can add a connection can store relations of own database */
const MAX_DATABASE_SIZE = 1024 * 1024;
const MAX_FILE_SIZE = 10 * 1024 * 1024;

const isName = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '' && value.length <= MAX_NAME;

/**
 * Virtual relations shared by all users of a database, in JSON file of FLASE_DATA_DIR (without it nothing is shared).
 * The file is read for every request - it can be edited or replaced by hand; writes wait for each other and replace
 * the whole file at once, so it is never half written.
 * @author Mateusz Bochen
 */
class RelationStore {
  private static queue: Promise<unknown> = Promise.resolve();

  static isEnabled(): boolean {
    return Settings.getDataDirectory() !== null;
  }

  /** relation from browser with known fields only, throws when it is not valid */
  static validate(value: any): VirtualRelationInterface {
    if (!value || !isName(value.from) || !isName(value.to)) {
      throw new Error('Relation needs both tables');
    }
    const columns = Array.isArray(value.columns) ? value.columns : [];
    if (!columns.length || columns.length > MAX_COLUMNS || !columns.every((pair: any) => pair && isName(pair.from) && isName(pair.to))) {
      throw new Error('Relation needs pairs of columns');
    }
    const name = typeof value.name === 'string' ? value.name.trim().slice(0, MAX_NAME) : '';
    return {
      id: isName(value.id) ? value.id : randomUUID(),
      from: value.from,
      to: value.to,
      columns: columns.map((pair: any) => ({from: pair.from, to: pair.to})),
      ...(name ? {name} : {}),
    };
  }

  static async list(server: string, database: string): Promise<VirtualRelationInterface[]> {
    return RelationStore.isEnabled() ? RelationStore.find(await RelationStore.read(), server, database)?.relations || [] : [];
  }

  /** change gets current relations and returns the new ones, it may throw to refuse the change */
  static update(server: string, database: string, change: (relations: VirtualRelationInterface[]) => VirtualRelationInterface[]): Promise<void> {
    const result = RelationStore.queue.then(async () => {
      if (!RelationStore.isEnabled()) {
        throw new Error('Relations cannot be shared - FLASE_DATA_DIR is not set on server of Flase');
      }
      const content = await RelationStore.read();
      const previous = RelationStore.find(content, server, database)?.relations || [];
      const relations = change(previous);
      if (relations.length > MAX_RELATIONS) {
        throw new Error(`More than ${MAX_RELATIONS} relations of one database are not supported`);
      }
      const others = content.databases.filter((item) => item.server !== server || item.database !== database);
      const next: FileType = {version: 1, databases: relations.length ? [...others, {server, database, relations}] : others};
      const size = JSON.stringify(relations).length;
      // removing is possible also in file which is already too big
      if (size > JSON.stringify(previous).length) {
        if (size > MAX_DATABASE_SIZE) throw new Error('Shared relations of this database are too big');
        if (JSON.stringify(next).length > MAX_FILE_SIZE) throw new Error('File of shared relations on server of Flase is full');
      }
      await RelationStore.write(next);
    });
    // failed change does not stop the next ones
    RelationStore.queue = result.catch(() => undefined);
    return result;
  }

  private static find(content: FileType, server: string, database: string): DatabaseRelationsType | undefined {
    return content.databases.find((item) => item.server === server && item.database === database);
  }

  private static file(): string {
    return path.join(Settings.getDataDirectory()!, FILE_NAME);
  }

  private static async read(): Promise<FileType> {
    let text: string;
    try {
      text = await fs.readFile(RelationStore.file(), 'utf8');
    } catch (e: any) {
      if (e?.code === 'ENOENT') return {version: 1, databases: []};
      throw new Error(`Shared relations cannot be read (${e?.code || e?.message})`);
    }
    let content: any;
    try {
      content = JSON.parse(text);
    } catch (e) {
      // not replaced by an empty one - relations would be lost
      throw new Error(`Shared relations cannot be read - ${FILE_NAME} is not valid JSON`);
    }
    if (!Array.isArray(content?.databases)) {
      throw new Error(`Shared relations cannot be read - ${FILE_NAME} has no list of databases`);
    }
    // edited by hand - only valid relations are used
    return {
      version: 1,
      databases: content.databases.filter((item: any) => item && isName(item.server) && isName(item.database) && Array.isArray(item.relations))
        .map((item: any) => ({server: item.server, database: item.database, relations: item.relations.flatMap((relation: any) => {
          try {
            // missing id must be the same in every reading - otherwise the relation could not be changed
            return [RelationStore.validate({...relation, id: relation?.id || `${relation?.from}:${relation?.to}:${JSON.stringify(relation?.columns)}`.slice(0, MAX_NAME)})];
          } catch (e) {
            return [];
          }
        })})),
    };
  }

  private static async write(content: FileType): Promise<void> {
    const file = RelationStore.file();
    const temporary = `${file}.${process.pid}.tmp`;
    try {
      await fs.mkdir(path.dirname(file), {recursive: true});
      await fs.writeFile(temporary, `${JSON.stringify(content, null, 2)}\n`);
      await fs.rename(temporary, file);
    } catch (e: any) {
      await fs.unlink(temporary).catch(() => undefined);
      throw new Error(`Shared relations cannot be saved (${e?.code || e?.message}) - check FLASE_DATA_DIR of server of Flase`);
    }
  }
}

export default RelationStore;
