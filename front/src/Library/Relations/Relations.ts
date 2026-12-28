import {useEffect, useMemo, useState} from 'react';
import toast from 'react-hot-toast';
import {v4 as uuidv4} from 'uuid';
import EventBus from '../EventBus/EventBus';
import EventInterface from '../EventBus/EventInterface';
import TabMessages from '../WebSocket/TabMessages';
import MessageType from '../WebSocket/Enum/MessageType';
import CommandType from '../WebSocket/Enum/CommandType';
import {sendServerCommand} from '../Server/useServerRequest';
import ConnectionDataInterface from '../Connection/Interface/ConnectionDataInterface';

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
  /** stored on server of Flase for all users of the database, otherwise only in this browser */
  shared: boolean;
}

interface SharedInterface {
  /** server has a place for shared relations (FLASE_DATA_DIR) */
  enabled: boolean;
  relations: VirtualRelationInterface[];
  /** tables whose shared relations the user can change - right to change their structure in database */
  editable: string[];
}

const NOTHING_SHARED: SharedInterface = {enabled: false, relations: [], editable: []};

class RelationsWereChanged implements EventInterface<string> {
  constructor(private readonly key: string) {
  }

  getData(): string {
    return this.key;
  }
}

const storageKey = (connection: ConnectionDataInterface, database: string) => `virtual_relations:${connection.id}:${database}`;

/** last answer of server by key of storage */
const sharedLists: {[key: string]: SharedInterface} = {};

const loadOwn = (key: string): VirtualRelationInterface[] => {
  try {
    const list = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(list) ? list.filter((item) => item?.from && item.to && Array.isArray(item.columns)).map((item) => ({...item, shared: false})) : [];
  } catch (e) {
    return [];
  }
};

/** throws when storage is full */
const saveOwn = (key: string, relations: VirtualRelationInterface[]) => {
  if (relations.length) localStorage.setItem(key, JSON.stringify(relations.map(({shared, ...relation}) => relation)));
  else localStorage.removeItem(key);
};

/** answer of every command is the current list of shared relations */
const request = (connection: ConnectionDataInterface, database: string, command: CommandType, payload: object = {}): Promise<void> => new Promise((resolve, reject) => {
  const tabId = `relations:${uuidv4()}`;
  const key = storageKey(connection, database);
  const unsubscribe = TabMessages.subscribe<any>(tabId, (message) => {
    unsubscribe();
    if (message.message !== MessageType.RELATIONS) {
      reject(new Error(message.payload?.error || 'Relations were not saved'));
      return;
    }
    const {enabled, relations, editable} = message.payload;
    sharedLists[key] = {enabled, editable, relations: relations.map((relation: VirtualRelationInterface) => ({...relation, shared: true}))};
    EventBus.emit(new RelationsWereChanged(key));
    resolve();
  });
  sendServerCommand(connection, command, {...payload, database, tabId});
});

const Relations = {
  /** new or changed relation; when sharing was switched it is moved between browser and server */
  save: async (connection: ConnectionDataInterface, database: string, relation: VirtualRelationInterface, previous?: VirtualRelationInterface): Promise<void> => {
    const key = storageKey(connection, database);
    const {shared, ...content} = relation;
    if (shared) {
      await request(connection, database, CommandType.SAVE_RELATION, {relation: content});
      if (previous && !previous.shared) saveOwn(key, loadOwn(key).filter((item) => item.id !== relation.id));
    } else {
      // stored in browser first - relation is not lost when server refuses to remove the shared one
      const own = loadOwn(key);
      saveOwn(key, own.some((item) => item.id === relation.id) ? own.map((item) => item.id === relation.id ? relation : item) : [...own, relation]);
      if (previous?.shared) {
        try {
          await request(connection, database, CommandType.DELETE_RELATION, {id: relation.id});
        } catch (e) {
          saveOwn(key, own);
          throw e;
        }
      }
    }
    EventBus.emit(new RelationsWereChanged(key));
  },

  remove: async (connection: ConnectionDataInterface, database: string, relation: VirtualRelationInterface): Promise<void> => {
    const key = storageKey(connection, database);
    if (relation.shared) {
      await request(connection, database, CommandType.DELETE_RELATION, {id: relation.id});
    } else {
      saveOwn(key, loadOwn(key).filter((item) => item.id !== relation.id));
      EventBus.emit(new RelationsWereChanged(key));
    }
  },
};

/** virtual relations of database - shared ones and own ones of this browser */
export const useRelations = (connection: ConnectionDataInterface, database: string) => {
  const key = storageKey(connection, database);
  const [version, setVersion] = useState<number>(0);
  useEffect(() => {
    const changed = () => setVersion((previous) => previous + 1);
    const eventId = EventBus.subscribe<string>(RelationsWereChanged, (event) => event.getData() === key && changed());
    // changed in other browser tab
    const onStorage = (event: StorageEvent) => event.key === key && changed();
    window.addEventListener('storage', onStorage);
    request(connection, database, CommandType.GET_RELATIONS).catch((e) => toast.error(e.message, {id: key}));
    return () => {
      EventBus.unSub(eventId);
      window.removeEventListener('storage', onStorage);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return useMemo(() => {
    const shared = sharedLists[key] || NOTHING_SHARED;
    return {relations: [...shared.relations, ...loadOwn(key)], sharing: shared.enabled, editable: shared.editable};
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, version]);
};

export default Relations;
