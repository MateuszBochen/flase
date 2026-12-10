const tls = require('tls');
const mysql = require('mysql2');

/**
 * Package `mysql2` checks host name of certificate (ssl.verifyIdentity) only against host it connects to - through
 * SSH tunnel it is the local end of the tunnel (127.0.0.1), and an IP address is not checked at all.
 * For sslmode=verify-full (VERIFY_IDENTITY) the certificate is checked against host of DSN after the original TLS
 * start (chain of certificate checked by it). Other modes use the original function unchanged.
 * config.ssl.expectedHost = host name expected in certificate.
 */
let installed = false;

export const installMysqlTlsIdentityCheck = (): void => {
  if (installed) {
    return;
  }
  installed = true;
  const original = mysql.Connection.prototype.startTLS;

  mysql.Connection.prototype.startTLS = function startTLS(onSecure: (error?: Error | null) => void) {
    const expectedHost: string | undefined = this.config.ssl?.expectedHost;
    if (!expectedHost) {
      return original.call(this, onSecure);
    }
    return original.call(this, (error?: Error | null) => {
      if (error) {
        onSecure(error);
        return;
      }
      // stream is the TLS socket now
      onSecure(tls.checkServerIdentity(expectedHost, this.stream.getPeerCertificate()) || undefined);
    });
  };
};
