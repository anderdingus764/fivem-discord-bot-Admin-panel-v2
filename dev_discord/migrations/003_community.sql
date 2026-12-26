ALTER TABLE dev_discord_role_cache MODIFY COLUMN roles TEXT NOT NULL;

ALTER TABLE dev_discord_applications ADD COLUMN IF NOT EXISTS interview_channel_id VARCHAR(20) NULL;

ALTER TABLE dev_discord_applications ADD COLUMN IF NOT EXISTS interviewed_by VARCHAR(20) NULL;

ALTER TABLE dev_discord_applications ADD COLUMN IF NOT EXISTS interview_at BIGINT NULL;

CREATE TABLE IF NOT EXISTS dev_discord_members (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  guild_id VARCHAR(20) NOT NULL,
  discord_id VARCHAR(20) NOT NULL,
  name VARCHAR(100) NOT NULL,
  department VARCHAR(16) NOT NULL,
  rank_key VARCHAR(32) NOT NULL,
  division VARCHAR(32) NULL,
  badge INT UNSIGNED NOT NULL,
  callsign VARCHAR(24) NOT NULL,
  notes VARCHAR(200) NOT NULL DEFAULT '',
  status VARCHAR(16) NOT NULL,
  joined_at BIGINT NULL,
  promoted_at BIGINT NULL,
  ended_at BIGINT NULL,
  end_reason VARCHAR(500) NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  active_key VARCHAR(64) NULL,
  badge_key VARCHAR(64) NULL,
  callsign_key VARCHAR(64) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_dd_member_active (active_key),
  UNIQUE KEY uq_dd_member_badge (badge_key),
  UNIQUE KEY uq_dd_member_callsign (callsign_key),
  KEY idx_dd_member_department (guild_id, department, status),
  KEY idx_dd_member_person (discord_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS dev_discord_member_history (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  guild_id VARCHAR(20) NOT NULL,
  member_id INT UNSIGNED NOT NULL,
  discord_id VARCHAR(20) NOT NULL,
  name VARCHAR(100) NOT NULL,
  area VARCHAR(16) NOT NULL,
  action VARCHAR(32) NOT NULL,
  before_value VARCHAR(200) NOT NULL,
  after_value VARCHAR(200) NOT NULL,
  actor_id VARCHAR(20) NOT NULL,
  actor_name VARCHAR(100) NOT NULL,
  reason VARCHAR(500) NOT NULL,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (id),
  KEY idx_dd_history_area (guild_id, area, created_at),
  KEY idx_dd_history_person (discord_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS dev_discord_certifications (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  member_id INT UNSIGNED NOT NULL,
  certification VARCHAR(40) NOT NULL,
  given_by VARCHAR(20) NOT NULL,
  given_at BIGINT NOT NULL,
  removed_by VARCHAR(20) NULL,
  removed_at BIGINT NULL,
  active_key VARCHAR(64) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_dd_certification_active (active_key),
  KEY idx_dd_certification_member (member_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS dev_discord_leave (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  guild_id VARCHAR(20) NOT NULL,
  discord_id VARCHAR(20) NOT NULL,
  name VARCHAR(100) NOT NULL,
  area VARCHAR(16) NOT NULL,
  from_at BIGINT NOT NULL,
  until_at BIGINT NOT NULL,
  reason VARCHAR(400) NOT NULL,
  status VARCHAR(16) NOT NULL,
  message_id VARCHAR(20) NULL,
  decided_by VARCHAR(20) NULL,
  decided_at BIGINT NULL,
  decision_reason VARCHAR(400) NULL,
  ended_at BIGINT NULL,
  created_at BIGINT NOT NULL,
  open_key VARCHAR(64) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_dd_leave_open (open_key),
  KEY idx_dd_leave_status (guild_id, status),
  KEY idx_dd_leave_person (discord_id, area)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS dev_discord_shifts (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  discord_id VARCHAR(20) NOT NULL,
  department VARCHAR(16) NOT NULL,
  started_at BIGINT NOT NULL,
  last_seen_at BIGINT NOT NULL,
  ended_at BIGINT NULL,
  source VARCHAR(16) NOT NULL,
  end_reason VARCHAR(64) NULL,
  PRIMARY KEY (id),
  KEY idx_dd_shift_person (discord_id, department, started_at),
  KEY idx_dd_shift_department (department, started_at),
  KEY idx_dd_shift_open (ended_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS dev_discord_roster_styles (
  guild_id VARCHAR(20) NOT NULL,
  roster VARCHAR(16) NOT NULL,
  design VARCHAR(16) NOT NULL,
  palette VARCHAR(16) NOT NULL,
  seal VARCHAR(16) NOT NULL,
  callsign_format VARCHAR(16) NULL,
  badge_from INT UNSIGNED NULL,
  badge_to INT UNSIGNED NULL,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (guild_id, roster),
  UNIQUE KEY uq_dd_style_design (guild_id, design),
  UNIQUE KEY uq_dd_style_palette (guild_id, palette),
  UNIQUE KEY uq_dd_style_seal (guild_id, seal),
  UNIQUE KEY uq_dd_style_callsign (guild_id, callsign_format),
  UNIQUE KEY uq_dd_style_badge (guild_id, badge_from)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS dev_discord_rosters (
  guild_id VARCHAR(20) NOT NULL,
  roster VARCHAR(16) NOT NULL,
  channel_id VARCHAR(20) NULL,
  message_id VARCHAR(20) NULL,
  thread_id VARCHAR(20) NULL,
  content_hash VARCHAR(64) NULL,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (guild_id, roster)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS dev_discord_roster_copies (
  guild_id VARCHAR(20) NOT NULL,
  roster VARCHAR(32) NOT NULL,
  week VARCHAR(10) NOT NULL,
  message_id VARCHAR(20) NULL,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (guild_id, roster, week)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
