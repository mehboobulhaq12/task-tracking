const fs = require('fs');
const path = require('path');

function normalizeBasePath(value = '') {
  const text = String(value || '').trim();
  if (!text || text === '/') return '';

  const prefixed = text.startsWith('/') ? text : `/${text}`;
  return prefixed.replace(/\/+/g, '/').replace(/\/$/, '');
}

function normalizeOrigin(value = '') {
  return String(value || '').trim().replace(/\/+$/, '');
}

function withBasePath(basePath, target = '/') {
  if (!basePath) {
    if (!target) return '/';
    if (target.startsWith('/') || target.startsWith('?')) return target;
    return `/${target}`;
  }

  if (!target || target === '/') return `${basePath}/`;
  if (target.startsWith('/?')) return `${basePath}${target}`;
  if (target.startsWith('?')) return `${basePath}/${target}`;
  if (target.startsWith('/')) return `${basePath}${target}`;
  return `${basePath}/${target}`;
}

const projectRoot = path.resolve(__dirname, '..');
const publicDir = path.join(projectRoot, 'public');
const proxyTemplatePath = path.join(__dirname, 'tasktracker-api-proxy.php');
const upstreamTemplatePath = path.join(__dirname, 'tasktracker-api-upstream-template.php');
const outputDir = path.resolve(process.env.STATIC_OUTPUT_DIR || path.join(projectRoot, 'deploy', 'dist', 'tasktracker'));
const basePath = normalizeBasePath(process.env.APP_BASE_PATH || '/tasktracker');
const apiOrigin = normalizeOrigin(process.env.APP_PUBLIC_API_ORIGIN || '');
const indexTemplate = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');

fs.rmSync(outputDir, { recursive: true, force: true });
fs.mkdirSync(outputDir, { recursive: true });
fs.cpSync(publicDir, outputDir, { recursive: true });

const renderedIndex = indexTemplate
  .replace(/__API_ORIGIN__/g, apiOrigin)
  .replace(/__BASE_HREF__/g, withBasePath(basePath, '/'))
  .replace(/__APP_BASE_PATH__/g, basePath);

fs.writeFileSync(path.join(outputDir, 'index.html'), renderedIndex);
fs.copyFileSync(path.join(__dirname, 'tasktracker-frontend.htaccess'), path.join(outputDir, '.htaccess'));
fs.copyFileSync(proxyTemplatePath, path.join(outputDir, 'api-proxy.php'));
fs.writeFileSync(
  path.join(outputDir, 'api-upstream.php'),
  fs.readFileSync(upstreamTemplatePath, 'utf8').replace(/__UPSTREAM_ORIGIN__/g, apiOrigin)
);

console.log(`Static tracker frontend built at: ${outputDir}`);
console.log(`Base path: ${basePath || '/'}`);
console.log(`API origin: ${apiOrigin || '(same-origin)'}`);
