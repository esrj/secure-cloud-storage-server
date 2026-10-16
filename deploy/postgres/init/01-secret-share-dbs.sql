-- Runs once, when the pgdata volume is created. The main database comes from POSTGRES_DB;
-- the Cloud Server creates and upgrades all tables at startup (src/SchemaInitializer.js).
CREATE DATABASE secret_share1;
CREATE DATABASE secret_share2;
CREATE DATABASE secret_share3;
