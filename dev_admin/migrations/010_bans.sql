CREATE TABLE IF NOT EXISTS dev_admin_punishments (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  kind VARCHAR(8) NOT NULL,
  state VARCHAR(8) NOT NULL,
  account VARCHAR(80) NOT NULL,
  name VARCHAR(64) NOT NULL,
  reason VARCHAR(500) NOT NULL,
  source VARCHAR(16) NOT NULL,
  external_id VARCHAR(64) NOT NULL,
  protect SMALLINT NOT NULL,
  created_at BIGINT NOT NULL,
  created_by VARCHAR(80) NOT NULL,
  created_name VARCHAR(64) NOT NULL,
  expires_at BIGINT NOT NULL,
  ended_at BIGINT NOT NULL,
  ended_by VARCHAR(80) NOT NULL,
  ended_name VARCHAR(64) NOT NULL,
  ended_reason VARCHAR(500) NOT NULL,
  PRIMARY KEY (id),
  KEY running (kind, state),
  KEY person (account, created_at),
  KEY external (source, external_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS dev_admin_ban_identifiers (
  ban_id BIGINT UNSIGNED NOT NULL,
  identifier VARCHAR(80) NOT NULL,
  strength VARCHAR(8) NOT NULL,
  attempt_id BIGINT UNSIGNED NOT NULL,
  added_at BIGINT NOT NULL,
  PRIMARY KEY (ban_id, identifier),
  KEY attempt (attempt_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
