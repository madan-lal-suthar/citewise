import { fileTypeFromBuffer } from 'file-type';
import path from 'node:path';
import { HttpError } from '../lib/http-error.js';
import { MIME } from '../parsing/index.js';

/**
 * Decide the file type from its bytes, not its name or the browser's Content-Type (both are client-controlled).
 * - PDF and DOCX have magic numbers (DOCX is a ZIP containing word/document.xml; file-type checks that).
 * - TXT/MD have no signature: we accept them only if the extension says so AND the bytes are valid UTF-8
 *   with no NUL bytes (i.e. actually text, not a renamed binary).
 */
export async function detectMimeType(buffer: Buffer, filename: string): Promise<string> {
  const ext = path.extname(filename).toLowerCase();
  const sniffed = await fileTypeFromBuffer(buffer);

  if (sniffed?.mime === MIME.pdf) return MIME.pdf;
  if (sniffed?.mime === MIME.docx) return MIME.docx;
  if (sniffed) {
    throw new HttpError(415, 'unsupported_type', `Unsupported file type (.${sniffed.ext}). Upload PDF, DOCX, TXT or MD.`);
  }
  if (ext === '.txt' || ext === '.md' || ext === '.markdown') {
    if (buffer.includes(0)) throw new HttpError(415, 'unsupported_type', 'This file is not plain text.');
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    } catch {
      throw new HttpError(415, 'unsupported_type', 'Text files must be UTF-8 encoded.');
    }
    return ext === '.txt' ? MIME.txt : MIME.md;
  }
  throw new HttpError(415, 'unsupported_type', 'Unsupported file type. Upload PDF, DOCX, TXT or MD.');
}

/** Browsers send UTF-8 filenames that multipart parsers decode as latin1; also strip paths/control chars. */
export function cleanFilename(raw: string): string {
  let name = raw;
  const utf8 = Buffer.from(raw, 'latin1').toString('utf8');
  if (!utf8.includes('�')) name = utf8;
  name = path.basename(name.replace(/\\/g, '/'));
  // eslint-disable-next-line no-control-regex
  name = name.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return (name || 'document').slice(0, 200);
}

export const titleFromFilename = (filename: string) => filename.replace(/\.[^.]+$/, '').trim() || filename;
