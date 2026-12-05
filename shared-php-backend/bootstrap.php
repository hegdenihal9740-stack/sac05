<?php

declare(strict_types=1);

final class ApiException extends RuntimeException
{
    public function __construct(
        public readonly int $status,
        string $message,
        public readonly array $details = []
    ) {
        parent::__construct($message);
    }
}

function api_config(): array
{
    static $config;
    if ($config !== null) {
        return $config;
    }

    $local = __DIR__ . DIRECTORY_SEPARATOR . 'config.php';
    $config = require is_file($local) ? $local : __DIR__ . DIRECTORY_SEPARATOR . 'config.example.php';
    if (!is_array($config) || empty($config['db']['dsn'])) {
        throw new RuntimeException('Backend configuration is invalid.');
    }
    return $config;
}

function api_db(): PDO
{
    static $pdo;
    if ($pdo instanceof PDO) {
        return $pdo;
    }

    $db = api_config()['db'];
    $pdo = new PDO($db['dsn'], $db['user'] ?? '', $db['password'] ?? '', [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false,
    ]);
    return $pdo;
}

function api_json(int $status, array $body): never
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($body, JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
    exit;
}

function api_fail(int $status, string $message, array $details = []): never
{
    throw new ApiException($status, $message, $details);
}

function api_read_json(int $maxBytes = 2_000_000): array
{
    $length = (int)($_SERVER['CONTENT_LENGTH'] ?? 0);
    if ($length > $maxBytes) {
        api_fail(413, 'Request body is too large.');
    }
    $raw = file_get_contents('php://input');
    if ($raw === false || $raw === '') {
        return [];
    }
    $data = json_decode($raw, true);
    if (!is_array($data)) {
        api_fail(400, 'Request body must be valid JSON.');
    }
    return $data;
}

function api_uuid(): string
{
    $bytes = random_bytes(16);
    // Set RFC 4122 version-4 and variant bits.
    $bytes[6] = chr((ord($bytes[6]) & 0x0f) | 0x40);
    $bytes[8] = chr((ord($bytes[8]) & 0x3f) | 0x80);
    $hex = bin2hex($bytes);
    return substr($hex, 0, 8) . '-' . substr($hex, 8, 4) . '-' . substr($hex, 12, 4) . '-' . substr($hex, 16, 4) . '-' . substr($hex, 20);
}

function api_decode(string|null $value, array $fallback = []): array
{
    if ($value === null || $value === '') {
        return $fallback;
    }
    $decoded = json_decode($value, true);
    return is_array($decoded) ? $decoded : $fallback;
}

function api_current_user(): ?array
{
    static $checked = false;
    static $user = null;
    if ($checked) {
        return $user;
    }
    $checked = true;
    $id = $_SESSION['user_id'] ?? null;
    if (!is_string($id) || $id === '') {
        return null;
    }

    $stmt = api_db()->prepare('SELECT id, name, email FROM users WHERE id = ? LIMIT 1');
    $stmt->execute([$id]);
    $row = $stmt->fetch();
    if (!$row) {
        session_regenerate_id(true);
        $_SESSION = [];
        return null;
    }
    $roleStmt = api_db()->prepare('SELECT role FROM user_roles WHERE user_id = ? ORDER BY role');
    $roleStmt->execute([$id]);
    $user = $row + ['roles' => array_column($roleStmt->fetchAll(), 'role')];
    return $user;
}

function api_require_user(): array
{
    $user = api_current_user();
    if (!$user) {
        api_fail(401, 'Please sign in to continue.');
    }
    return $user;
}

function api_require_role(string ...$allowed): array
{
    $user = api_require_user();
    if (!array_intersect($allowed, $user['roles'] ?? [])) {
        api_fail(403, 'You do not have permission to do that.');
    }
    return $user;
}

function api_session_settings(): array
{
    $config = api_config();
    $shared = $config['session'] ?? [];
    $isAppthon = ($GLOBALS['api_session_context'] ?? 'sac') === 'appthon';
    $settings = $isAppthon ? ($config['appthon_session'] ?? []) : $shared;

    return $settings + [
        'name' => $isAppthon ? 'APPTHONSESSID' : 'SACSUITESESSID',
        'csrf_name' => $isAppthon ? 'APPTHONCSRF' : 'SACCSRF',
        'cookie_domain' => $shared['cookie_domain'] ?? '',
        'same_site' => $shared['same_site'] ?? 'Lax',
    ];
}

