import ConnectionDataInterface from './Interface/ConnectionDataInterface';
import SettingsAPI from '../Settings/SettingsAPI';
import toast from 'react-hot-toast';
import EventBus from '../EventBus/EventBus';
import NewConnectionWasAdded from './Event/NewConnectionWasAdded';
import ConnectionWasUpdated from './Event/ConnectionWasUpdated';
import ConnectionWasRemoved from './Event/ConnectionWasRemoved';
import EstablishedConnectionInterface from './Interface/EstablishedConnectionInterface';
import ConnectionListWasChanged from './Event/ConnectionListWasChanged';
import PasswordVault from './PasswordVault';
import JwtExpiration from './JwtExpiration';


class ConnectionSettings {
  private static instance: ConnectionSettings;
  private readonly SETTINGS_KEY_NAME = 'connections';
  private readonly SETTINGS_KEY_ESTABLISHED_NAME = 'established_connections';

  private readonly connections: ConnectionDataInterface[] = [];
  /** defined by administrator on server - not stored in browser */
  private predefined: ConnectionDataInterface[] = [];
  /** own connections are allowed by server */
  private allowCustom: boolean = true;
  private establishedConnections: {[key:string]: EstablishedConnectionInterface} = {};

  public static getInstance(): ConnectionSettings {
    if(!ConnectionSettings.instance) {
      ConnectionSettings.instance = new ConnectionSettings();
    }

    return ConnectionSettings.instance;
  }

  constructor() {
    const storedSettings = SettingsAPI.getSettings<ConnectionDataInterface[]>(this.SETTINGS_KEY_NAME);
    const storedEstablishedConnections = SettingsAPI.getSettings<{[key:string]: EstablishedConnectionInterface}>(this.SETTINGS_KEY_ESTABLISHED_NAME);
    // stored data of other version or edited by hand - only items of valid shape are used
    this.connections = Array.isArray(storedSettings) ? storedSettings.filter(ConnectionSettings.isConnection) : [];
    this.establishedConnections = {};
    if (storedEstablishedConnections && typeof storedEstablishedConnections === 'object' && !Array.isArray(storedEstablishedConnections)) {
      Object.entries(storedEstablishedConnections).forEach(([id, established]) => {
        if (established && typeof established === 'object' && typeof established.user?.token === 'string'
          && ConnectionSettings.isConnection(established.connection) && established.connection.id === id) {
          this.establishedConnections[id] = established;
        }
      });
    }
    // connection added, changed or deleted in other browser tab
    window.addEventListener('storage', (event) => {
      if (event.key === this.SETTINGS_KEY_NAME) this.syncConnections();
    });
  }

  /**
   * takes over changes of list made in other browser tabs - called also before every change of the list,
   * otherwise it would be written without them. Objects are changed in place (open tabs keep reference).
   */
  private syncConnections() {
    const settings = SettingsAPI.getSettings<ConnectionDataInterface[]>(this.SETTINGS_KEY_NAME);
    // missing or damaged list is not a deletion of all connections
    if (!Array.isArray(settings)) {
      return;
    }
    const stored = settings.filter(ConnectionSettings.isConnection);
    const removed = this.connections.filter((item) => !stored.some((storedItem) => storedItem.id === item.id));
    const updated: ConnectionDataInterface[] = [];
    let added = false;
    const next = stored.map((item) => {
      const existing = this.connections.find((known) => known.id === item.id);
      if (!existing) {
        added = true;
        return item;
      }
      if (JSON.stringify(existing) !== JSON.stringify(item)) {
        // setting which is not stored any more (e.g. color) is unset
        const unset = Object.fromEntries(Object.keys(existing).map((key) => [key, undefined]));
        Object.assign(existing, unset, item);
        updated.push(existing);
      }
      return existing;
    });
    this.connections.splice(0, this.connections.length, ...next);
    updated.forEach((item) => EventBus.emit(new ConnectionWasUpdated(item)));
    removed.forEach((item) => EventBus.emit(new ConnectionWasRemoved(item)));
    if (added) EventBus.emit(new ConnectionListWasChanged());
  }

  private static isConnection(item: any): item is ConnectionDataInterface {
    return !!item && typeof item === 'object' && typeof item.id === 'string' && !!item.id && typeof item.dsn === 'string';
  }


  /**
   * connections defined on server; objects of known ids are updated in place (open tabs keep reference)
   * without allowed own connections the stored ones are hidden (they stay stored, server refuses them)
   */
  applyServerConfig = (predefined: ConnectionDataInterface[], allowCustom: boolean) => {
    this.predefined = predefined.map((item) => {
      const existing = this.predefined.find((known) => known.id === item.id);
      return existing ? Object.assign(existing, item) : {...item, predefined: true};
    });
    this.allowCustom = allowCustom;
    EventBus.emit(new ConnectionListWasChanged());
  }

