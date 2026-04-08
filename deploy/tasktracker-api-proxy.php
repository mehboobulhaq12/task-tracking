<?php
declare(strict_types=1);

function effect3_read_upstream_origin(string $rootDir): string
{
    $upstreamPath = $rootDir . DIRECTORY_SEPARATOR . 'api-upstream.php';
    if (is_file($upstreamPath)) {
        $loaded = include $upstreamPath;
        if (is_string($loaded) && $loaded !== '') {
            return rtrim($loaded, '/');
        }
    }

    $indexPath = $rootDir . DIRECTORY_SEPARATOR . 'index.php';
    if (!is_file($indexPath)) {
        return '';
    }

    $contents = file_get_contents($indexPath);
    if ($contents === false) {
        return '';
    }

    if (preg_match("/\\$upstreamOrigin\\s*=\\s*'([^']+)'/", $contents, $matches)) {
        return rtrim($matches[1], '/');
    }

    return '';
}

function effect3_forward_headers(): array
{
    $headers = [
        'Accept: ' . ($_SERVER['HTTP_ACCEPT'] ?? '*/*'),
        'User-Agent: ' . ($_SERVER['HTTP_USER_AGENT'] ?? 'Effect3TaskTrackerProxy/1.0'),
        'X-Forwarded-Host: ' . ($_SERVER['HTTP_HOST'] ?? ''),
        'X-Forwarded-Proto: https',
        'X-Forwarded-For: ' . ($_SERVER['REMOTE_ADDR'] ?? ''),
    ];

    foreach ([
        'CONTENT_TYPE' => 'Content-Type',
        'HTTP_COOKIE' => 'Cookie',
        'HTTP_AUTHORIZATION' => 'Authorization',
        'HTTP_X_REQUESTED_WITH' => 'X-Requested-With',
        'HTTP_ORIGIN' => 'Origin',
        'HTTP_REFERER' => 'Referer',
    ] as $serverKey => $headerName) {
        if (!empty($_SERVER[$serverKey])) {
            $headers[] = $headerName . ': ' . $_SERVER[$serverKey];
        }
    }

    return $headers;
}

$upstreamOrigin = effect3_read_upstream_origin(__DIR__);
if ($upstreamOrigin === '') {
    http_response_code(503);
    header('Content-Type: application/json');
    echo json_encode([
        'error' => 'Task Tracker API upstream is not configured yet.'
    ]);
    exit;
}

$requestUri = $_SERVER['REQUEST_URI'] ?? '/tasktracker/api/health';
$targetUrl = $upstreamOrigin . $requestUri;
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$requestBody = file_get_contents('php://input');
$responseHeaders = [];

$ch = curl_init($targetUrl);
curl_setopt_array($ch, [
    CURLOPT_CUSTOMREQUEST => $method,
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_HEADER => false,
    CURLOPT_HTTPHEADER => effect3_forward_headers(),
    CURLOPT_ENCODING => '',
    CURLOPT_HEADERFUNCTION => static function ($curl, string $headerLine) use (&$responseHeaders): int {
        $trimmed = trim($headerLine);
        if ($trimmed !== '') {
            $responseHeaders[] = $trimmed;
        }
        return strlen($headerLine);
    },
    CURLOPT_TIMEOUT => 60,
]);

if ($method !== 'GET' && $method !== 'HEAD' && $requestBody !== false && $requestBody !== '') {
    curl_setopt($ch, CURLOPT_POSTFIELDS, $requestBody);
}

$responseBody = curl_exec($ch);
if ($responseBody === false) {
    http_response_code(502);
    header('Content-Type: application/json');
    echo json_encode([
        'error' => 'Task Tracker API proxy request failed.',
        'details' => curl_error($ch)
    ]);
    curl_close($ch);
    exit;
}

$statusCode = curl_getinfo($ch, CURLINFO_RESPONSE_CODE) ?: 200;
$contentType = curl_getinfo($ch, CURLINFO_CONTENT_TYPE) ?: '';
curl_close($ch);

http_response_code($statusCode);

foreach ($responseHeaders as $headerLine) {
    if (stripos($headerLine, 'HTTP/') === 0) {
        continue;
    }

    $parts = explode(':', $headerLine, 2);
    if (count($parts) !== 2) {
        continue;
    }

    $name = trim($parts[0]);
    $value = trim($parts[1]);
    $lowerName = strtolower($name);

    if (in_array($lowerName, ['content-length', 'transfer-encoding', 'connection', 'content-encoding'], true)) {
        continue;
    }

    header($name . ': ' . $value, false);
}

if ($contentType !== '' && !headers_sent()) {
    header('Content-Type: ' . $contentType, true);
}

echo $responseBody;
