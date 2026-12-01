import { useState } from 'react';
import { getFontEmbedCSS, toCanvas } from 'html-to-image';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

type DownloadsApi = { save: (req: { filename: string; data: Uint8Array | Blob }) => Promise<{ status: string }> };
type ClaudeHost = { use?: (name: string) => Promise<unknown> };

// US Letter, portrait, in PDF points.
const PAGE_W = 612;
const PAGE_H = 792;
const MARGIN = 36;
const HEADER_H = 22;
const FOOTER_H = 18;
const CONTENT_W = PAGE_W - MARGIN * 2;
const CONTENT_TOP = PAGE_H - MARGIN - HEADER_H;
const CONTENT_BOTTOM = MARGIN + FOOTER_H;
const GAP = 10;

const containsPlatformBranding = (node: HTMLElement) => {
  const ownText = Array.from(node.childNodes)
    .filter((child) => child.nodeType === Node.TEXT_NODE)
    .map((child) => child.textContent ?? '')
    .join(' ');
  return /\breplit\b/i.test(ownText);
};

const skip = (node: Node) => !(node instanceof HTMLElement && (
  node.dataset.reportExclude !== undefined || containsPlatformBranding(node)
));

const reportText = (value: string) => value.replace(/\breplit\b/gi, '').replace(/\s+/g, ' ').trim();

async function capture(el: HTMLElement, fontEmbedCSS: string | undefined) {
  // Margins on the captured element would shift its content and clip the bottom, so zero them.
  const opts = { pixelRatio: 2, backgroundColor: '#ffffff', filter: skip, cacheBust: false, style: { margin: '0' } };
  try {
    return await toCanvas(el, fontEmbedCSS !== undefined ? { ...opts, fontEmbedCSS } : opts);
  } catch {
    return await toCanvas(el, { ...opts, skipFonts: true });
  }
}

function canvasSlice(src: HTMLCanvasElement, y: number, h: number) {
  const out = document.createElement('canvas');
  out.width = src.width;
  out.height = h;
  out.getContext('2d')!.drawImage(src, 0, y, src.width, h, 0, 0, src.width, h);
  return out;
}

const pngBytes = (c: HTMLCanvasElement) => new Promise<Uint8Array>((resolve, reject) => {
  c.toBlob((blob) => (blob ? blob.arrayBuffer().then((b) => resolve(new Uint8Array(b)), reject) : reject(new Error('Canvas export failed'))), 'image/png');
});

/** Renders each section of the page into a paginated PDF, keeping sections whole where they fit. */
async function buildReportPdf(provenance: string, ticker?: string) {
  // Collapsed sections (such as the backtest's detailed tables) are opened for the report and closed again after.
  const closed = Array.from(document.querySelectorAll('main details:not([open])')) as HTMLDetailsElement[];
  const viewport = document.querySelector('meta[name="viewport"]') as HTMLMetaElement | null;
  const viewportContent = viewport?.content;
  closed.forEach((d) => { d.open = true; });
  // Phone-sized viewport media queries stack the dashboard into many narrow, tall PDF pages.
  // Render the report with desktop breakpoints even when the download starts on a phone.
  if (viewport) viewport.content = 'width=1280, initial-scale=1.0';
  const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  await frame();
  await frame();
  await new Promise((r) => requestAnimationFrame(() => r(null)));
  try {
    return await buildOpenReportPdf(provenance, ticker);
  } finally {
    closed.forEach((d) => { d.open = false; });
    if (viewport && viewportContent != null) viewport.content = viewportContent;
    await frame();
  }
}

