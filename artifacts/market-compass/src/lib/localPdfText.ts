import {hasNativeOcr,recognizeNativePng} from './nativeOcr.ts';
import {bankStatementDate} from './bankStatementParser.ts';
import {layoutStandardBankPdfLines} from './standardBankPdfLayout.ts';
/**
 * Bounded, device-only extraction of selectable text from a PDF.
 *
 * The original PDF and temporary password are never persisted or uploaded.
 * PDF.js and its worker are bundled with the PWA (no external CDN).
 * JavaScript cannot guarantee immediate erasure of immutable password strings
 * from browser-managed memory; we drop references after each attempt instead.
 */
// Browser PDF.js currently materialises the source in memory. This is a
// device-safety ceiling, not a business/document-page limit.
export const MAX_LOCAL_PDF_BYTES = 64*1024*1024;
/** Rebuild selectable text lines without saving PDF coordinates or raw bytes. */
export function layoutSelectablePdfLines(items:ReadonlyArray<unknown>):string[]{
  const fragments:{text:string;x:number;y:number;order:number;end:boolean}[]=[];
  for(let i=0;i<items.length;i++){
    const item=items[i];
    if(!item||typeof item!=='object'||!('str' in item)||
       typeof item.str!=='string')continue;
    const content=item.str.replace(/[\r\n\t]+/g,' ').trim();
    if(!content)continue;
    const matrix='transform' in item?item.transform:null;
    const valid=Array.isArray(matrix)&&matrix.length>=6&&
      Number.isFinite(matrix[4])&&Number.isFinite(matrix[5]);
    fragments.push({text:content,x:valid?Number(matrix[4]):NaN,
      y:valid?Number(matrix[5]):NaN,order:i,
      end:'hasEOL' in item&&item.hasEOL===true});
  }
  if(fragments.length===0)return [];
  if(fragments.every(x=>Number.isFinite(x.x)&&Number.isFinite(x.y))){
    const rows:{y:number;parts:typeof fragments}[]=[];
    // Coordinates are in PDF points. +/-2.5 accommodates glyph baselines.
    for(const frag of fragments){
      const row=rows.find(r=>Math.abs(r.y-frag.y)<=2.5);
      if(row)row.parts.push(frag);
      else rows.push({y:frag.y,parts:[frag]});
    }
    rows.sort((a,b)=>b.y-a.y);
    return rows.map(row=>row.parts.sort((a,b)=>a.x-b.x).map(p=>p.text).join(' '))
      .map(x=>x.replace(/\s+/g,' ').trim()).filter(Boolean);
  }
  const out:string[]=[];let current='';
  for(const frag of fragments){
    current+=(current?' ':'')+frag.text;
    if(frag.end){out.push(current);current='';}
  }
  if(current)out.push(current);
  return out;
}
export const MAX_LOCAL_PDF_PAGES = Number.POSITIVE_INFINITY;
export const MAX_LOCAL_PDF_TEXT_CHARS = 2_000_000;
export type PdfProgress={page:number;total:number;stage:'reading'|'extracting'};
export type PdfReadOptions={signal?:AbortSignal;onProgress?:(progress:PdfProgress)=>void;onOcrPage?:(page:number)=>void};