  canAddConnections = (): boolean => this.allowCustom;

  addNewConnection = (data: ConnectionDataInterface) => {
    if (!this.allowCustom) {
      toast.error('Only connections defined by administrator are allowed');
      return;
    }
    this.syncConnections();
    const areExistInList = this.getConnections().some((storedConnection) => storedConnection.displayName === data.displayName);
    if (areExistInList) {
      toast.error('Connection with same name already exist');
      return;
    }

    this.connections.push(data);
    SettingsAPI.setSettings<ConnectionDataInterface[]>(this.SETTINGS_KEY_NAME, this.connections);
    toast.success('New connection was added');
    EventBus.emit(new NewConnectionWasAdded(data));
  }

  /**
   * name, color, read only... of existing connection.
   * Objects are changed in place - tabs keep reference to the same connection object and see new settings.
   */
  updateConnection = (id: string, changes: Partial<ConnectionDataInterface>): boolean => {
    this.syncConnections();
    const connection = this.connections.find((item) => item.id === id);
    if (!connection) {
      return false;
    }
    if (changes.displayName && this.getConnections().some((item) => item.id !== id && item.displayName === changes.displayName)) {
      toast.error('Connection with same name already exist');
      return false;
    }
    Object.assign(connection, changes);
    SettingsAPI.setSettings<ConnectionDataInterface[]>(this.SETTINGS_KEY_NAME, this.connections);
    // commands are sent with connection stored at login - server reads read only flag from it
    const established = this.establishedConnections[id];
    if (established) {
      Object.assign(established.connection, changes);
      this.storeEstablishedConnection(established);
    }
    EventBus.emit(new ConnectionWasUpdated(connection));
    return true;
  }

  /** saved connection is deleted (it must be disconnected before) */
  removeConnection = (id: string): void => {
    this.syncConnections();
    const index = this.connections.findIndex((item) => item.id === id);
    if (index === -1) {
      return;
    }
    const [removed] = this.connections.splice(index, 1);
    SettingsAPI.setSettings<ConnectionDataInterface[]>(this.SETTINGS_KEY_NAME, this.connections);
    if (this.establishedConnections[id]) {
      this.removeEstablishedConnection(this.establishedConnections[id]);
    }
    // remembered password of the connection
    PasswordVault.remove(id).catch(() => undefined);
    // remembered positions of ER diagrams
    try {
      Object.keys(localStorage).filter((key) => key.startsWith(`er_positions:${id}:`)).forEach((key) => localStorage.removeItem(key));
    } catch (e) {
      // storage is not available
    }
    EventBus.emit(new ConnectionWasRemoved(removed));
  }

  getConnection = (id: string): ConnectionDataInterface | undefined => {
    return this.getConnections().find((item) => item.id === id);
  }

  /** predefined (server) first, then own ones when they are allowed */
  getConnections = ():ConnectionDataInterface[] => {
    return this.allowCustom ? [...this.predefined, ...this.connections] : this.predefined;
  }

  getEstablishedConnection = ():{[key:string]: EstablishedConnectionInterface} => {
    return this.establishedConnections;
  }

  addNewEstablishedConnection(data: EstablishedConnectionInterface) {
    this.establishedConnections[data.connection.id] = data;
    this.storeEstablishedConnection(data);
  }

  removeEstablishedConnection(data: EstablishedConnectionInterface) {
    const id = data.connection.id;
    delete this.establishedConnections[id];
    const stored = this.storedEstablishedConnections();
    const session = JwtExpiration.sessionId(data.user.token);
    // other browser tab logged in again meanwhile - its new session stays
    if (!stored[id] || (session && JwtExpiration.sessionId(stored[id]?.user?.token) !== session)) {
      return;
    }
    delete stored[id];
    SettingsAPI.setSettings<{[key:string]: EstablishedConnectionInterface}>(this.SETTINGS_KEY_ESTABLISHED_NAME, stored);
  }

  /** only this connection is written - logins of other browser tabs are kept */
  private storeEstablishedConnection(data: EstablishedConnectionInterface) {
    SettingsAPI.setSettings<{[key:string]: EstablishedConnectionInterface}>(this.SETTINGS_KEY_ESTABLISHED_NAME,
      {...this.storedEstablishedConnections(), [data.connection.id]: data});
  }

  private storedEstablishedConnections(): {[key:string]: EstablishedConnectionInterface} {
    const stored = SettingsAPI.getSettings<{[key:string]: EstablishedConnectionInterface}>(this.SETTINGS_KEY_ESTABLISHED_NAME);
    return stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
  }
}

export default ConnectionSettings;