function api_media_url(string $id): string
{
    $prefix = ($GLOBALS['api_session_context'] ?? 'sac') === 'appthon'
        ? 'appthon/media/'
        : 'media/';
    $base = rtrim((string)(api_config()['api_base_url'] ?? ''), '/');
    return ($base !== '' ? $base : '/api/v1') . '/' . $prefix . rawurlencode($id);
}

function api_csrf_token(): string
{
    if (!isset($_SESSION['csrf_token']) || !is_string($_SESSION['csrf_token'])) {
        $_SESSION['csrf_token'] = bin2hex(random_bytes(32));
    }
    $settings = api_session_settings();
    $sameSite = $settings['same_site'] ?? 'Lax';
    if (!in_array($sameSite, ['Lax', 'Strict', 'None'], true)) {
        $sameSite = 'Lax';
    }
    $secure = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
        || strtolower((string)($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '')) === 'https';
    if ($sameSite === 'None' && !$secure) {
        $sameSite = 'Lax';
    }
    setcookie((string)$settings['csrf_name'], $_SESSION['csrf_token'], [
        'expires' => 0,
        'path' => '/',
        'domain' => (string)($settings['cookie_domain'] ?? ''),
        'secure' => $secure,
        'httponly' => false,
        'samesite' => $sameSite,
    ]);
    return $_SESSION['csrf_token'];
}

function api_require_csrf(): void
{
    $expected = $_SESSION['csrf_token'] ?? '';
    $provided = $_SERVER['HTTP_X_CSRF_TOKEN'] ?? '';
    if (!is_string($expected) || $expected === '' || !is_string($provided) || !hash_equals($expected, $provided)) {
        api_fail(403, 'Your session token expired. Refresh and try again.');
    }
}

function api_rate_limit(string $action, int $maxHits, int $windowSeconds): void
{
    $ip = (string)($_SERVER['REMOTE_ADDR'] ?? 'unknown');
    $bucket = hash('sha256', $action . '|' . $ip . '|' . (int)(time() / $windowSeconds));
    $stmt = api_db()->prepare(
        'INSERT INTO api_rate_limits (bucket_key, hits, expires_at) VALUES (?, 1, DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? SECOND)) ' .
        'ON DUPLICATE KEY UPDATE hits = hits + 1'
    );
    $stmt->execute([$bucket, $windowSeconds * 2]);
    $read = api_db()->prepare('SELECT hits FROM api_rate_limits WHERE bucket_key = ?');
    $read->execute([$bucket]);
    if ((int)$read->fetchColumn() > $maxHits) {
        api_fail(429, 'Too many requests. Please wait a few minutes and try again.');
    }
}

