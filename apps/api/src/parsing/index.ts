import { parseDocx } from './docx.js';
import { parsePdf } from './pdf.js';
import { parseText } from './text.js';
import { ParseError, type ParsedDocument } from './types.js';

export { ParseError } from './types.js';
export type { Block, ParsedDocument } from './types.js';

export const MIME = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain',
  md: 'text/markdown',
} as const;

export async function parseDocument(buffer: Buffer, mimeType: string): Promise<ParsedDocument> {
  let parsed: ParsedDocument;
  switch (mimeType) {
    case MIME.pdf:
      parsed = await parsePdf(buffer);
      break;
    case MIME.docx:
      parsed = await parseDocx(buffer);
      break;
    case MIME.txt:
    case MIME.md:
      parsed = parseText(buffer.toString('utf8'), mimeType === MIME.md);
      break;
    default:
      throw new ParseError('Unsupported file type.');
  }
  if (parsed.blocks.length === 0) {
    throw new ParseError(
      parsed.scannedPages.length > 0
        ? `No extractable text: all ${parsed.scannedPages.length} pages appear to be scanned images. OCR is not supported yet.`
        : 'No text could be extracted from this file.',
    );
  }
  return parsed;
}
