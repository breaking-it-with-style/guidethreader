// Makes the list of pages for the page picker.
const clean=value=>typeof value==='string'?value.replace(/\s+/gu,' ').trim():'';
const key=value=>clean(value).toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu,'');

export function guidePages(documents){
  const parts=[],pages=[];
  let part=null,lastChapter;
  for(const row of documents??[]){
    const named=clean(row.area);
    const name=named||(part&&row.chapter===lastChapter?part.name:clean(row.chapter)||'Guide');
    lastChapter=row.chapter;
    if(!part||key(name)!==key(part.name)){
      part={number:parts.length+1,name,pages:[]};
      parts.push(part);
    }
    const label=clean(row.title).replace(/^(?:\d+(?:\.\d+)*\s*[—–:-]|\d+(?:\.\d+)+)\s+(?=\S)/u,'')||clean(row.title);
    const page={id:row.id,title:row.title,label,part:part.number,area:part.name,
      number:part.number+'.'+(part.pages.length+1),index:pages.length};
    part.pages.push(page);
    pages.push(page);
  }
  return {parts,pages};
}
