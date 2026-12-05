CREATE TABLE IF NOT EXISTS api_rate_limits (
    bucket_key CHAR(64) PRIMARY KEY,
    hits INT UNSIGNED NOT NULL,
    expires_at DATETIME NOT NULL,
    INDEX api_rate_limits_expiry_idx (expires_at)
) ENGINE=InnoDB;
