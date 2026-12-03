import path from 'node:path';

const DENIED_DIRECTORY_NAMES = new Set([
  '.git',
  '.hg',
  '.svn',
  'node_modules',
  'vendor',
  'dist',
  'build',
  'out',
  'coverage',
  '.next',
  '.nuxt',
  '.cache',
  '.turbo',
  '.venv',
  'venv',
  '__pycache__',
  '.idea',
  '.vscode',
  'target',
  'bin',
  'obj',
  'pods',
  '.gradle',
  '.mvn',
  '.terraform',
  'tmp',
  'temp',
]);

const DENIED_FILE_BASENAMES = new Set([
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'cargo.lock',
  'composer.lock',
  'gemfile.lock',
  'poetry.lock',
  'pipfile.lock',
  '.npmrc',
  '.pypirc',
  '.netrc',
]);

const DENIED_BASENAME_PATTERNS: RegExp[] = [
  /^\.env(\..*)?$/i,
  /^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i,
  /^credentials(\..*)?$/i,
  /^secrets?(\..*)?$/i,
  /\.(pem|key|p12|pfx|keystore|jks|p8)$/i,
  /\.(min\.js|min\.css|map)$/i,
  /\.(log|snap)$/i,
];

const ALLOWED_FILENAMES = new Set([
  'dockerfile',
  'containerfile',
  'makefile',
  'gemfile',
  'rakefile',
  'procfile',
  'vagrantfile',
  'justfile',
  'cmakelists.txt',
  'readme',
  'license',
  '.gitignore',
  '.dockerignore',
  '.editorconfig',
]);

const ALLOWED_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.json',
  '.md',
  '.mdx',
  '.yml',
  '.yaml',
  '.py',
  '.go',
  '.java',
  '.kt',
  '.kts',
  '.rb',
  '.php',
  '.cs',
  '.rs',
  '.c',
  '.h',
  '.cc',
  '.cpp',
  '.cxx',
  '.hpp',
  '.sql',
  '.sh',
  '.bash',
  '.zsh',
  '.toml',
  '.ini',
  '.cfg',
  '.gradle',
  '.groovy',
  '.swift',
  '.scala',
  '.lua',
  '.r',
  '.dart',
  '.ex',
  '.exs',
  '.svelte',
  '.vue',
  '.astro',
  '.graphql',
  '.gql',
  '.proto',
  '.tf',
  '.hcl',
  '.properties',
]);

const LANGUAGE_BY_EXTENSION: Record<string, string> = {
  '.ts': 'typescript',
  '.tsx': 'typescript',
  '.js': 'javascript',
  '.jsx': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.json': 'json',
  '.md': 'markdown',
  '.mdx': 'markdown',
  '.yml': 'yaml',
  '.yaml': 'yaml',
  '.py': 'python',
  '.go': 'go',
  '.java': 'java',
  '.kt': 'kotlin',
  '.kts': 'kotlin',
  '.rb': 'ruby',
  '.php': 'php',
  '.cs': 'csharp',
  '.rs': 'rust',
  '.c': 'c',
  '.h': 'c',
  '.cc': 'cpp',
  '.cpp': 'cpp',
  '.cxx': 'cpp',
  '.hpp': 'cpp',
  '.sql': 'sql',
  '.sh': 'shell',
  '.bash': 'shell',
  '.zsh': 'shell',
  '.toml': 'toml',
  '.gradle': 'gradle',
  '.swift': 'swift',
  '.scala': 'scala',
  '.lua': 'lua',
  '.r': 'r',
  '.dart': 'dart',
  '.svelte': 'svelte',
  '.vue': 'vue',
  '.astro': 'astro',
  '.graphql': 'graphql',
  '.gql': 'graphql',
  '.proto': 'protobuf',
  '.tf': 'terraform',
  '.hcl': 'hcl',
};

const LANGUAGE_BY_FILENAME: Record<string, string> = {
  dockerfile: 'dockerfile',
  containerfile: 'dockerfile',
  makefile: 'makefile',
  gemfile: 'ruby',
  rakefile: 'ruby',
  'cmakelists.txt': 'cmake',
};

function getBasename(relativePath: string): string {
  return path.posix.basename(relativePath.replaceAll('\\', '/')).toLowerCase();
}

/**
 * Directories skipped by ingestion. Deny-listing build output, dependency,
 * VCS, and secret-adjacent directories keeps chunk volume and risk down.
 */
export function shouldSkipDirectory(directoryName: string): boolean {
  return DENIED_DIRECTORY_NAMES.has(directoryName.toLowerCase());
}

/**
 * True when a relative path is a source/config file we are willing to embed.
 * Secret-looking names win over the allow-list so `.env` is never indexed.
 */
export function isSourceFile(relativePath: string): boolean {
  const basename = getBasename(relativePath);

  if (DENIED_FILE_BASENAMES.has(basename) || DENIED_BASENAME_PATTERNS.some((pattern) => pattern.test(basename))) {
    return false;
  }

  if (ALLOWED_FILENAMES.has(basename)) {
    return true;
  }

  return ALLOWED_EXTENSIONS.has(path.posix.extname(basename));
}

/**
 * Best-effort language label stored in vector metadata for filtering and
 * display. Unknown extensions return `unknown` rather than failing ingestion.
 */
export function detectLanguage(relativePath: string): string {
  const basename = getBasename(relativePath);

  const languageByFilename = LANGUAGE_BY_FILENAME[basename];
  if (languageByFilename !== undefined) {
    return languageByFilename;
  }

  return LANGUAGE_BY_EXTENSION[path.posix.extname(basename)] ?? 'unknown';
}
