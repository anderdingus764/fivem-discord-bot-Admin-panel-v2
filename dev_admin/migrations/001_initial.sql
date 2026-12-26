CREATE TABLE IF NOT EXISTS dev_admin_actions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  created_at BIGINT NOT NULL,
  actor_id VARCHAR(64) NOT NULL,
  actor_name VARCHAR(64) NOT NULL,
  actor_rank VARCHAR(16) NOT NULL,
  target_id VARCHAR(64) NOT NULL,
  target_name VARCHAR(64) NOT NULL,
  action VARCHAR(100) NOT NULL,
  result VARCHAR(16) NOT NULL,
  reason VARCHAR(500) NOT NULL,
  before_value VARCHAR(500) NOT NULL,
  after_value VARCHAR(500) NOT NULL,
  PRIMARY KEY (id),
  KEY created (created_at),
  KEY actor (actor_id, created_at),
  KEY target (target_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
