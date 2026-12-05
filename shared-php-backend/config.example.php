<?php

return [
    'api_base_url' => getenv('API_BASE_URL') ?: '',
    'google' => [
        'client_id' => getenv('GOOGLE_CLIENT_ID') ?: '',
    ],
    'db' => [
        'dsn' => getenv('DB_DSN') ?: 'mysql:host=127.0.0.1;dbname=sac_suite;charset=utf8mb4',
        'user' => getenv('DB_USER') ?: 'root',
        'password' => getenv('DB_PASSWORD') ?: '',
    ],
    'allowed_origins' => array_values(array_filter(array_map(
        'trim',
        explode(',', getenv('ALLOWED_ORIGINS') ?: 'http://localhost:8080,http://127.0.0.1:8080,http://sac.localhost,http://sac.localhost:8080,http://appthon.sac.localhost,http://192.168.1.12:8080')
    ))),
    'session' => [
        'name' => getenv('SESSION_NAME') ?: 'SACSUITESESSID',
        'csrf_name' => getenv('CSRF_COOKIE_NAME') ?: 'SACCSRF',
        'cookie_domain' => getenv('SESSION_COOKIE_DOMAIN') ?: '',
        'same_site' => getenv('SESSION_SAME_SITE') ?: 'Lax',
    ],
    'appthon_session' => [
        'name' => getenv('APPTHON_SESSION_NAME') ?: 'APPTHONSESSID',
        'csrf_name' => getenv('APPTHON_CSRF_COOKIE_NAME') ?: 'APPTHONCSRF',
        'cookie_domain' => getenv('SESSION_COOKIE_DOMAIN') ?: '',
        'same_site' => getenv('SESSION_SAME_SITE') ?: 'Lax',
    ],
    'storage_path' => getenv('PRIVATE_STORAGE_PATH') ?: sys_get_temp_dir() . DIRECTORY_SEPARATOR . 'sac-suite-private',
    'app_url' => getenv('APP_URL') ?: 'http://localhost:8080',
    'mail' => [
        'provider' => getenv('MAIL_PROVIDER') ?: 'resend',
        'resend_api_key' => getenv('RESEND_API_KEY') ?: '',
        'from' => getenv('MAIL_FROM') ?: '',
        'from_name' => getenv('MAIL_FROM_NAME') ?: 'APPTHON',
        'reply_to' => getenv('MAIL_REPLY_TO') ?: '',
        'smtp_username' => getenv('GMAIL_SMTP_USERNAME') ?: '',
        'smtp_app_password' => getenv('GMAIL_SMTP_APP_PASSWORD') ?: '',
        'enabled' => filter_var(getenv('MAIL_ENABLED') ?: 'false', FILTER_VALIDATE_BOOL),
    ],
];
