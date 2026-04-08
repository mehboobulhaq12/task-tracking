<?php
declare(strict_types=1);

$upstreamOrigin = '__UPSTREAM_ORIGIN__';
$requestUri = $_SERVER['REQUEST_URI'] ?? '/tasktracker/';
$targetUrl = $upstreamOrigin . $requestUri;

header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
header('Pragma: no-cache');
header('Location: ' . $targetUrl, true, 302);
exit;
