<?php

declare(strict_types=1);

function auth_public_user(array $user): array
{
    return ['id' => $user['id'], 'name' => $user['name'], 'email' => $user['email'], 'roles' => $user['roles'] ?? []];
}

function auth_google_decode_segment(string $segment): string|false
{
    if ($segment === '' || !preg_match('/^[A-Za-z0-9_-]+$/', $segment)) {
        return false;
    }
    $base64 = strtr($segment, '-_', '+/');
    $base64 .= str_repeat('=', (4 - strlen($base64) % 4) % 4);
    return base64_decode($base64, true);
}

function auth_google_asn1_length(int $length): string
{
    if ($length < 128) {
        return chr($length);
    }
    $bytes = '';
    while ($length > 0) {
        $bytes = chr($length & 0xff) . $bytes;
        $length >>= 8;
    }
    return chr(0x80 | strlen($bytes)) . $bytes;
}

function auth_google_asn1_integer(string $value): string
{
    $value = ltrim($value, "\0");
    if ($value === '') {
        $value = "\0";
    } elseif ((ord($value[0]) & 0x80) !== 0) {
        $value = "\0" . $value;
    }
    return "\x02" . auth_google_asn1_length(strlen($value)) . $value;
}

function auth_google_rsa_public_key(array $jwk): string|false
{
    $modulus = auth_google_decode_segment((string)($jwk['n'] ?? ''));
    $exponent = auth_google_decode_segment((string)($jwk['e'] ?? ''));
    if (!is_string($modulus) || !is_string($exponent)) {
        return false;
    }

    $rsaKeyData = auth_google_asn1_integer($modulus) . auth_google_asn1_integer($exponent);
    $rsaKey = "\x30" . auth_google_asn1_length(strlen($rsaKeyData)) . $rsaKeyData;
    $algorithm = hex2bin('300d06092a864886f70d0101010500');
    if (!is_string($algorithm)) {
        return false;
    }
    $bitStringData = "\0" . $rsaKey;
    $bitString = "\x03" . auth_google_asn1_length(strlen($bitStringData)) . $bitStringData;
    $publicKeyData = $algorithm . $bitString;
    $publicKey = "\x30" . auth_google_asn1_length(strlen($publicKeyData)) . $publicKeyData;

    return "-----BEGIN PUBLIC KEY-----\n"
        . chunk_split(base64_encode($publicKey), 64, "\n")
        . "-----END PUBLIC KEY-----\n";
}

