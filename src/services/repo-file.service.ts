import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { ERROR_CODES, HTTP_STATUS, MESSAGES } from '../constants';
import type { LoadedSourceFiles, SourceFileMetadata } from '../types/repo.types';
import { ApiError } from '../utils/api-error';
import { detectLanguage, isSourceFile, shouldSkipDirectory } from '../utils/file-filters';
import { traceDetail, traceStep } from '../utils/trace';

type WalkState = {
  rootDirectory: string;
  files: SourceFileMetadata[];
  totalBytes: number;
  skippedFileCount: number;
};

function repoTooLarge(): ApiError {
  return new ApiError(HTTP_STATUS.UNPROCESSABLE_ENTITY, ERROR_CODES.REPO_TOO_LARGE, MESSAGES.REPO_TOO_LARGE);
}

async function walkDirectory(currentDirectory: string, state: WalkState): Promise<void> {
  let directoryEntries;

  try {
    directoryEntries = await readdir(currentDirectory, { withFileTypes: true });
  } catch (error) {
    logger.warn(
      { directory: path.relative(state.rootDirectory, currentDirectory), errorName: error instanceof Error ? error.name : 'UnknownError' },
      'Skipping unreadable repository directory',
    );
    return;
  }

  directoryEntries.sort((left, right) => left.name.localeCompare(right.name));

  for (const entry of directoryEntries) {
    const absolutePath = path.join(currentDirectory, entry.name);

    if (entry.isSymbolicLink()) {
      state.skippedFileCount += 1;
      continue;
    }

    if (entry.isDirectory()) {
      if (!shouldSkipDirectory(entry.name)) {
        await walkDirectory(absolutePath, state);
      }
      continue;
    }

    if (!entry.isFile()) {
      continue;
    }

    const relativePath = path.relative(state.rootDirectory, absolutePath).split(path.sep).join('/');

    if (!isSourceFile(relativePath)) {
      continue;
    }

    let fileStats;

    try {
      fileStats = await stat(absolutePath);
    } catch {
      state.skippedFileCount += 1;
      continue;
    }

    if (fileStats.size > env.MAX_FILE_SIZE_BYTES) {
      state.skippedFileCount += 1;
      continue;
    }

    if (state.files.length >= env.MAX_FILES_PER_REPO) {
      throw repoTooLarge();
    }

    if (state.totalBytes + fileStats.size > env.MAX_REPO_SIZE_BYTES) {
      throw repoTooLarge();
    }

    let content: string;

    try {
      content = await readFile(absolutePath, 'utf8');
    } catch {
      state.skippedFileCount += 1;
      continue;
    }

    if (content.includes('\u0000')) {
      state.skippedFileCount += 1;
      continue;
    }

    state.files.push({
      relativePath,
      content,
      language: detectLanguage(relativePath),
    });
    state.totalBytes += fileStats.size;
    traceDetail('FILES-3', 'file loaded', {
      filePath: relativePath,
      sizeBytes: fileStats.size,
    });
  }
}

/**
 * Recursively loads every allowed text/source file with path, language, size,
 * and line metadata. Secret files, generated output, and vendored directories
 * are skipped before reading. Enforces per-file, file-count, and total-size
 * limits.
 *
 * @throws ApiError 422 when the repository exceeds the configured limits
 */
export async function loadRepositoryFiles(rootDirectory: string): Promise<LoadedSourceFiles> {
  const state: WalkState = {
    rootDirectory,
    files: [],
    totalBytes: 0,
    skippedFileCount: 0,
  };

  traceStep('FILES-1', 'repository file scan started');
  await walkDirectory(rootDirectory, state);
  traceStep('FILES-2', 'repository file scan finished', {
    fileCount: state.files.length,
    skippedFileCount: state.skippedFileCount,
    totalBytes: state.totalBytes,
  });

  return {
    files: state.files,
    skippedFileCount: state.skippedFileCount,
  };
}