export async function extractLocalPdfText(file: File, temporaryPassword = '',options:PdfReadOptions={}): Promise<string> {
  if (!(file instanceof File) || !/\.pdf$/i.test(file.name)) {
    throw Error('Select a PDF document from iPhone Files.');
  }
  if (!file.size || file.size > MAX_LOCAL_PDF_BYTES) {
    throw Error('This PDF exceeds the 64 MB on-device memory safety limit. Use a local desktop parser or split the export; nothing was saved.');
  }

  // Lazy-load the matching parser and worker from this PWA, not a public CDN.
  const [pdfjs, worker] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;

  if(options.signal?.aborted)throw Error('PDF processing cancelled; nothing was saved.');
  options.onProgress?.({page:0,total:0,stage:'reading'});
  const bytes = new Uint8Array(await file.arrayBuffer());
  let task: ReturnType<typeof pdfjs.getDocument> | undefined;
  try {
    options.signal?.throwIfAborted();
    if (bytes.byteLength > MAX_LOCAL_PDF_BYTES) throw Error('PDF exceeds the 64 MB on-device memory safety limit.');
    task = pdfjs.getDocument({
      data: bytes,
      password: temporaryPassword || undefined,
      useSystemFonts: false,
    });
    const pdf = await task.promise;
    if (pdf.numPages < 1) throw Error('The PDF contains no pages. Nothing was saved.');
    const lines: string[] = [];
    let length = 0;
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      if(options.signal?.aborted)throw Error('PDF processing cancelled; nothing was saved.');
      options.onProgress?.({page:pageNumber,total:pdf.numPages,stage:'extracting'});
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      // PDF text order is not always reading order. Reconstruct line positions
      // from transform x/y so "R 3 543,36" stays beside its source label.
      // Keep explicit EOL fallback for PDFs without usable coordinates.
      const genericLines=layoutSelectablePdfLines(content.items);
      if (genericLines.length === 0) {
        if(!hasNativeOcr())throw Error(`The PDF contains no selectable text on page ${pageNumber} of ${pdf.numPages}. Use offline OCR for scanned pages or export CSV/TXT. Nothing was saved.`);
        // Rasterize just the current blank-text page. No raw PDF leaves the
        // WebView; native OCR receives a bounded PNG through local IPC.
        const base=page.getViewport({scale:1});
        const scale=Math.min(2,Math.sqrt(2_800_000/(base.width*base.height)),4000/Math.max(base.width,base.height));
        if(!Number.isFinite(scale)||scale<=0)throw Error('PDF contains an invalid page size.');
        const viewport=page.getViewport({scale}),canvas=document.createElement('canvas');
        canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
        const context=canvas.getContext('2d',{alpha:false});if(!context)throw Error('PDF contains a page that cannot be rasterized.');
        try{
          const render=page.render({canvas,canvasContext:context,viewport});
          const cancel=()=>render.cancel();options.signal?.addEventListener('abort',cancel,{once:true});
          try{await render.promise;}finally{options.signal?.removeEventListener('abort',cancel);}
          options.signal?.throwIfAborted();
          const png=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error('PDF contains a page that cannot be rasterized.')),'image/png'));
          const text=await recognizeNativePng(png,options.signal);
          genericLines.push(...text.split(/\\r?\\n/).map(line=>line.trim()).filter(Boolean));
          if(!genericLines.length)throw Error('PDF contains unreadable OCR text.');
          options.onOcrPage?.(pageNumber);
        }finally{canvas.width=0;canvas.height=0;}
      }
      // Where a native five-column statement table is present, preserve the
      // actual Payments/Deposits positions using PDF geometry. Keep only
      // institution/header context and available-balance notes from the generic
      // text to avoid treating the same row as two transactions.
      const tableLines=content.items.length?layoutStandardBankPdfLines(content.items):null;
      const pageLines=tableLines?[
        ...genericLines.filter(line=>{
          const date=bankStatementDate(line);
          return /\b(?:standard bank|three.month statement|3.month statement|available balance)\b/i.test(line) &&
          !(date && line.trimStart().startsWith(date.matched));
        }).slice(0,12),
        ...tableLines
      ]:genericLines;
      for(const line of pageLines){
        length+=line.length+1;
        if(length>MAX_LOCAL_PDF_TEXT_CHARS)
          throw Error('PDF contains too much extractable text. Select fewer pages.');
        lines.push(line);
      }
      page.cleanup();
      // Yield between pages so Safari can repaint the progress dialog.
      if(pageNumber%2===0)await new Promise<void>(resolve=>setTimeout(resolve,0));
      if (length > MAX_LOCAL_PDF_TEXT_CHARS) {
        throw Error('PDF contains too much extractable text. Select fewer pages.');
      }
    }
    options.signal?.throwIfAborted();
    return lines.join('\n').trim();
  } catch (error) {
    if (options.signal?.aborted) throw Error('PDF processing cancelled; nothing was saved.');
    if (error instanceof Error && error.name === 'PasswordException') {
      throw Error('This PDF requires a password or the temporary password was incorrect. Enter the PDF password and choose the file again. Nothing was saved.');
    }
    // Do not expose parser stack traces, document contents or a password.
    if (error instanceof Error && /^(PDF must|PDF contains|PDF exceeds|This PDF has|This PDF exceeds|PDF processing cancelled|The PDF contains)/.test(error.message)) {
      throw error;
    }
    throw Error('The PDF could not be read privately. Try a smaller, text-based PDF or export CSV/TXT; nothing was saved.');
  } finally {
    if (task) {
      try { await task.destroy(); } catch { /* PDF worker cleanup is best effort. */ }
    }
    // PDF.js may transfer its buffer to a worker; wipe if still accessible.
    if (bytes.byteLength) bytes.fill(0);
  }
}
