import { createHash } from 'node:crypto';
import { RecursiveCharacterTextSplitter } from '@langchain/textsplitters';
import { env } from '../config/env';
import type { CodeChunk } from '../types/repo.types';

const CODE_SEPARATORS = ['\n\n', '\n', ' ', ''];

const textSplitter = new RecursiveCharacterTextSplitter({
  chunkSize: env.CHUNK_SIZE,
  chunkOverlap: env.CHUNK_OVERLAP,
  separators: CODE_SEPARATORS,
});

function hashChunkText(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function countNewlines(text: string): number {
  let newlineCount = 0;

  for (let index = 0; index < text.length; index += 1) {
    if (text.charCodeAt(index) === 10) {
      newlineCount += 1;
    }
  }

  return newlineCount;
}

/**
 * Splits one file into overlapping chunks and maps each chunk back to the
 * original line range. Line numbers are found by locating the chunk text in
 * the source so citations point at real file lines.
 */
export async function chunkFileContent(content: string): Promise<CodeChunk[]> {
  const pieces = await textSplitter.splitText(content);
  const chunks: CodeChunk[] = [];

  let scannedOffset = 0;
  let scannedLineNumber = 1;
  let searchOffset = 0;
  let chunkIndex = 0;

  const lineNumberAtOffset = (offset: number): number => {
    for (let index = scannedOffset; index < offset; index += 1) {
      if (content.charCodeAt(index) === 10) {
        scannedLineNumber += 1;
      }
    }

    scannedOffset = offset;
    return scannedLineNumber;
  };

  for (const piece of pieces) {
    if (piece.trim() === '') {
      continue;
    }

    const locatedOffset = content.indexOf(piece, searchOffset);
    const startOffset = locatedOffset >= 0 ? locatedOffset : searchOffset;
    const endOffset = Math.min(startOffset + piece.length, content.length);
    const startLine = lineNumberAtOffset(startOffset);
    const endLine = startLine + countNewlines(piece);

    chunks.push({
      chunkIndex,
      text: piece,
      contentHash: hashChunkText(piece),
      startLine,
      endLine,
    });

    chunkIndex += 1;
    searchOffset = Math.max(startOffset + 1, endOffset - env.CHUNK_OVERLAP);
  }

  return chunks;
}