function api_store_upload(
    array $file,
    string $purpose,
    ?string $ownerUserId,
    bool $public,
    array $allowed,
    int $maxBytes,
    ?string $registrationId = null,
    ?string $projectId = null
): array {
    if (($file['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK || !is_uploaded_file((string)($file['tmp_name'] ?? ''))) {
        api_fail(400, 'The file could not be uploaded.');
    }
    $size = (int)($file['size'] ?? 0);
    if ($size < 1 || $size > $maxBytes) {
        api_fail(413, 'The file is empty or exceeds the size limit.');
    }

    $original = basename((string)($file['name'] ?? 'upload'));
    $extension = strtolower(pathinfo($original, PATHINFO_EXTENSION));
    if (!isset($allowed[$extension])) {
        api_fail(415, 'This file type is not accepted.');
    }
    $finfo = new finfo(FILEINFO_MIME_TYPE);
    $mime = $finfo->file((string)$file['tmp_name']);
    if (!is_string($mime) || !in_array($mime, $allowed[$extension], true)) {
        api_fail(415, 'The file contents do not match the selected file type.');
    }

    $id = api_uuid();
    $storageName = bin2hex(random_bytes(20)) . '.' . $extension;
    $directory = rtrim((string)api_config()['storage_path'], DIRECTORY_SEPARATOR);
    if (!is_dir($directory) && !mkdir($directory, 0700, true) && !is_dir($directory)) {
        throw new RuntimeException('Private upload storage could not be created.');
    }
    $destination = $directory . DIRECTORY_SEPARATOR . $storageName;
    if (!move_uploaded_file((string)$file['tmp_name'], $destination)) {
        throw new RuntimeException('Uploaded file could not be stored.');
    }
    chmod($destination, 0600);

    try {
        $stmt = api_db()->prepare(
            'INSERT INTO media_files (id, owner_user_id, registration_id, project_id, purpose, storage_name, original_name, mime_type, size_bytes, is_public) ' .
            'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        );
        $stmt->execute([$id, $ownerUserId, $registrationId, $projectId, $purpose, $storageName, substr($original, 0, 200), $mime, $size, $public ? 1 : 0]);
    } catch (Throwable $error) {
        @unlink($destination);
        throw $error;
    }
    return ['id' => $id, 'name' => $original, 'mime' => $mime, 'size' => $size, 'url' => api_media_url($id)];
}

function api_media_path(array $media): string
{
    return rtrim((string)api_config()['storage_path'], DIRECTORY_SEPARATOR) . DIRECTORY_SEPARATOR . $media['storage_name'];
}

function api_store_image_data_url(string $dataUrl, string $purpose, string $ownerUserId, bool $public, int $maxBytes = 400_000): array
{
    if (!preg_match('/^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+\/=]+)$/', $dataUrl, $matches)) {
        api_fail(415, 'Choose a JPEG, PNG, or WebP image.');
    }
    $bytes = base64_decode($matches[1], true);
    if (!is_string($bytes) || strlen($bytes) < 1 || strlen($bytes) > $maxBytes) {
        api_fail(413, 'The image is empty or exceeds the size limit.');
    }
    $imageInfo = getimagesizefromstring($bytes);
    if (!$imageInfo || $imageInfo[0] > 6000 || $imageInfo[1] > 6000) {
        api_fail(415, 'The image could not be decoded or has excessive dimensions.');
    }
    $image = imagecreatefromstring($bytes);
    if (!$image) {
        api_fail(415, 'The image could not be decoded.');
    }

    $id = api_uuid();
    $storageName = bin2hex(random_bytes(20)) . '.jpg';
    $directory = rtrim((string)api_config()['storage_path'], DIRECTORY_SEPARATOR);
    if (!is_dir($directory) && !mkdir($directory, 0700, true) && !is_dir($directory)) {
        imagedestroy($image);
        throw new RuntimeException('Private upload storage could not be created.');
    }
    $destination = $directory . DIRECTORY_SEPARATOR . $storageName;
    $saved = imagejpeg($image, $destination, 86);
    imagedestroy($image);
    if (!$saved) {
        throw new RuntimeException('Uploaded image could not be stored.');
    }
    chmod($destination, 0600);
    $size = (int)filesize($destination);
    try {
        $stmt = api_db()->prepare(
            'INSERT INTO media_files (id, owner_user_id, purpose, storage_name, original_name, mime_type, size_bytes, is_public) ' .
            'VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        );
        $stmt->execute([$id, $ownerUserId, $purpose, $storageName, $purpose . '.jpg', 'image/jpeg', $size, $public ? 1 : 0]);
    } catch (Throwable $error) {
        @unlink($destination);
        throw $error;
    }
    return ['id' => $id, 'url' => api_media_url($id)];
}

function api_audit(array $actor, string $action, string $targetType, ?string $targetId, array $details = []): void
{
    $stmt = api_db()->prepare(
        'INSERT INTO audit_log (id, actor_id, actor_email, action, target_type, target_id, details_json) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    $stmt->execute([api_uuid(), $actor['id'] ?? null, $actor['email'] ?? null, $action, $targetType, $targetId, json_encode($details, JSON_UNESCAPED_SLASHES)]);
}

function api_send_json_file(array $media): never
{
    if (!(bool)$media['is_public']) {
        $allowed = is_string($_SESSION['verified_registration_id'] ?? null)
            && is_string($media['registration_id'] ?? null)
            && hash_equals((string)$media['registration_id'], (string)$_SESSION['verified_registration_id']);
        $user = $allowed ? null : api_current_user();
        if (!$allowed && $user) {
            $allowed = in_array('admin', $user['roles'] ?? [], true)
                || (isset($media['owner_user_id']) && hash_equals((string)$media['owner_user_id'], (string)$user['id']));
        }
        if (!$allowed) {
            api_fail(403, 'You do not have permission to access this file.');
        }
    }
    $path = api_media_path($media);
    if (!is_file($path)) {
        api_fail(404, 'File not found.');
    }
    header('Content-Type: ' . $media['mime_type']);
    header('Content-Length: ' . (string)filesize($path));
    header('Content-Disposition: inline; filename="' . str_replace('"', '', (string)$media['original_name']) . '"');
    header('X-Content-Type-Options: nosniff');
    header('Cache-Control: ' . ((bool)$media['is_public'] ? 'public, max-age=3600' : 'private, no-store'));
    readfile($path);
    exit;
}
