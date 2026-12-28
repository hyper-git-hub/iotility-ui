import { Asset } from './at.model';

const escape = (value: string) => value.replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]!);

/**
 * Opens a print sheet of asset labels (site, name, tag ID and serial) laid out for A4 label stock, to
 * stick beside the BLE or RFID tag so anyone can match the tag to the asset.
 * Returns false when the browser blocked the window, so the caller can say so.
 */
export function printLabels(assets: readonly Asset[], facility: string): boolean {
  const view = window.open('', '_blank', 'width=900,height=700');
  if (!view) return false;
  const labels = assets
    .map(
      (asset) => `<div class="label"><div class="org">${escape(facility)}</div><div class="name">${escape(asset.name)}</div><div class="code">${escape(asset.tagId)}</div><div class="tag">SN ${escape(asset.serial)}</div></div>`,
    )
    .join('');
  view.document.write(`<!doctype html><html><head><title>Asset labels</title><style>
    @page { size: A4; margin: 10mm; }
    body { font-family: system-ui, sans-serif; margin: 0; }
    .sheet { display: grid; grid-template-columns: repeat(3, 1fr); gap: 4mm; }
    .label { border: 1px dashed #bbb; border-radius: 2mm; padding: 3mm; break-inside: avoid; text-align: center; }
    .code { font: 600 14pt ui-monospace, monospace; letter-spacing: .06em; padding: 2mm 0; border-block: 0.3mm solid #222; }
    .org { font-size: 7pt; color: #666; text-transform: uppercase; letter-spacing: .04em; }
    .name { font-size: 10pt; font-weight: 600; margin: 1mm 0 2mm; }
    .tag { font: 8pt ui-monospace, monospace; margin-top: 1mm; }
  </style></head><body><div class="sheet">${labels}</div></body></html>`);
  view.document.close();
  view.focus();
  view.print();
  return true;
}
