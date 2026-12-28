

const crypto = require('crypto');

class Settings {
  private static generatedSecret: string | null = null;

  /**
   * secret of session tokens; without JWT_SECRET a random one is generated at start -
   * a known default secret would allow forged tokens, sessions are in memory and end with restart anyway
   */
  public static getJWTSecret(): string {
    if (process.env.JWT_SECRET) {
      return process.env.JWT_SECRET;
    }
    if (!Settings.generatedSecret) {
      Settings.generatedSecret = crypto.randomBytes(32).toString('hex');
    }
    return Settings.generatedSecret as string;
  }

  /** certificates for TLS of database connections (sslrootcert, sslcert, sslkey of DSN) are read only from here */
  public static getCertDirectory(): string {
    return process.env.FLASE_CERT_DIR || require('path').resolve(process.cwd(), 'certs');
  }

  /** private keys of SSH tunnels (key file of connection) are read only from here - default is certificate directory */
  public static getSshKeyDirectory(): string {
    return process.env.FLASE_SSH_KEY_DIR || Settings.getCertDirectory();
  }

  /** files of Flase itself (shared relations) - nothing is stored on server when it is not set */
  public static getDataDirectory(): string | null {
    return process.env.FLASE_DATA_DIR || null;
  }

  /** built front (index.html and assets) served by this server - production image */
  public static getFrontDirectory(): string | null {
    return process.env.FLASE_FRONT_DIR || null;
  }

  /** database connections of login without open websocket are closed after this time */
  public static getIdleConnectionReleaseMs(): number {
    const seconds = Number(process.env.IDLE_CONNECTION_RELEASE_SECONDS);
    return (Number.isFinite(seconds) && seconds > 0 ? seconds : 30) * 1000;
  }

  /** login to unreachable database server fails after this time (FLASE_CONNECT_TIMEOUT_SECONDS) */
  public static getConnectTimeoutMs(): number {
    const seconds = Number(process.env.FLASE_CONNECT_TIMEOUT_SECONDS);
    return (Number.isFinite(seconds) && seconds > 0 ? seconds : 10) * 1000;
  }

  public static getJWTTokenExpire(): string {
    if (process.env.JWT_TOKEN_EXPIRE) {
      return process.env.JWT_TOKEN_EXPIRE;
    }
    return '1h';
  }

}
export default Settings;
