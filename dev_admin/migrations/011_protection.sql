CREATE TABLE IF NOT EXISTS dev_admin_ban_signals (
  ban_id BIGINT UNSIGNED NOT NULL,
  kind VARCHAR(8) NOT NULL,
  value VARCHAR(64) NOT NULL,
  attempt_id BIGINT UNSIGNED NOT NULL,
  seen_at BIGINT NOT NULL,
  PRIMARY KEY (ban_id, kind, value),
  KEY attempt (attempt_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS dev_admin_seen (
  account VARCHAR(80) NOT NULL,
  kind VARCHAR(8) NOT NULL,
  value VARCHAR(80) NOT NULL,
  first_at BIGINT NOT NULL,
  last_at BIGINT NOT NULL,
  joins INT NOT NULL,
  trusted SMALLINT NOT NULL,
  PRIMARY KEY (account, kind, value),
  KEY lookup (kind, value, trusted),
  KEY age (last_at),
  KEY newest (kind, last_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS dev_admin_attempts (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  created_at BIGINT NOT NULL,
  last_at BIGINT NOT NULL,
  tries INT NOT NULL,
  account VARCHAR(80) NOT NULL,
  name VARCHAR(64) NOT NULL,
  identifiers VARCHAR(700) NOT NULL,
  ban_id BIGINT UNSIGNED NOT NULL,
  decision VARCHAR(8) NOT NULL,
  why VARCHAR(16) NOT NULL,
  confidence VARCHAR(16) NOT NULL,
  signals VARCHAR(700) NOT NULL,
  enforced SMALLINT NOT NULL,
  linked SMALLINT NOT NULL,
  state VARCHAR(16) NOT NULL,
  reviewed_at BIGINT NOT NULL,
  reviewed_by VARCHAR(80) NOT NULL,
  reviewed_name VARCHAR(64) NOT NULL,
  review_note VARCHAR(500) NOT NULL,
  PRIMARY KEY (id),
  KEY queue (state, last_at),
  KEY ban (ban_id, last_at),
  KEY person (account, last_at),
  KEY age (last_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS dev_admin_exceptions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  kind VARCHAR(16) NOT NULL,
  label VARCHAR(64) NOT NULL,
  reason VARCHAR(500) NOT NULL,
  ban_id BIGINT UNSIGNED NOT NULL,
  attempt_id BIGINT UNSIGNED NOT NULL,
  created_at BIGINT NOT NULL,
  created_by VARCHAR(80) NOT NULL,
  created_name VARCHAR(64) NOT NULL,
  expires_at BIGINT NOT NULL,
  ended_at BIGINT NOT NULL,
  ended_name VARCHAR(64) NOT NULL,
  PRIMARY KEY (id),
  KEY running (ended_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS dev_admin_exception_players (
  exception_id BIGINT UNSIGNED NOT NULL,
  identifier VARCHAR(80) NOT NULL,
  name VARCHAR(64) NOT NULL,
  PRIMARY KEY (exception_id, identifier)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS dev_admin_ip_checks (
  address VARCHAR(64) NOT NULL,
  checked_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL,
  result VARCHAR(16) NOT NULL,
  confidence INT NOT NULL,
  mobile SMALLINT NOT NULL,
  PRIMARY KEY (address),
  KEY age (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS dev_admin_settings (
  name VARCHAR(64) NOT NULL,
  value VARCHAR(500) NOT NULL,
  updated_at BIGINT NOT NULL,
  updated_by VARCHAR(80) NOT NULL,
  PRIMARY KEY (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
