DROP TABLE IF EXISTS users;
CREATE TABLE users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT UNIQUE NOT NULL,
    nickname TEXT,
    password_hash TEXT NOT NULL,
    role TEXT DEFAULT 'user',
    quota_limit INTEGER DEFAULT 20,
    quota_used INTEGER DEFAULT 0,
    last_download_date TEXT,
    is_banned BOOLEAN DEFAULT FALSE,
    school_id TEXT,
    avatar_key TEXT DEFAULT NULL,
    avatar_updated_at DATETIME DEFAULT NULL,
    avatar_banned BOOLEAN DEFAULT FALSE,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_users_banned ON users(is_banned, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_student_id ON users(school_id);

DROP TABLE IF EXISTS files;
CREATE TABLE files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    key TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    size INTEGER NOT NULL,
    uploaded DATETIME DEFAULT CURRENT_TIMESTAMP,
    contentType TEXT,
    parent_path TEXT,
    is_directory BOOLEAN DEFAULT FALSE,
    is_link BOOLEAN DEFAULT FALSE,
    link_url TEXT,
    description TEXT,
    downloads INTEGER DEFAULT 0,
    likes INTEGER DEFAULT 0,
    boost_count INTEGER DEFAULT 0,
    uploader_id INTEGER,
    last_verified INTEGER DEFAULT 0,
    FOREIGN KEY (uploader_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_files_uploader ON files(uploader_id);

DROP TABLE IF EXISTS files_fts;
CREATE VIRTUAL TABLE files_fts USING fts5(name, tokenize='unicode61');

DROP TRIGGER IF EXISTS files_ai;
CREATE TRIGGER files_ai AFTER INSERT ON files BEGIN
    INSERT INTO files_fts(rowid, name) 
    SELECT new.id, (
        WITH RECURSIVE split(c, rest) AS (
            SELECT substr(new.name, 1, 1), substr(new.name, 2)
            UNION ALL
            SELECT substr(rest, 1, 1), substr(rest, 2)
            FROM split WHERE rest != ''
        )
        SELECT group_concat(c, ' ') FROM split
    );
END;

DROP TRIGGER IF EXISTS files_ad;
CREATE TRIGGER files_ad AFTER DELETE ON files BEGIN
    DELETE FROM files_fts WHERE rowid = old.id;
END;

DROP TRIGGER IF EXISTS files_au;
CREATE TRIGGER files_au AFTER UPDATE OF name ON files BEGIN
    UPDATE files_fts SET name = (
        WITH RECURSIVE split(c, rest) AS (
            SELECT substr(new.name, 1, 1), substr(new.name, 2)
            UNION ALL
            SELECT substr(rest, 1, 1), substr(rest, 2)
            FROM split WHERE rest != ''
        )
        SELECT group_concat(c, ' ') FROM split
    ) WHERE rowid = new.id;
END;

DROP TABLE IF EXISTS downloads;
CREATE TABLE downloads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    file_key TEXT NOT NULL,
    downloaded_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    ip_address TEXT,
    size INTEGER NOT NULL,
    device_id TEXT,
    parent_path TEXT,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (file_key) REFERENCES files(key) ON DELETE CASCADE
);

DROP TABLE IF EXISTS batch_download_usage;
CREATE TABLE batch_download_usage (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    usage_date TEXT NOT NULL,
    file_count INTEGER NOT NULL,
    quota_cost INTEGER NOT NULL,
    parent_path TEXT DEFAULT '',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_batch_download_usage_user_date ON batch_download_usage(user_id, usage_date);

DROP TABLE IF EXISTS announcements;
CREATE TABLE announcements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    is_published BOOLEAN DEFAULT FALSE,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    author_id INTEGER,
    FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_announcements_author ON announcements(author_id);

DROP TABLE IF EXISTS guestbook;
CREATE TABLE guestbook (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    content TEXT NOT NULL,
    parent_id INTEGER DEFAULT NULL,
    likes INTEGER DEFAULT 0,
    is_hidden BOOLEAN DEFAULT FALSE,
    is_pinned BOOLEAN DEFAULT FALSE,
    status TEXT DEFAULT 'unresolved',
    reject_reason TEXT DEFAULT NULL,
    resolve_note TEXT DEFAULT NULL,
    ai_handled BOOLEAN DEFAULT FALSE,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (parent_id) REFERENCES guestbook(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_guestbook_parent ON guestbook(parent_id, created_at ASC);

DROP TABLE IF EXISTS guestbook_likes;
CREATE TABLE guestbook_likes (
    user_id INTEGER NOT NULL,
    guestbook_id INTEGER NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, guestbook_id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (guestbook_id) REFERENCES guestbook(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_guestbook_likes_reverse ON guestbook_likes(guestbook_id, user_id);
CREATE INDEX IF NOT EXISTS idx_downloads_file_key ON downloads(file_key);
CREATE INDEX IF NOT EXISTS idx_downloads_cleanup ON downloads(downloaded_at);
CREATE INDEX IF NOT EXISTS idx_downloads_debounce ON downloads(user_id, file_key, downloaded_at DESC);
CREATE INDEX IF NOT EXISTS idx_downloads_user_history ON downloads(user_id, downloaded_at DESC, file_key);
CREATE INDEX IF NOT EXISTS idx_downloads_device_time ON downloads(device_id, downloaded_at DESC, user_id);
CREATE INDEX IF NOT EXISTS idx_downloads_ip_time ON downloads(ip_address, downloaded_at DESC, user_id, device_id);
CREATE INDEX IF NOT EXISTS idx_guestbook_cursor_time ON guestbook(parent_id, is_pinned DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_guestbook_cursor_likes ON guestbook(parent_id, is_pinned DESC, likes DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_guestbook_user_daily_limit ON guestbook(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_guestbook_cleanup ON guestbook(created_at);
CREATE INDEX IF NOT EXISTS idx_guestbook_status_created ON guestbook(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_announcements_published ON announcements(is_published, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_announcements_created ON announcements(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_files_recent_uploads ON files(is_directory, uploaded DESC);
CREATE INDEX IF NOT EXISTS idx_files_listing_optimized ON files(parent_path, is_directory DESC, is_link DESC, name ASC, key ASC);
CREATE INDEX IF NOT EXISTS idx_files_dir_key ON files(is_directory, key);
CREATE INDEX IF NOT EXISTS idx_files_stats ON files(is_directory, parent_path, downloads);
CREATE INDEX IF NOT EXISTS idx_files_cleanup_sync ON files(is_link, last_verified);

DROP TABLE IF EXISTS file_reactions;
CREATE TABLE file_reactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    file_key TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (file_key) REFERENCES files(key) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_file_reactions_unique ON file_reactions(user_id, file_key);
CREATE INDEX IF NOT EXISTS idx_file_reactions_key ON file_reactions(file_key);

DROP TRIGGER IF EXISTS update_file_reaction_insert;
CREATE TRIGGER update_file_reaction_insert AFTER INSERT ON file_reactions BEGIN
    UPDATE files SET likes = likes + 1 WHERE key = new.file_key;
END;

DROP TRIGGER IF EXISTS update_file_reaction_delete;
CREATE TRIGGER update_file_reaction_delete AFTER DELETE ON file_reactions BEGIN
    UPDATE files SET likes = likes - 1 WHERE key = old.file_key;
END;


DROP TABLE IF EXISTS pending_registrations;
CREATE TABLE pending_registrations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email_prefix TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    nickname TEXT,
    verify_code TEXT NOT NULL UNIQUE,
    wrong_sender TEXT,
    expires_at DATETIME NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_pending_reg_expires ON pending_registrations(expires_at);
CREATE INDEX IF NOT EXISTS idx_pending_reg_student_expires ON pending_registrations(email_prefix, expires_at);


DROP TABLE IF EXISTS pending_resets;
CREATE TABLE pending_resets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL,
    new_password_hash TEXT NOT NULL,
    verify_code TEXT NOT NULL UNIQUE,
    wrong_sender TEXT,
    expires_at DATETIME NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_pending_reset_expires ON pending_resets(expires_at);
CREATE INDEX IF NOT EXISTS idx_pending_reset_email_expires ON pending_resets(email, expires_at);


DROP TABLE IF EXISTS pending_email_changes;
CREATE TABLE pending_email_changes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    new_email TEXT NOT NULL,
    verify_code TEXT NOT NULL UNIQUE,
    wrong_sender TEXT,
    expires_at DATETIME NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_pending_email_user ON pending_email_changes(user_id);
CREATE INDEX IF NOT EXISTS idx_pending_email_expires ON pending_email_changes(expires_at);


DROP TABLE IF EXISTS system_stats;
CREATE TABLE IF NOT EXISTS system_stats (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    total_files INTEGER DEFAULT 0,
    total_size INTEGER DEFAULT 0,
    maintenance_mode BOOLEAN DEFAULT FALSE,
    maintenance_msg TEXT DEFAULT '系统正在进行升级维护，请稍候访问...',
    registered_users INTEGER DEFAULT 0,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

INSERT OR REPLACE INTO system_stats (id, total_files, total_size, maintenance_mode, maintenance_msg, registered_users)
SELECT 1, COUNT(*), COALESCE(SUM(size), 0), FALSE, '系统正在进行升级维护，请稍候访问...',
       COALESCE((SELECT registered_users FROM system_stats WHERE id = 1), (SELECT COUNT(*) FROM users))
FROM files;

DROP TRIGGER IF EXISTS update_stats_after_insert;
CREATE TRIGGER update_stats_after_insert
AFTER INSERT ON files
WHEN NEW.is_directory = FALSE
BEGIN
    UPDATE system_stats 
    SET total_files = total_files + 1,
    total_size = total_size + NEW.size,
    updated_at = CURRENT_TIMESTAMP
    WHERE id = 1;
END;

DROP TRIGGER IF EXISTS update_stats_after_delete;
CREATE TRIGGER update_stats_after_delete
AFTER DELETE ON files
WHEN OLD.is_directory = FALSE
BEGIN
    UPDATE system_stats 
    SET total_files = total_files - 1,
    total_size = total_size - OLD.size,
    updated_at = CURRENT_TIMESTAMP
    WHERE id = 1;
END;

DROP TRIGGER IF EXISTS update_stats_after_update;
CREATE TRIGGER update_stats_after_update
AFTER UPDATE OF size ON files
BEGIN
    UPDATE system_stats 
    SET total_size = total_size - OLD.size + NEW.size,
    updated_at = CURRENT_TIMESTAMP
    WHERE id = 1;
END;

CREATE TABLE IF NOT EXISTS admin_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    action TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id INTEGER,
    reason TEXT,
    details TEXT,
    operator_id INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (operator_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_admin_logs_created_at ON admin_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_logs_target_created ON admin_logs(target_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_logs_action_created ON admin_logs(action, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_logs_target ON admin_logs(target_type, target_id);

DROP TABLE IF EXISTS system_cache;
CREATE TABLE IF NOT EXISTS system_cache (
    id INTEGER PRIMARY KEY,
    data TEXT NOT NULL DEFAULT '[]',
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

INSERT OR REPLACE INTO system_cache (id, data, updated_at)
SELECT 1, 
    '[' || COALESCE(GROUP_CONCAT(json_object('path', parent_path, 'total_downloads', total_downloads)), '') || ']',
    CURRENT_TIMESTAMP
FROM (
    SELECT parent_path, SUM(downloads) as total_downloads
    FROM files
    WHERE parent_path != '' AND is_directory = FALSE
    GROUP BY parent_path
    ORDER BY total_downloads DESC
    LIMIT 5
);

DROP TABLE IF EXISTS admin_requests;
CREATE TABLE admin_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    request_type TEXT NOT NULL,
    request_data TEXT NOT NULL,
    requested_by INTEGER NOT NULL,
    status TEXT DEFAULT 'pending',
    reviewed_by INTEGER,
    review_note TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    reviewed_at DATETIME,
    FOREIGN KEY (requested_by) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX idx_admin_requests_status_created ON admin_requests(status, created_at DESC, id DESC);
CREATE INDEX idx_admin_requests_requester ON admin_requests(requested_by, created_at DESC, id DESC);
CREATE INDEX idx_admin_requests_created_at ON admin_requests(created_at);
CREATE INDEX IF NOT EXISTS idx_admin_requests_reviewer ON admin_requests(reviewed_by);

DROP TABLE IF EXISTS login_attempts;
CREATE TABLE login_attempts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    identifier TEXT NOT NULL,
    attempt_type TEXT NOT NULL CHECK (attempt_type IN ('ip', 'email')),
    fail_count INTEGER DEFAULT 1,
    last_attempt_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    expires_at DATETIME NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_login_attempts_lookup ON login_attempts(identifier, attempt_type, expires_at, fail_count);
CREATE INDEX IF NOT EXISTS idx_login_attempts_expires ON login_attempts(expires_at);

DROP TABLE IF EXISTS file_boosts;
CREATE TABLE file_boosts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    file_key TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    content TEXT NOT NULL CHECK(length(content) <= 200 AND length(trim(content)) > 0),
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (file_key) REFERENCES files(key) ON DELETE CASCADE
);
CREATE INDEX idx_file_boosts_key ON file_boosts(file_key, created_at DESC);
CREATE INDEX idx_file_boosts_user ON file_boosts(user_id, created_at DESC);

DROP TRIGGER IF EXISTS update_boost_count_insert;
CREATE TRIGGER update_boost_count_insert AFTER INSERT ON file_boosts BEGIN
    UPDATE files SET boost_count = boost_count + 1 WHERE key = new.file_key;
END;

DROP TRIGGER IF EXISTS update_boost_count_delete;
CREATE TRIGGER update_boost_count_delete AFTER DELETE ON file_boosts BEGIN
    UPDATE files SET boost_count = boost_count - 1 WHERE key = old.file_key;
END;

CREATE TABLE IF NOT EXISTS vector_sync_failures (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    operation TEXT NOT NULL CHECK(operation IN ('create', 'delete')),
    file_id INTEGER,
    file_data TEXT,
    error_message TEXT,
    retry_count INTEGER DEFAULT 0,
    resolved BOOLEAN DEFAULT FALSE,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    resolved_at DATETIME
);

CREATE INDEX IF NOT EXISTS idx_vector_sync_unresolved ON vector_sync_failures(resolved, created_at DESC);

CREATE TABLE IF NOT EXISTS file_task_failures (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    operation TEXT NOT NULL,
    payload TEXT,
    error_message TEXT,
    retry_count INTEGER DEFAULT 0,
    resolved BOOLEAN DEFAULT FALSE,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    resolved_at DATETIME
);

CREATE INDEX IF NOT EXISTS idx_file_task_failures_unresolved ON file_task_failures(resolved, created_at DESC);

CREATE TABLE IF NOT EXISTS maintenance_jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    status TEXT DEFAULT 'pending',
    cursor TEXT,
    total INTEGER,
    processed INTEGER DEFAULT 0,
    chunks INTEGER DEFAULT 0,
    message TEXT,
    created_by INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    started_at DATETIME,
    finished_at DATETIME,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_maintenance_jobs_created ON maintenance_jobs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_maint_jobs_status_created ON maintenance_jobs(status, created_at);

CREATE TABLE IF NOT EXISTS user_passkeys (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    credential_id TEXT UNIQUE NOT NULL,
    public_key TEXT NOT NULL,
    sign_count INTEGER DEFAULT 0,
    device_name TEXT DEFAULT 'Passkey',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    last_used_at DATETIME,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_passkeys_user ON user_passkeys(user_id);

CREATE TABLE IF NOT EXISTS passkey_challenges (
    challenge_hash TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    user_id INTEGER,
    expires_at INTEGER NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_passkey_challenges_expires ON passkey_challenges(expires_at);

DROP TRIGGER IF EXISTS update_registered_users_after_insert;
CREATE TRIGGER update_registered_users_after_insert
AFTER INSERT ON users
BEGIN
    UPDATE system_stats SET registered_users = registered_users + 1, updated_at = CURRENT_TIMESTAMP WHERE id = 1;
END;

DROP TRIGGER IF EXISTS update_registered_users_after_delete;
CREATE TRIGGER update_registered_users_after_delete
AFTER DELETE ON users
BEGIN
    UPDATE system_stats SET registered_users = registered_users - 1, updated_at = CURRENT_TIMESTAMP WHERE id = 1;
END;

CREATE TABLE IF NOT EXISTS oauth_clients (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id TEXT UNIQUE NOT NULL,
    client_secret_hash TEXT NOT NULL,
    client_name TEXT NOT NULL,
    redirect_uris TEXT NOT NULL,
    description TEXT DEFAULT '',
    logo_url TEXT DEFAULT '',
    is_active BOOLEAN DEFAULT TRUE,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    created_by INTEGER,
    FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_oauth_clients_created_id ON oauth_clients(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_oauth_clients_created_by ON oauth_clients(created_by);

CREATE TABLE IF NOT EXISTS oauth_authorization_codes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT UNIQUE NOT NULL,
    client_id TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    redirect_uri TEXT NOT NULL,
    scope TEXT DEFAULT 'openid profile email',
    code_challenge TEXT,
    code_challenge_method TEXT,
    expires_at DATETIME NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (client_id) REFERENCES oauth_clients(client_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_oauth_codes_client ON oauth_authorization_codes(client_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_oauth_codes_expires ON oauth_authorization_codes(expires_at);
CREATE INDEX IF NOT EXISTS idx_oauth_codes_user ON oauth_authorization_codes(user_id);

CREATE TABLE IF NOT EXISTS oauth_access_tokens (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    access_token TEXT UNIQUE NOT NULL,
    client_id TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    scope TEXT DEFAULT 'openid profile email',
    expires_at DATETIME NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (client_id) REFERENCES oauth_clients(client_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_oauth_tokens_client ON oauth_access_tokens(client_id);
CREATE INDEX IF NOT EXISTS idx_oauth_tokens_expires ON oauth_access_tokens(expires_at);
CREATE INDEX IF NOT EXISTS idx_oauth_tokens_user ON oauth_access_tokens(user_id);

CREATE TABLE IF NOT EXISTS oauth_authorizations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    scope TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    error_code TEXT,
    code_hash TEXT,
    ip TEXT,
    user_agent TEXT,
    created_at DATETIME DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at DATETIME DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (client_id) REFERENCES oauth_clients(client_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_oauth_authz_client_created ON oauth_authorizations(client_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_oauth_authz_user_created ON oauth_authorizations(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_oauth_authz_status_created ON oauth_authorizations(status, created_at);
CREATE INDEX IF NOT EXISTS idx_oauth_authz_created ON oauth_authorizations(created_at);
CREATE INDEX IF NOT EXISTS idx_oauth_authz_code_hash ON oauth_authorizations(code_hash);

CREATE TABLE IF NOT EXISTS pow_challenges (
    challenge TEXT PRIMARY KEY,
    bits INTEGER NOT NULL,
    ip TEXT NOT NULL,
    attempts INTEGER DEFAULT 0,
    steps INTEGER,
    interval INTEGER,
    bind_hash TEXT,
    env_nonce TEXT,
    env_flags INTEGER DEFAULT 0,
    req_action TEXT,
    issued_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    expires_at DATETIME NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pow_challenges_expires ON pow_challenges(expires_at);
CREATE INDEX IF NOT EXISTS idx_pow_challenges_ip_issued ON pow_challenges(ip, issued_at);

CREATE TABLE IF NOT EXISTS todos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    category TEXT NOT NULL,
    description TEXT,
    normalized_key TEXT DEFAULT NULL,
    aliases TEXT DEFAULT NULL,
    status TEXT DEFAULT 'pending',
    last_requested_at DATETIME DEFAULT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    resolved_at DATETIME,
    resolved_by INTEGER,
    FOREIGN KEY (resolved_by) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_todos_status ON todos(status, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_todos_created ON todos(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_todos_category ON todos(category, status);
CREATE INDEX IF NOT EXISTS idx_todos_normalized_key ON todos(normalized_key, status);
CREATE INDEX IF NOT EXISTS idx_todos_resolved_by ON todos(resolved_by);

CREATE TABLE IF NOT EXISTS todo_guestbook (
    todo_id INTEGER NOT NULL,
    guestbook_id INTEGER NOT NULL,
    PRIMARY KEY (todo_id, guestbook_id),
    FOREIGN KEY (todo_id) REFERENCES todos(id) ON DELETE CASCADE,
    FOREIGN KEY (guestbook_id) REFERENCES guestbook(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_todo_guestbook_todo ON todo_guestbook(todo_id);
CREATE INDEX IF NOT EXISTS idx_todo_guestbook_guestbook ON todo_guestbook(guestbook_id);

CREATE TABLE IF NOT EXISTS favorites (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    file_key TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (file_key) REFERENCES files(key) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_favorites_unique ON favorites(user_id, file_key);
CREATE INDEX IF NOT EXISTS idx_favorites_user_time ON favorites(user_id, created_at DESC, file_key);
CREATE INDEX IF NOT EXISTS idx_favorites_key ON favorites(file_key);

CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT,
    link TEXT,
    icon TEXT,
    payload TEXT,
    is_read BOOLEAN DEFAULT FALSE,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_notif_user_unread ON notifications(user_id, is_read, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notif_user_time ON notifications(user_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_notif_created ON notifications(created_at);

CREATE TABLE IF NOT EXISTS folder_subscriptions (
    user_id INTEGER NOT NULL,
    folder_key TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    has_update BOOLEAN DEFAULT FALSE,
    update_count INTEGER DEFAULT 0,
    last_file_name TEXT,
    PRIMARY KEY (user_id, folder_key),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_folder_subs_folder ON folder_subscriptions(folder_key);
CREATE INDEX IF NOT EXISTS idx_folder_subs_user_time ON folder_subscriptions(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS personal_access_tokens (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    token_prefix TEXT NOT NULL,
    token_hash TEXT UNIQUE NOT NULL,
    scopes TEXT NOT NULL DEFAULT 'read,download',
    last_used_at DATETIME DEFAULT NULL,
    expires_at DATETIME NOT NULL,
    revoked_at DATETIME DEFAULT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_pat_user_active ON personal_access_tokens(user_id, revoked_at, expires_at);
CREATE INDEX IF NOT EXISTS idx_pat_expires ON personal_access_tokens(expires_at);
