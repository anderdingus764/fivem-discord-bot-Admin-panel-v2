CREATE TABLE IF NOT EXISTS dev_discord_objects (
  guild_id VARCHAR(20) NOT NULL,
  object_key VARCHAR(64) NOT NULL,
  kind VARCHAR(16) NOT NULL,
  discord_id VARCHAR(20) NULL,
  state VARCHAR(16) NOT NULL,
  content_hash VARCHAR(64) NULL,
  requested_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (guild_id, object_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS dev_discord_setup_steps (
  guild_id VARCHAR(20) NOT NULL,
  step_key VARCHAR(64) NOT NULL,
  status VARCHAR(16) NOT NULL,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (guild_id, step_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS dev_discord_role_cache (
  guild_id VARCHAR(20) NOT NULL,
  discord_id VARCHAR(20) NOT NULL,
  roles VARCHAR(255) NOT NULL,
  verified_at BIGINT NOT NULL,
  PRIMARY KEY (guild_id, discord_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS dev_discord_duty_sessions (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  discord_id VARCHAR(20) NOT NULL,
  started_at BIGINT NOT NULL,
  last_seen_at BIGINT NOT NULL,
  ended_at BIGINT NULL,
  end_reason VARCHAR(64) NULL,
  PRIMARY KEY (id),
  KEY idx_dd_duty_user (discord_id, started_at),
  KEY idx_dd_duty_open (ended_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS dev_discord_tickets (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  guild_id VARCHAR(20) NOT NULL,
  channel_id VARCHAR(20) NULL,
  opener_id VARCHAR(20) NOT NULL,
  opener_name VARCHAR(100) NOT NULL,
  category VARCHAR(32) NOT NULL,
  subject VARCHAR(100) NOT NULL,
  description TEXT NOT NULL,
  status VARCHAR(16) NOT NULL,
  claimed_by VARCHAR(20) NULL,
  created_at BIGINT NOT NULL,
  closed_at BIGINT NULL,
  closed_by VARCHAR(20) NULL,
  close_reason VARCHAR(500) NULL,
  PRIMARY KEY (id),
  KEY idx_dd_ticket_channel (channel_id),
  KEY idx_dd_ticket_opener (opener_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS dev_discord_ticket_members (
  ticket_id INT UNSIGNED NOT NULL,
  discord_id VARCHAR(20) NOT NULL,
  added_by VARCHAR(20) NOT NULL,
  added_at BIGINT NOT NULL,
  PRIMARY KEY (ticket_id, discord_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS dev_discord_applications (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  guild_id VARCHAR(20) NOT NULL,
  type VARCHAR(16) NOT NULL,
  applicant_id VARCHAR(20) NOT NULL,
  applicant_name VARCHAR(100) NOT NULL,
  answers MEDIUMTEXT NOT NULL,
  status VARCHAR(16) NOT NULL,
  message_id VARCHAR(20) NULL,
  reviewed_by VARCHAR(20) NULL,
  review_reason VARCHAR(500) NULL,
  created_at BIGINT NOT NULL,
  reviewed_at BIGINT NULL,
  PRIMARY KEY (id),
  KEY idx_dd_app_applicant (applicant_id, type, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS dev_discord_reports (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  reporter_key VARCHAR(80) NOT NULL,
  reporter_name VARCHAR(64) NOT NULL,
  category VARCHAR(32) NOT NULL,
  description TEXT NOT NULL,
  involved VARCHAR(255) NOT NULL,
  status VARCHAR(16) NOT NULL,
  claimed_by VARCHAR(20) NULL,
  claimed_name VARCHAR(100) NULL,
  resolution VARCHAR(500) NULL,
  message_id VARCHAR(20) NULL,
  needs_sync TINYINT NOT NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (id),
  KEY idx_dd_report_reporter (reporter_key, status),
  KEY idx_dd_report_status (status),
  KEY idx_dd_report_sync (needs_sync)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS dev_discord_report_messages (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  report_id INT UNSIGNED NOT NULL,
  author_type VARCHAR(16) NOT NULL,
  author_name VARCHAR(100) NOT NULL,
  body VARCHAR(500) NOT NULL,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (id),
  KEY idx_dd_report_msg (report_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS dev_discord_audit_log (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  created_at BIGINT NOT NULL,
  actor_id VARCHAR(80) NOT NULL,
  actor_name VARCHAR(100) NOT NULL,
  action VARCHAR(64) NOT NULL,
  target_id VARCHAR(80) NOT NULL,
  target_name VARCHAR(100) NOT NULL,
  reason VARCHAR(500) NOT NULL,
  before_value VARCHAR(500) NOT NULL,
  after_value VARCHAR(500) NOT NULL,
  PRIMARY KEY (id),
  KEY idx_dd_audit_time (created_at),
  KEY idx_dd_audit_actor (actor_id, created_at),
  KEY idx_dd_audit_target (target_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
