#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import sharp from 'sharp';
import { createHash } from 'node:crypto';

const downloads = path.join(process.env.USERPROFILE, 'Downloads');
const input = path.join(downloads, 'finishline-shoes-2026-12-23.csv');
const imagesDir = path.join(downloads, 'finishline-images');
const outDir = path.resolve('data', 'finishline-cleaned');
const outFile = path.join(outDir, 'finishline-shoes-ghs.xlsx');
const rate = 11.95;
const rateDate = '2026-12-23';
const source = 'https://exrates.amao-wama.org/daily-rates?end=2026-12-23&format=pdf&start=2026-12-23';
const slug = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'product';
const raw = fs.readFileSync(input, 'utf8').replace(/^\uFEFF/, '');
const [head, ...lines] = raw.trim().split(/\r?\n/);
function parseCsvLine(line) {
  const cells = []; let cell = ''; let quote = false;
  for (let i=0; i<line.length; i++) { const c=line[i]; if (c==='"' && line[i+1]==='"' && quote) { cell+='"'; i++; } else if(c==='"') quote=!quote; else if(c===',' && !quote) { cells.push(cell); cell=''; } else cell+=c; }
  cells.push(cell); return cells;
}
const headers = parseCsvLine(head);
const records = lines.map(line => Object.fromEntries(headers.map((h,i)=>[h,parseCsvLine(line)[i]||''])));
const imageNames = fs.readdirSync(imagesDir);
const stemToImage = new Map(imageNames.map(n=>[path.parse(n).name.toLowerCase(),path.join(imagesDir,n)]));
const brands = ['The North Face','New Balance','Under Armour','Timberland','Birkenstock','Hoodrich','Skechers','Saucony','Converse','Lacoste','Clarks','Reebok','Salomon','Brooks','K-Swiss','HOKA','ASICS','Off-White','Lorenzo Gatto','Nike','adidas','Puma','Vans','Crocs','YEEZY','Jordan','On'];
function brandOf(name) {
  const n=name.toLowerCase();
  for(const b of brands) if(new RegExp(`(^|[^a-z])${b.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}([^a-z]|$)`).test(n)) return b;
  return 'Review';
}
function money(v) { const n=Number(v); return Number.isFinite(n)&&n>0?n:null; }
function styleFrom(url) { try { const u=new URL(url); const m=u.pathname.match(/\/s\/finishline\/([^/?]+)/i); if(m) return m[1].replace(/\.(?:jpg|jpeg|png|webp|avif)$/i,''); } catch {} return ''; }
function normalizeName(s) { return s.replace(/[’]/g,"'").replace(/^(Men's|Women's|Boys'|Girls'|Unisex)\s+/i,'').replace(/\s+/g,' ').trim(); }
const products=[];
for(const r of records) {
  if(!r.Name || !/[a-z]/i.test(r.Name) || r.Name.toLowerCase()==='https' || !money(r['Sale Price'])) continue;
  const expected=path.parse((r['Local Image Files']||'').split(/[\\/]/).pop()||'').name.toLowerCase();
  const img=stemToImage.get(expected) || imageNames.map(n=>path.join(imagesDir,n)).find(p=>path.parse(p).name.toLowerCase().startsWith(expected.replace(/-\d+$/,'')));
  const title=r.Name.replace(/[’]/g,"'");
  const audience=(title.match(/^(Men's|Women's|Boys'|Girls'|Unisex)\b/i)||[])[1]||'';
  const usdSale=money(r['Sale Price']); const usdOriginal=money(r['Original Price'])||usdSale;
  products.push({name:normalizeName(r.Name),brand:brandOf(r.Name),audience,style:styleFrom(r['Image URLs'])||r['Style/SKU'],usdSale,usdOriginal,ghsSale:Math.round(usdSale*rate*100)/100,ghsOriginal:Math.round(usdOriginal*rate*100)/100,image:img||'',imageUrl:r['Image URLs'],sizes:r.Sizes,color:r.Color,syntheticUrl:r['Product URL'],description:r.Description});
}
products.sort((a,b)=>a.brand.localeCompare(b.brand)||a.name.localeCompare(b.name));
fs.mkdirSync(outDir,{recursive:true});
const wb=new ExcelJS.Workbook(); wb.creator='Sneakwise'; wb.created=new Date();
const ws=wb.addWorksheet('Finish Line Catalog',{views:[{state:'frozen',ySplit:1}]});
ws.columns=[{header:'Preview',key:'preview',width:16},{header:'Product',key:'name',width:42},{header:'Brand',key:'brand',width:19},{header:'Audience',key:'audience',width:13},{header:'Style / SKU',key:'style',width:20},{header:'Sale (USD)',key:'usdSale',width:14},{header:'Regular (USD)',key:'usdOriginal',width:15},{header:'Sale (GHS)',key:'ghsSale',width:15},{header:'Regular (GHS)',key:'ghsOriginal',width:16},{header:'Local image path',key:'image',width:76},{header:'Sizes',key:'sizes',width:25},{header:'Color',key:'color',width:22}];
ws.getRow(1).height=26; ws.getRow(1).font={bold:true,color:{argb:'FFFFFFFF'}}; ws.getRow(1).fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF17365D'}}; ws.autoFilter={from:'A1',to:'L1'};
const embed=[];
for(let i=0;i<products.length;i++) { const p=products[i], row=ws.addRow({...p,image:p.image}); row.height=58; row.alignment={vertical:'middle',wrapText:true}; for(const k of ['usdSale','usdOriginal']) row.getCell(k).numFmt='"$"#,##0.00'; for(const k of ['ghsSale','ghsOriginal']) row.getCell(k).numFmt='"GH₵"#,##0.00'; if(p.image) { row.getCell('image').font={color:{argb:'FF0563C1'},underline:true}; row.getCell('image').value={text:p.image,hyperlink:'file:///'+p.image.replace(/\\/g,'/')}; if(/\.(jpg|jpeg|png|gif)$/i.test(p.image)) embed.push({i,path:p.image}); else { const dest=path.join(outDir,`preview-${i+1}.jpg`); await sharp(p.image).resize(160,160,{fit:'inside'}).jpeg({quality:78}).toFile(dest); embed.push({i,path:dest}); } } }
for(const {i,path:p} of embed) { try { const id=wb.addImage({filename:p,extension:'jpeg'}); ws.addImage(id,{tl:{col:0.15,row:i+1.12},ext:{width:62,height:52},editAs:'oneCell'}); } catch {} }
const importSheet=wb.addWorksheet('Import');
importSheet.columns=[{header:'Style Code',key:'styleCode',width:22},{header:'Product Name',key:'name',width:42},{header:'Brand',key:'brand',width:20},{header:'Category',key:'category',width:16},{header:'Colorway',key:'colorway',width:22},{header:'Sizes (comma-separated)',key:'sizes',width:28},{header:'Selling Price (GHS)',key:'price',width:20},{header:'Cost (GHS)',key:'cost',width:14},{header:'Image URL (optional)',key:'imageUrl',width:42}];
importSheet.getRow(1).height=26; importSheet.getRow(1).font={bold:true,color:{argb:'FFFFFFFF'}}; importSheet.getRow(1).fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF17634A'}}; importSheet.autoFilter={from:'A1',to:'I1'}; importSheet.views=[{state:'frozen',ySplit:1}];
const importRows=[];
for(const p of products) {
  const [assetStyle,...colorParts]=String(p.style||'').split('_');
  const nameTag=createHash('sha1').update(p.name.toLowerCase()).digest('hex').slice(0,6);
  const styleCode=`${assetStyle||'STYLE'}-${slug(p.name).slice(0,18)}-${nameTag}`;
  const colorway=colorParts.length?colorParts.join('_'):'Standard';
  const r=importSheet.addRow({styleCode:styleCode||p.name,name:p.name,brand:p.brand==='Review'?'':p.brand,category:/slide|sandal/i.test(p.name)?'slides':'shoes',colorway,sizes:'',price:p.ghsSale,cost:'',imageUrl:''}); r.height=58; r.alignment={vertical:'middle',wrapText:true};
  const preview=embed.find(e=>e.i===products.indexOf(p));
  if(preview) importRows.push({row:r.number,path:preview.path});
}
for(const entry of importRows) { try { const id=wb.addImage({filename:entry.path,extension:'jpeg'}); importSheet.addImage(id,{tl:{col:8.15,row:entry.row-0.88},ext:{width:62,height:52},editAs:'oneCell'}); } catch {} }
const audit=wb.addWorksheet('Read me & audit');
audit.columns=[{header:'Item',key:'item',width:35},{header:'Finding / method',key:'detail',width:110}];
const summary=[['Source file',input],['Products retained',products.length],['Import sheet','Use one row per colourway. Rows with the same Style Code are grouped into one style; comma-separated sizes create size variants. Blank sizes create a no-size catalog item. Opening stock is always zero.'],['Rows removed','4 unusable records: one non-product recent-releases banner and three rows with price text in place of a product name.'],['Image path repair',`${products.filter(p=>p.image).length} matched to actual filenames/extensions in ${imagesDir}; missing ${products.filter(p=>!p.image).length}. The Import sheet embeds previews so the importer can save them with the product.`],['Original URL limitation','All source Product URL values use the exporter-generated /plp-export/ fallback and are not real product detail URLs.'],['Brand cleanup','Brand inferred from product title; unmatched titles marked Review for manual confirmation.'],['Style/SKU cleanup','Extracted asset identifier from Finish Line image URL when present; import sheet groups color codes under the shared style code.'],['Currency rate',`1 USD = ${rate} GHS, reference rate dated ${rateDate}.`],['FX source',source],['Price note','Converted prices are a starting point, rounded to 2 decimals; they exclude shipping, duties, taxes, payment fees, and retail markup. Review Selling Price (GHS) before import.']];
audit.addRows(summary.map(([item,detail])=>({item,detail}))); audit.getRow(1).font={bold:true,color:{argb:'FFFFFFFF'}}; audit.getRow(1).fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF17365D'}}; audit.eachRow((r,n)=>{if(n>1){r.alignment={vertical:'top',wrapText:true};r.height=34;}});
await wb.xlsx.writeFile(outFile);
console.log(JSON.stringify({outFile,products:products.length,withImages:products.filter(p=>p.image).length,missingImages:products.filter(p=>!p.image).length,brands:Object.fromEntries([...new Set(products.map(p=>p.brand))].sort().map(b=>[b,products.filter(p=>p.brand===b).length])),rate},null,2));
