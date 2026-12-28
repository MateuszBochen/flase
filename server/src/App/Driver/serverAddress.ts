import {ParsedDsn} from '@soluble/dsn-parser';
import SqlDialectType from './Query/SqlDialectType';

/** address of server in shared data - SSH server too, the same address behind other bastion is other server */
const serverAddress = (dialect: SqlDialectType, dsn: ParsedDsn, ssh?: {host?: string, port?: number} | null): string =>
  `${dialect}://${ssh?.host ? `${ssh.host.toLowerCase()}:${ssh.port || 22}>` : ''}${dsn.host.toLowerCase()}:${dsn.port}`;

export default serverAddress;
