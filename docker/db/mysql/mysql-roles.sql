-- roles of MySQL (MariaDB: creator of role administers it). Accounts keep caching_sha2_password - default of MySQL 8.4.
GRANT CREATE ROLE, DROP ROLE ON *.* TO 'flase'@'%' WITH GRANT OPTION;
GRANT ROLE_ADMIN ON *.* TO 'flase'@'%';
FLUSH PRIVILEGES;
