ALTER TABLE dev_discord_duty_sessions ADD COLUMN IF NOT EXISTS idle_ms BIGINT NOT NULL DEFAULT 0;

ALTER TABLE dev_discord_duty_sessions ADD COLUMN IF NOT EXISTS started_by VARCHAR(16) NOT NULL DEFAULT 'manual';

CREATE TABLE IF NOT EXISTS dev_discord_duty_pauses (
  discord_id VARCHAR(20) NOT NULL,
  player_src INT UNSIGNED NOT NULL,
  boot_at BIGINT NOT NULL,
  PRIMARY KEY (discord_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
