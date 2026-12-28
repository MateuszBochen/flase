import AbstractCommandHandler from './AbstractCommandHandler';
import WsMessage from '../Dto/WsMessage';
import MessageType from '../Enum/MessageType';
import ReadOnlyGuard from '../../Driver/Query/ReadOnlyGuard';
import RelationStore from '../../Relations/RelationStore';
import {TableAccessInterface} from '../../Relations/VirtualRelationInterface';

type RelationRequestType = {tabId?: string, database: string};

/** shared relations of database; answer is always the current list */
abstract class RelationCommandHandler<T extends RelationRequestType> extends AbstractCommandHandler<T> {
  protected abstract change(data: T, access: TableAccessInterface): Promise<void>;

  handle = async (data: T): Promise<void> => {
    try {
      if (typeof data?.database !== 'string' || !data.database) {
        throw new Error('Database is required');
      }
      const enabled = RelationStore.isEnabled();
      const access = enabled ? await this.driver.getTableAccess(data.database) : {visible: [], alterable: []};
      await this.change(data, access);
      const visible = new Set(access.visible);
      const relations = (await RelationStore.list(this.driver.address, data.database))
        // names of tables which the user cannot see are not told
        .filter((relation) => visible.has(relation.from) && visible.has(relation.to));
      this.clientWebsocket.send(new WsMessage(this.command.connectionData.connection, MessageType.RELATIONS, {
        tabId: data.tabId,
        database: data.database,
        enabled,
        relations,
        editable: ReadOnlyGuard.isReadOnly(this.command) ? [] : access.alterable,
      }));
    } catch (e) {
      this.sendError(e, data?.tabId);
    }
  }

  /** the same right as for a foreign key - structure of the table can be changed */
  protected static requireAlter(access: TableAccessInterface, table: string): void {
    if (!access.alterable.includes(table)) {
      throw new Error(`Shared relations of ${table} can be changed only by user who can change its structure (ALTER privilege, owner in PostgreSQL)`);
    }
  }
}

export class GetRelationsCommandHandler extends RelationCommandHandler<RelationRequestType> {
  protected async change(): Promise<void> {
    // only read
  }
}

/** new relation, or change of the one with the same id */
export class SaveRelationCommandHandler extends RelationCommandHandler<RelationRequestType & {relation: any}> {
  protected async change(data: RelationRequestType & {relation: any}, access: TableAccessInterface): Promise<void> {
    const relation = RelationStore.validate(data.relation);
    await RelationStore.update(this.driver.address, data.database, (relations) => {
      const existing = relations.find((item) => item.id === relation.id);
      if (existing) RelationCommandHandler.requireAlter(access, existing.from);
      RelationCommandHandler.requireAlter(access, relation.from);
      if (!access.visible.includes(relation.to)) {
        throw new Error(`Table ${relation.to} does not exist`);
      }
      return existing ? relations.map((item) => item === existing ? relation : item) : [...relations, relation];
    });
  }
}

export class DeleteRelationCommandHandler extends RelationCommandHandler<RelationRequestType & {id: string}> {
  protected async change(data: RelationRequestType & {id: string}, access: TableAccessInterface): Promise<void> {
    await RelationStore.update(this.driver.address, data.database, (relations) => {
      const existing = relations.find((item) => item.id === data.id);
      if (existing) RelationCommandHandler.requireAlter(access, existing.from);
      return relations.filter((item) => item !== existing);
    });
  }
}
