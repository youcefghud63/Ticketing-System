import sharp from "sharp";
import { PDFCatalog, PDFDocument } from "pdf-lib";

const PNG = Buffer.from([137,80,78,71,13,10,26,10]);
const JPEG = Buffer.from([255,216,255]);
const PDF = Buffer.from("%PDF-");

async function validPdf(bytes:Buffer) {
  const text=bytes.toString("latin1");
  if(!/^%PDF-(?:1\.[0-7]|2\.0)(?:\r\n?|\n)/.test(text)) return false;
  const marker=/startxref\s+(\d+)\s+%%EOF[\x00\x09\x0a\x0c\x0d\x20]*$/.exec(text);
  if(!marker?.index) return false;
  const offset=Number(marker[1]);
  if(!Number.isSafeInteger(offset)||offset<8||offset>=marker.index) return false;

  const xref=text.slice(offset,Math.min(marker.index,offset+4096));
  const stream=/^\d+\s+\d+\s+obj\b/.test(xref) && /\/Type\s*\/XRef\b/.test(xref);
  if(!/^xref(?:\s|$)/.test(xref) && !stream) return false;
  const document=await PDFDocument.load(bytes,{throwOnInvalidObject:true,updateMetadata:false});
  const root=document.context.trailerInfo.Root;
  return root!==undefined && document.context.lookup(root) instanceof PDFCatalog && document.getPageCount()>0;
}

export async function attachmentMime(bytes:Buffer) {
  try {
    if(bytes.subarray(0,PDF.length).equals(PDF))
      return await validPdf(bytes) ? "application/pdf" : null;
    const format=bytes.subarray(0,PNG.length).equals(PNG)?"png":
      bytes.subarray(0,JPEG.length).equals(JPEG)?"jpeg":null;
    if(!format)return null;
    // Fully decode pixels. The pixel limit also bounds the decoded allocation.
    const image=sharp(bytes,{failOn:"warning",limitInputPixels:16_000_000});
    const metadata=await image.metadata();
    if(metadata.format!==format) return null;
    await image.stats();
    return format==="png"?"image/png":"image/jpeg";
  } catch {
    return null;
  }
}

export function attachmentName(original:string, mime:string) {
  const extension=mime==="application/pdf"?"pdf":mime==="image/png"?"png":mime==="image/jpeg"?"jpg":"bin";
  const basename=original.normalize("NFKC").split(/[\\/]/).pop()??"";
  const stem=basename.replace(/\.[^.]*$/u,"")
    .replace(/[^\p{L}\p{N} ._-]/gu,"_")
    .replace(/^[ .]+|[ .]+$/gu,"");
  let safe="";
  for(const char of stem){
    if(Buffer.byteLength(safe+char)>150)break;
    safe+=char;
  }
  safe=safe.replace(/[ .]+$/u,"");
  const reserved=/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i;
  return (safe&&!reserved.test(safe)?safe:"attachment")+"."+extension;
}
