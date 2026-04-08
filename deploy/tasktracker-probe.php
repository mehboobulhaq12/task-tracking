<?php
header('Content-Type: application/json');

$modules = function_exists('apache_get_modules') ? apache_get_modules() : [];
$shellDisabled = ini_get('disable_functions') ?: '';
$nodeVersion = null;
$nodePath = null;
$npmVersion = null;

if (function_exists('shell_exec') && stripos($shellDisabled, 'shell_exec') === false) {
    $nodeVersion = trim((string) shell_exec('node -v 2>/dev/null'));
    $nodePath = trim((string) shell_exec('which node 2>/dev/null'));
    $npmVersion = trim((string) shell_exec('npm -v 2>/dev/null'));
}

echo json_encode([
    'php_version' => PHP_VERSION,
    'sapi' => php_sapi_name(),
    'server_software' => $_SERVER['SERVER_SOFTWARE'] ?? '',
    'document_root' => $_SERVER['DOCUMENT_ROOT'] ?? '',
    'shell_exec_available' => function_exists('shell_exec') && stripos($shellDisabled, 'shell_exec') === false,
    'disabled_functions' => $shellDisabled,
    'node_version' => $nodeVersion ?: null,
    'node_path' => $nodePath ?: null,
    'npm_version' => $npmVersion ?: null,
    'has_passenger_module' => in_array('mod_passenger', $modules, true),
    'has_proxy_module' => in_array('mod_proxy', $modules, true),
    'has_proxy_http_module' => in_array('mod_proxy_http', $modules, true),
    'modules' => $modules,
], JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES);