function auth_google_verify_credential(string $credential): array
{
    $clientId = (string)(api_config()['google']['client_id'] ?? '');
    if ($clientId === '') {
        $clientId = (string)(getenv('GOOGLE_CLIENT_ID') ?: '');
    }
    if ($clientId === '') {
        api_fail(503, 'Google sign-in is not configured.');
    }
    if (strlen($credential) > 8192) {
        api_fail(401, 'Google sign-in could not be verified.');
    }

    $parts = explode('.', $credential);
    if (count($parts) !== 3) {
        api_fail(401, 'Google sign-in could not be verified.');
    }
    $headerJson = auth_google_decode_segment($parts[0]);
    $claimsJson = auth_google_decode_segment($parts[1]);
    $signature = auth_google_decode_segment($parts[2]);
    $header = is_string($headerJson) ? json_decode($headerJson, true) : null;
    $claims = is_string($claimsJson) ? json_decode($claimsJson, true) : null;
    if (!is_array($header) || !is_array($claims) || !is_string($signature)
        || ($header['alg'] ?? null) !== 'RS256' || !is_string($header['kid'] ?? null)) {
        api_fail(401, 'Google sign-in could not be verified.');
    }

    $now = time();
    $issuedAt = $claims['iat'] ?? null;
    $expiresAt = $claims['exp'] ?? null;
    $email = $claims['email'] ?? null;
    $emailVerified = $claims['email_verified'] ?? false;
    if (!in_array($claims['iss'] ?? null, ['accounts.google.com', 'https://accounts.google.com'], true)
        || !is_string($claims['aud'] ?? null) || !hash_equals($clientId, $claims['aud'])
        || !is_int($issuedAt) || $issuedAt > $now + 60
        || !is_int($expiresAt) || $expiresAt <= $now || $expiresAt > $issuedAt + 3660
        || !is_string($claims['sub'] ?? null) || $claims['sub'] === ''
        || !in_array($emailVerified, [true, 'true'], true)
        || !is_string($email) || !filter_var($email, FILTER_VALIDATE_EMAIL) || strlen($email) > 255) {
        api_fail(401, 'Google sign-in could not be verified.');
    }

    if (!function_exists('curl_init') || !function_exists('openssl_verify')) {
        api_fail(503, 'Google sign-in is unavailable on this server.');
    }
    $curl = curl_init('https://www.googleapis.com/oauth2/v3/certs');
    if ($curl === false) {
        api_fail(503, 'Google sign-in is temporarily unavailable.');
    }
    curl_setopt_array($curl, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_CONNECTTIMEOUT => 4,
        CURLOPT_TIMEOUT => 8,
        CURLOPT_SSL_VERIFYPEER => true,
        CURLOPT_SSL_VERIFYHOST => 2,
        CURLOPT_HTTPHEADER => ['Accept: application/json'],
    ]);
    $response = curl_exec($curl);
    $status = (int)curl_getinfo($curl, CURLINFO_RESPONSE_CODE);
    curl_close($curl);
    $keySet = is_string($response) && $status === 200 ? json_decode($response, true) : null;
    if (!is_array($keySet) || !is_array($keySet['keys'] ?? null)) {
        api_fail(503, 'Google sign-in is temporarily unavailable.');
    }

    $publicKey = false;
    foreach ($keySet['keys'] as $key) {
        if (is_array($key) && ($key['kid'] ?? null) === $header['kid']
            && ($key['kty'] ?? null) === 'RSA' && ($key['alg'] ?? null) === 'RS256') {
            $publicKey = auth_google_rsa_public_key($key);
            break;
        }
    }
    if (!is_string($publicKey)
        || openssl_verify($parts[0] . '.' . $parts[1], $signature, $publicKey, OPENSSL_ALGO_SHA256) !== 1) {
        api_fail(401, 'Google sign-in could not be verified.');
    }

    $name = is_string($claims['name'] ?? null) ? trim($claims['name']) : '';
    if ($name === '') {
        $name = (string)strtok(strtolower($email), '@');
    }
    return ['email' => strtolower($email), 'name' => mb_substr($name, 0, 120)];
}

function auth_login_google_identity(array $identity): array
{
    $db = api_db();
    $email = $identity['email'];
    $user = null;
    try {
        $db->beginTransaction();
        $select = $db->prepare('SELECT id, name, email FROM users WHERE email = ? LIMIT 1');
        $select->execute([$email]);
        $user = $select->fetch() ?: null;
        if (!$user) {
            $id = api_uuid();
            $name = $identity['name'];
            $insert = $db->prepare('INSERT INTO users (id, name, email, password_hash) VALUES (?, ?, ?, ?)');
            $insert->execute([$id, $name, $email, password_hash(bin2hex(random_bytes(32)), PASSWORD_DEFAULT)]);
            $role = $db->prepare('INSERT INTO user_roles (user_id, role) VALUES (?, ?)');
            $role->execute([$id, 'member']);
            $stem = strtolower((string)strtok($email, '@'));
            $stem = preg_replace('/[^a-z0-9._-]/', '', $stem) ?: 'member';
            $username = substr($stem, 0, 30) . '-' . bin2hex(random_bytes(4));
            $profile = $db->prepare('INSERT INTO account_profiles (user_id, username) VALUES (?, ?)');
            $profile->execute([$id, $username]);
            $user = ['id' => $id, 'name' => $name, 'email' => $email];
        }
        $db->commit();
    } catch (PDOException $error) {
        if ($db->inTransaction()) {
            $db->rollBack();
        }
        if ((string)$error->getCode() !== '23000') {
            throw $error;
        }
        $select = $db->prepare('SELECT id, name, email FROM users WHERE email = ? LIMIT 1');
        $select->execute([$email]);
        $user = $select->fetch() ?: null;
        if (!$user) {
            throw $error;
        }
    }

    $rolesStmt = $db->prepare('SELECT role FROM user_roles WHERE user_id = ? ORDER BY role');
    $rolesStmt->execute([$user['id']]);
    $roles = array_column($rolesStmt->fetchAll(), 'role');
    session_regenerate_id(true);
    $_SESSION['user_id'] = $user['id'];
    $_SESSION['csrf_token'] = bin2hex(random_bytes(32));
    return ['user' => auth_public_user($user + ['roles' => $roles]), 'csrfToken' => api_csrf_token()];
}

