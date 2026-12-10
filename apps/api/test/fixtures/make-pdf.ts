import { PDFDocument, StandardFonts } from 'pdf-lib';

/**
 * Builds real PDFs for tests: text is positioned like a typical report so the layout/table heuristics run
 * against genuine pdf.js output, not mocked items.
 */
export type PageSpec = Array<
  | { heading: string }
  | { para: string }
  | { table: string[][] }
>;

export async function makePdf(pages: (PageSpec | 'blank')[]): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  for (const spec of pages) {
    const page = doc.addPage([612, 792]);
    if (spec === 'blank') continue;
    let y = 740;
    for (const el of spec) {
      if ('heading' in el) {
        page.drawText(el.heading, { x: 50, y, size: 18, font: bold });
        y -= 30;
      } else if ('para' in el) {
        // Wrap at ~90 chars per line, like a real paragraph.
        const words = el.para.split(' ');
        let line = '';
        for (const w of words) {
          if ((line + ' ' + w).length > 90) {
            page.drawText(line.trim(), { x: 50, y, size: 11, font });
            y -= 14;
            line = '';
          }
          line += ' ' + w;
        }
        if (line.trim()) page.drawText(line.trim(), { x: 50, y, size: 11, font });
        y -= 24;
      } else {
        for (const row of el.table) {
          row.forEach((cell, i) => page.drawText(cell, { x: 50 + i * 150, y, size: 11, font }));
          y -= 16;
        }
        y -= 12;
      }
    }
  }
  return Buffer.from(await doc.save());
}
