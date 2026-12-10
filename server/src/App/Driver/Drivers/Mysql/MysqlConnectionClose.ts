import {PoolConnection} from 'mysql2';
import {EventEmitter} from 'events';

/**
 * Closes connection at once and removes it from its pool. destroy() of `mysql2` only ends the socket (half-close):
 * connection paused in the middle of a result (stopped dump, busy receiver of rows) would stay open on the server,
 * which keeps writing to it and holds metadata lock of its tables.
 */
export const closeConnectionNow = (connection: PoolConnection): void => {
  connection.destroy();
  (connection as any).stream?.destroy();
};

/**
 * Lost connection (KILL, restart of server, network) during a query read by events / stream: `mysql2` tells it only
 * to the connection ('error'), the query would wait for its rows forever - the error is passed to the query.
 */
export const failWithConnection = <T extends EventEmitter>(connection: EventEmitter, query: T): T => {
  const onError = (error: Error) => query.emit('error', error);
  const cleanup = () => connection.removeListener('error', onError);
  connection.on('error', onError);
  query.once('end', cleanup);
  query.once('error', cleanup);
  return query;
};