function auth_dispatch(string $method, string $path): array|null
{
    if ($method === 'GET' && $path === '/csrf') {
        return ['csrfToken' => api_csrf_token()];
    }

    if ($method === 'GET' && $path === '/me') {
        $user = api_current_user();
        return ['user' => $user ? auth_public_user($user) : null];
    }

    if ($method === 'POST' && $path === '/register') {
        api_require_csrf();
        api_rate_limit('register', 8, 3600);
        $body = api_read_json();
        $name = trim((string)($body['name'] ?? ''));
        $email = strtolower(trim((string)($body['email'] ?? '')));
        $password = is_string($body['password'] ?? null) ? $body['password'] : '';
        if ($name === '' || mb_strlen($name) > 120 || !filter_var($email, FILTER_VALIDATE_EMAIL) || mb_strlen($email) > 255) {
            api_fail(422, 'Enter a name and a valid email address.');
        }
        if (strlen($password) < 10 || strlen($password) > 200) {
            api_fail(422, 'Password must be at least 10 characters long.');
        }

        $id = api_uuid();
        $db = api_db();
        try {
            $db->beginTransaction();
            $insert = $db->prepare('INSERT INTO users (id, name, email, password_hash) VALUES (?, ?, ?, ?)');
            $insert->execute([$id, $name, $email, password_hash($password, PASSWORD_DEFAULT)]);
            $role = $db->prepare('INSERT INTO user_roles (user_id, role) VALUES (?, ?)');
            $role->execute([$id, 'member']);
            $stem = strtolower((string)strtok($email, '@'));
            $stem = preg_replace('/[^a-z0-9._-]/', '', $stem) ?: 'member';
            $username = substr($stem, 0, 30) . '-' . substr(bin2hex(random_bytes(3)), 0, 6);
            $profile = $db->prepare('INSERT INTO account_profiles (user_id, username) VALUES (?, ?)');
            $profile->execute([$id, $username]);
            $db->commit();
        } catch (PDOException $error) {
            if ($db->inTransaction()) {
                $db->rollBack();
            }
            if ((string)$error->getCode() === '23000') {
                api_fail(409, 'An account with this email already exists.');
            }
            throw $error;
        }
        session_regenerate_id(true);
        $_SESSION['user_id'] = $id;
        $_SESSION['csrf_token'] = bin2hex(random_bytes(32));
        return ['user' => ['id' => $id, 'name' => $name, 'email' => $email, 'roles' => ['member']], 'csrfToken' => api_csrf_token()];
    }

    if ($method === 'POST' && $path === '/google') {
        api_require_csrf();
        api_rate_limit('google-login', 10, 600);
        $body = api_read_json();
        $credential = is_string($body['credential'] ?? null) ? $body['credential'] : '';
        if ($credential === '') {
            api_fail(422, 'Google did not provide a sign-in credential.');
        }
        return auth_login_google_identity(auth_google_verify_credential($credential));
    }

    if ($method === 'POST' && $path === '/login') {
        api_require_csrf();
        api_rate_limit('login', 10, 600);
        $body = api_read_json();
        $email = strtolower(trim((string)($body['email'] ?? '')));
        $password = is_string($body['password'] ?? null) ? $body['password'] : '';
        if (!filter_var($email, FILTER_VALIDATE_EMAIL) || $password === '') {
            api_fail(422, 'Enter your email and password.');
        }
        $stmt = api_db()->prepare('SELECT id, name, email, password_hash FROM users WHERE email = ? LIMIT 1');
        $stmt->execute([$email]);
        $row = $stmt->fetch();
        if (!$row || !password_verify($password, $row['password_hash'])) {
            api_fail(401, 'That email and password did not match an account.');
        }
        if (password_needs_rehash($row['password_hash'], PASSWORD_DEFAULT)) {
            $update = api_db()->prepare('UPDATE users SET password_hash = ? WHERE id = ?');
            $update->execute([password_hash($password, PASSWORD_DEFAULT), $row['id']]);
        }
        session_regenerate_id(true);
        $_SESSION['user_id'] = $row['id'];
        $_SESSION['csrf_token'] = bin2hex(random_bytes(32));
        $rolesStmt = api_db()->prepare('SELECT role FROM user_roles WHERE user_id = ? ORDER BY role');
        $rolesStmt->execute([$row['id']]);
        $roles = array_column($rolesStmt->fetchAll(), 'role');
        return ['user' => auth_public_user($row + ['roles' => $roles]), 'csrfToken' => api_csrf_token()];
    }

    if ($method === 'POST' && $path === '/change-password') {
        api_require_csrf();
        $user = api_require_user();
        api_rate_limit('change-password', 8, 3600);
        $body = api_read_json();
        $currentPassword = is_string($body['currentPassword'] ?? null) ? $body['currentPassword'] : '';
        $newPassword = is_string($body['newPassword'] ?? null) ? $body['newPassword'] : '';
        if ($currentPassword === '' || strlen($currentPassword) > 200 || strlen($newPassword) < 10 || strlen($newPassword) > 200) {
            api_fail(422, 'Enter your current password and a new password of at least 10 characters.');
        }

        $stmt = api_db()->prepare('SELECT password_hash FROM users WHERE id = ? LIMIT 1');
        $stmt->execute([$user['id']]);
        $passwordHash = $stmt->fetchColumn();
        if (!is_string($passwordHash) || !password_verify($currentPassword, $passwordHash)) {
            api_fail(403, 'Your current password is incorrect.');
        }
        if (password_verify($newPassword, $passwordHash)) {
            api_fail(422, 'Choose a password you have not used before.');
        }

        $update = api_db()->prepare('UPDATE users SET password_hash = ? WHERE id = ?');
        $update->execute([password_hash($newPassword, PASSWORD_DEFAULT), $user['id']]);
        session_regenerate_id(true);
        $_SESSION['csrf_token'] = bin2hex(random_bytes(32));
        return ['ok' => true, 'csrfToken' => api_csrf_token()];
    }

    if ($method === 'POST' && $path === '/logout') {
        api_require_csrf();
        $settings = api_session_settings();
        $params = session_get_cookie_params();
        setcookie((string)$settings['csrf_name'], '', [
            'expires' => time() - 42000,
            'path' => $params['path'] ?: '/',
            'domain' => $params['domain'] ?? '',
            'secure' => $params['secure'] ?? false,
            'httponly' => false,
            'samesite' => $params['samesite'] ?? 'Lax',
        ]);
        $_SESSION = [];
        if (ini_get('session.use_cookies')) {
            setcookie(session_name(), '', [
                'expires' => time() - 42000,
                'path' => $params['path'],
                'domain' => $params['domain'],
                'secure' => $params['secure'],
                'httponly' => $params['httponly'],
                'samesite' => $params['samesite'] ?? 'Lax',
            ]);
        }
        session_destroy();
        return ['ok' => true];
    }

    return null;
}
