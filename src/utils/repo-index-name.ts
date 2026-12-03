const PINECONE_INDEX_NAME_MAX_LENGTH = 45;
const REPO_CRYPTO_ID_LENGTH = 32;
const MAX_REPO_SLUG_LENGTH = PINECONE_INDEX_NAME_MAX_LENGTH - 1 - REPO_CRYPTO_ID_LENGTH;

/**
 * Builds a Pinecone-safe index name as `<repoName>-<repoCryptoId>`.
 *
 * Pinecone names are limited to 45 lowercase alphanumeric/hyphen characters
 * and must start and end with an alphanumeric character. The crypto id is kept
 * intact for uniqueness; only the human-readable repo name is sanitized and
 * shortened when needed (e.g. `chat-with-gi-<cryptoId>`).
 */
export function buildPineconeIndexName(repoFullName: string, repoCryptoId: string): string {
  const repoName = repoFullName.split('/').pop() ?? 'repo';
  const slug = repoName
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, MAX_REPO_SLUG_LENGTH)
    .replace(/-+$/g, '');

  return `${slug.length > 0 ? slug : 'repo'}-${repoCryptoId}`;
}