async function buildOpenReportPdf(provenance: string, ticker?: string) {
  const main = document.querySelector('main');
  if (!main) throw new Error('Nothing to export');
  const mainRect = main.getBoundingClientRect();
  const styles = getComputedStyle(main);
  const contentLeft = mainRect.left + parseFloat(styles.paddingLeft);
  const contentWidth = mainRect.width - parseFloat(styles.paddingLeft) - parseFloat(styles.paddingRight);
  const ratio = CONTENT_W / contentWidth; // PDF points per CSS pixel
  const pageRoom = CONTENT_TOP - CONTENT_BOTTOM;

  const visible = (el: Element): el is HTMLElement => el instanceof HTMLElement && skip(el) && el.offsetHeight > 0;
  // Children that stack top-to-bottom can be placed one by one; side-by-side layouts cannot.
  const stacksVertically = (kids: HTMLElement[]) => kids.length > 1 && kids.every((k, i) => i === 0 || k.getBoundingClientRect().top >= kids[i - 1].getBoundingClientRect().bottom - 1);
  // Split sections taller than a page into their stacked parts so page breaks fall between parts.
  const collect = (el: HTMLElement): HTMLElement[] => {
    // Also split tall-but-page-sized sections. Otherwise one section can leave half a page unused
    // simply because it does not fit in the remaining space, pushing the next heading down.
    if (el.offsetHeight * ratio <= pageRoom * 0.65) return [el];
    const kids = Array.from(el.children).filter(visible);
    return stacksVertically(kids) ? kids.flatMap(collect) : [el];
  };
  const blocks = Array.from(main.children).filter(visible).flatMap(collect);

  let fontEmbedCSS: string | undefined;
  try {
    fontEmbedCSS = await getFontEmbedCSS(main);
  } catch {
    fontEmbedCSS = undefined;
  }

  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const stamp = new Date().toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  const backtest = (document.querySelector('[data-testid=view-backtest]') as HTMLElement | null)?.offsetHeight;
  const title = backtest ? 'Backtest report' : `Valuation report${ticker ? ` · ${ticker}` : ''}`;
  pdf.setTitle(title);
  pdf.setAuthor('Hidden Decimal');
  pdf.setCreator('Hidden Decimal');
  pdf.setProducer('Hidden Decimal');
  pdf.setCreationDate(new Date());

  let page = pdf.addPage([PAGE_W, PAGE_H]);
  let cursor = CONTENT_TOP;
  const newPage = () => {
    page = pdf.addPage([PAGE_W, PAGE_H]);
    cursor = CONTENT_TOP;
  };

  for (const el of blocks) {
    const canvas = await capture(el, fontEmbedCSS);
    const rect = el.getBoundingClientRect();
    const drawW = rect.width * ratio;
    const x = MARGIN + (rect.left - contentLeft) * ratio;
    const scale = drawW / canvas.width; // points per canvas pixel
    let remaining = canvas.height;
    let offset = 0;
    const fullH = canvas.height * scale;
    // A section slightly too tall for the space left is shrunk a little (centred) instead of leaving a blank page.
    const roomNow = cursor - CONTENT_BOTTOM;
    if (fullH > roomNow && fullH * 0.8 <= roomNow) {
      const f = roomNow / fullH;
      const img = await pdf.embedPng(await pngBytes(canvas));
      page.drawImage(img, { x: x + (drawW * (1 - f)) / 2, y: cursor - roomNow, width: drawW * f, height: roomNow });
      cursor -= roomNow + GAP;
      continue;
    }
    // Start a section on a fresh page if it would fit there but not here.
    if (fullH <= CONTENT_TOP - CONTENT_BOTTOM && fullH > cursor - CONTENT_BOTTOM) newPage();
    while (remaining > 0) {
      const room = cursor - CONTENT_BOTTOM;
      if (room < 60) {
        newPage();
        continue;
      }
      const slicePx = Math.min(remaining, Math.floor(room / scale));
      const piece = slicePx === canvas.height ? canvas : canvasSlice(canvas, offset, slicePx);
      const img = await pdf.embedPng(await pngBytes(piece));
      const h = slicePx * scale;
      page.drawImage(img, { x, y: cursor - h, width: drawW, height: h });
      cursor -= h + GAP;
      offset += slicePx;
      remaining -= slicePx;
      if (remaining > 0) newPage();
    }
  }

  const pages = pdf.getPages();
  const grey = rgb(0.42, 0.45, 0.5);
  pages.forEach((p, i) => {
    p.drawText(title, { x: MARGIN, y: PAGE_H - MARGIN - 10, size: 9, font: bold, color: rgb(0.1, 0.13, 0.2) });
    const right = `Generated ${stamp}`;
    p.drawText(right, { x: PAGE_W - MARGIN - font.widthOfTextAtSize(right, 8), y: PAGE_H - MARGIN - 10, size: 8, font, color: grey });
    p.drawLine({ start: { x: MARGIN, y: PAGE_H - MARGIN - 16 }, end: { x: PAGE_W - MARGIN, y: PAGE_H - MARGIN - 16 }, thickness: 0.5, color: rgb(0.85, 0.87, 0.9) });
    p.drawText(reportText(provenance), { x: MARGIN, y: MARGIN, size: 7.5, font, color: grey });
    const num = `Page ${i + 1} of ${pages.length}`;
    p.drawText(num, { x: PAGE_W - MARGIN - font.widthOfTextAtSize(num, 7.5), y: MARGIN, size: 7.5, font, color: grey });
  });

  return pdf.save();
}

function reportFilename(ticker?: string) {
  const date = new Date().toISOString().slice(0, 10);
  return `valuation-report${ticker ? `-${ticker}` : ''}-${date}.pdf`;
}

// Version 5.20: waitingFor holds the button while the page is still filling in (filings, peers, price history and
// the Treasury curve load separately). Two reports were saved mid-load with the default beta and risk-free rate.
export default function ReportDownloadButton({ ticker, provenance, waitingFor = null }: { ticker?: string; provenance: string; waitingFor?: string | null }) {
  const [status, setStatus] = useState<'idle' | 'working' | 'saved' | 'declined' | 'error'>('idle');

  const download = async () => {
    setStatus('working');
    try {
      const bytes = await buildReportPdf(provenance, ticker);
      const filename = reportFilename(ticker);
      const host = (window as unknown as { claude?: ClaudeHost }).claude;
      const downloads = host?.use ? ((await host.use('downloads')) as DownloadsApi | null) : null;
      if (downloads) {
        await downloads.save({ filename, data: bytes });
      } else {
        const url = URL.createObjectURL(new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], { type: 'application/pdf' }));
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      setStatus('saved');
    } catch (err) {
      const code = (err as { code?: string })?.code;
      setStatus(code === 'declined' ? 'declined' : 'error');
    }
    setTimeout(() => setStatus('idle'), 3000);
  };

  const label = waitingFor && status === 'idle' ? waitingFor : { idle: 'Download PDF', working: 'Building PDF…', saved: 'PDF ready', declined: 'Download cancelled', error: 'PDF unavailable here' }[status];

  return (
    <button
      type="button"
      data-report-exclude
      onClick={download}
      disabled={status === 'working' || !!waitingFor}
      aria-label={label}
      title={waitingFor ?? undefined}
      className="flex h-9 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-md border border-[hsl(var(--card-border))] bg-[hsl(var(--card))] px-3 text-sm font-semibold text-[hsl(var(--foreground))] transition-colors hover:border-[hsl(var(--primary))] disabled:opacity-60"
    >
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3v12" /><path d="M7 10l5 5 5-5" /><path d="M5 21h14" /></svg>
      <span className="hidden sm:inline">{label}</span>
    </button>
  );
}
