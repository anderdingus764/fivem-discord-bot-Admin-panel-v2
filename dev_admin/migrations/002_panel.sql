CREATE TABLE IF NOT EXISTS dev_admin_players (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  account VARCHAR(80) NOT NULL,
  identity VARCHAR(80) NOT NULL,
  name VARCHAR(64) NOT NULL,
  character_name VARCHAR(64) NOT NULL,
  state_id VARCHAR(16) NOT NULL,
  first_at BIGINT NOT NULL,
  last_at BIGINT NOT NULL,
  joins INT NOT NULL,
  PRIMARY KEY (id),
  UNIQUE (account),
  KEY player_identity (identity),
  KEY player_newest (last_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS dev_admin_sessions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  player_id BIGINT UNSIGNED NOT NULL,
  joined_at BIGINT NOT NULL,
  seen_at BIGINT NOT NULL,
  left_at BIGINT NOT NULL,
  PRIMARY KEY (id),
  KEY session_player (player_id, joined_at),
  KEY session_period (seen_at),
  KEY session_running (left_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS dev_admin_notes (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  player_id BIGINT UNSIGNED NOT NULL,
  created_at BIGINT NOT NULL,
  author_id VARCHAR(80) NOT NULL,
  author_name VARCHAR(64) NOT NULL,
  body VARCHAR(500) NOT NULL,
  PRIMARY KEY (id),
  KEY note_player (player_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

ALTER TABLE dev_admin_actions ADD COLUMN IF NOT EXISTS kind VARCHAR(16) NOT NULL DEFAULT '';
