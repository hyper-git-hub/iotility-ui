import { Asset } from './at.model';

/** Code 39 patterns: 9 elements (bar, space, …), 1 = wide. Scannable by any handheld barcode reader. */
const CODE39: Readonly<Record<string, string>> = {
  '0': '000110100', '1': '100100001', '2': '001100001', '3': '101100000', '4': '000110001', '5': '100110000', '6': '001110000',
  '7': '000100101', '8': '100100100', '9': '001100100', A: '100001001', B: '001001001', C: '101001000', D: '000011001',
  E: '100011000', F: '001011000', G: '000001101', H: '100001100', I: '001001100', J: '000011100', K: '100000011',
  L: '001000011', M: '101000010', N: '000010011', O: '100010010', P: '001010010', Q: '000000111', R: '100000110',
  S: '001000110', T: '000010110', U: '110000001', V: '011000001', W: '111000000', X: '010010001', Y: '110010000',
  Z: '011010000', '-': '010000101', '.': '110000100', ' ': '011000100', '*': '010010100',
};

/** An SVG Code 39 barcode for the value; characters outside the set become '-'. */
export function code39Svg(value: string, height = 40): string {
  const text = `*${value.toUpperCase().replace(/[^0-9A-Z. -]/g, '-')}*`;
  const narrow = 1.4;
  const wide = narrow * 2.6;
  let x = 0;
  const bars: string[] = [];
  for (const char of text) {
    [...CODE39[char]].forEach((bit, index) => {
      const width = bit === '1' ? wide : narrow;
      if (index % 2 === 0) bars.push(`<rect x="${x.toFixed(2)}" y="0" width="${width.toFixed(2)}" height="${height}"/>`);
      x += width;
    });
    x += narrow;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${x.toFixed(2)} ${height}" width="${x.toFixed(2)}" height="${height}" fill="#000">${bars.join('')}</svg>`;
}

const escape = (value: string) => value.replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]!);

/**
 * Opens a print sheet of asset labels (name, tag, barcode, facility) laid out for A4 label stock.
 * Returns false when the browser blocked the window, so the caller can say so.
 */
export function printLabels(assets: readonly Asset[], facility: string): boolean {
  const view = window.open('', '_blank', 'width=900,height=700');
  if (!view) return false;
  const labels = assets
    .map(
      (asset) => `<div class="label"><div class="org">${escape(facility)}</div><div class="name">${escape(asset.name)}</div>${code39Svg(asset.tagId)}<div class="tag">${escape(asset.tagId)} · SN ${escape(asset.serial)}</div></div>`,
    )
    .join('');
  view.document.write(`<!doctype html><html><head><title>Asset labels</title><style>
    @page { size: A4; margin: 10mm; }
    body { font-family: system-ui, sans-serif; margin: 0; }
    .sheet { display: grid; grid-template-columns: repeat(3, 1fr); gap: 4mm; }
    .label { border: 1px dashed #bbb; border-radius: 2mm; padding: 3mm; break-inside: avoid; text-align: center; }
    .label svg { width: 100%; height: 14mm; }
    .org { font-size: 7pt; color: #666; text-transform: uppercase; letter-spacing: .04em; }
    .name { font-size: 10pt; font-weight: 600; margin: 1mm 0 2mm; }
    .tag { font: 8pt ui-monospace, monospace; margin-top: 1mm; }
  </style></head><body><div class="sheet">${labels}</div></body></html>`);
  view.document.close();
  view.focus();
  view.print();
  return true;
}
