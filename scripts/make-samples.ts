/**
 * Generates samples/acme-pricing-report.pdf: a deliberately awkward, table-heavy PDF for the eval.
 *  - a pricing table with 5 columns (page 1)
 *  - a 60-row regional usage table that runs across a page break (pages 2–3)
 *  - a page with no text layer at all, standing in for a scanned page (page 4)
 *  - a seat-discount table whose rows are ranges (page 5)
 * Run: pnpm samples   (output is committed, so this is only needed to regenerate it)
 */
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { PDFDocument, StandardFonts, type PDFFont, type PDFPage } from 'pdf-lib';

const out = fileURLToPath(new URL('../samples/acme-pricing-report.pdf', import.meta.url));

// Deterministic "usage" numbers so the eval's expected answers are stable.
export const REGIONS = [
  'Argentina', 'Australia', 'Austria', 'Belgium', 'Brazil', 'Canada', 'Chile', 'China', 'Colombia', 'Czechia',
  'Denmark', 'Egypt', 'Finland', 'France', 'Germany', 'Greece', 'Hungary', 'India', 'Indonesia', 'Ireland',
  'Israel', 'Italy', 'Japan', 'Kenya', 'Malaysia', 'Mexico', 'Morocco', 'Netherlands', 'New Zealand', 'Nigeria',
  'Norway', 'Peru', 'Philippines', 'Poland', 'Portugal', 'Romania', 'Saudi Arabia', 'Singapore', 'South Africa', 'South Korea',
  'Spain', 'Sweden', 'Switzerland', 'Taiwan', 'Thailand', 'Turkey', 'Ukraine', 'United Arab Emirates', 'United Kingdom', 'United States',
  'Uruguay', 'Vietnam', 'Croatia', 'Slovakia', 'Slovenia', 'Estonia', 'Latvia', 'Lithuania', 'Iceland', 'Luxembourg',
];
export const usage = (i: number, q: number) => 1000 + ((i * 7919 + q * 104729) % 9000);

async function main() {
  const doc = await PDFDocument.create();
  doc.setTitle('Acme Cloud 2025 Pricing and Usage Report');
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  let page: PDFPage = doc.addPage([612, 792]);
  let y = 740;
  let pageNo = 1;
  const newPage = () => {
    page.drawText(String(pageNo), { x: 300, y: 30, size: 9, font }); // page number footer (parser drops it)
    page = doc.addPage([612, 792]);
    pageNo++;
    y = 740;
  };
  const ensure = (h: number) => {
    if (y - h < 60) newPage();
  };
  const heading = (t: string) => {
    ensure(40);
    page.drawText(t, { x: 50, y, size: 16, font: bold });
    y -= 28;
  };
  const para = (t: string, f: PDFFont = font) => {
    let line = '';
    for (const w of t.split(' ')) {
      if ((line + ' ' + w).length > 92) {
        ensure(14);
        page.drawText(line.trim(), { x: 50, y, size: 10.5, font: f });
        y -= 14;
        line = '';
      }
      line += ' ' + w;
    }
    ensure(14);
    page.drawText(line.trim(), { x: 50, y, size: 10.5, font: f });
    y -= 24;
  };
  const table = (rows: string[][], colX: number[]) => {
    for (const [r, row] of rows.entries()) {
      ensure(16);
      row.forEach((cell, i) => page.drawText(cell, { x: colX[i]!, y, size: 10, font: r === 0 ? bold : font }));
      y -= 15;
    }
    y -= 14;
  };

  // Page 1
  heading('Acme Cloud - 2025 Pricing and Usage Report');
  para('This report summarises Acme Cloud list prices, regional usage and volume discounts for the 2025 financial year. All prices are in US dollars and exclude sales tax.');
  heading('1. Plan pricing');
  table(
    [
      ['Plan', 'Monthly price', 'Annual price', 'Storage', 'Support'],
      ['Starter', '$12', '$120', '50 GB', 'Email'],
      ['Team', '$49', '$490', '500 GB', 'Email and chat'],
      ['Business', '$129', '$1,290', '2 TB', '24/7 phone'],
      ['Enterprise', 'Custom', 'Custom', 'Unlimited', 'Dedicated manager'],
    ],
    [50, 150, 250, 350, 440],
  );
  para('Annual plans are billed upfront and include two months free compared with monthly billing. Plans can be upgraded at any time; downgrades take effect at the next renewal.');
  newPage();

  // Pages 2-3: long table across a page break
  heading('2. Regional usage (compute hours, thousands)');
  para('The table below lists compute usage per region and quarter. Totals are the sum of the four quarters.');
  table(
    [
      ['Region', 'Q1', 'Q2', 'Q3', 'Q4', 'Total'],
      ...REGIONS.map((r, i) => {
        const q = [1, 2, 3, 4].map((n) => usage(i, n));
        return [r, ...q.map(String), String(q.reduce((a, b) => a + b, 0))];
      }),
    ],
    [50, 210, 280, 350, 420, 490],
  );
  heading('3. Service level agreement');
  para('The uptime SLA is 99.9% for the Team plan and 99.95% for the Business plan. If monthly uptime falls below the SLA, customers receive a service credit of 10% of the monthly fee for each full 0.1% below the target, capped at 50% of the monthly fee. The Starter plan has no SLA.');
  newPage();

  // Page 4: no text layer (simulates a scanned page)
  page.drawRectangle({ x: 50, y: 200, width: 512, height: 500, borderWidth: 1 });
  newPage();

  // Page 5
  heading('4. Volume discounts');
  para('Discounts apply to the per-seat price of the Team and Business plans, based on the number of seats on the account.');
  table(
    [
      ['Seats', 'Discount'],
      ['1 to 9', '0%'],
      ['10 to 49', '5%'],
      ['50 to 199', '12%'],
      ['200 or more', '20%'],
    ],
    [50, 250],
  );
  para('Registered nonprofit organisations receive an additional 30% discount, which is applied after the volume discount. Discounts cannot be combined with promotional offers.');
  page.drawText(String(pageNo), { x: 300, y: 30, size: 9, font });

  await writeFile(out, await doc.save());
  console.log(`wrote ${out} (${pageNo} pages)`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) void main();
