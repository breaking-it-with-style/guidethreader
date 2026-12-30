// Sorts out old and new versions of the same instruction in a file.
import { normalize } from '../base/contracts.mjs';

const replacement=/^replace\s+["“]([^"”]+)["”]\s+with\s+["“]([^"”]+)["”]\s*[.!]?$/iu;
const stamp=/^\[(\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2})?Z)?)\]\s*/u;

export function instructionHistory(entries){
  const active=new Map(), prepared=new Map();
  for(const row of entries.filter(entry=>entry.type==='instruction')){
    const date=row.label.match(stamp);
    const raw=date?row.label.slice(date[0].length):row.label;
    const pair=row.kind==='correction'?raw.match(replacement):null;
    const entry={...row,recordedLabel:row.label,label:raw,recordedAt:date?.[1]??null,
      replaces:null,supersededBy:null,unresolved:false};
    if(pair){
      const old=active.get(normalize(pair[1]))??[];
      entry.label=pair[2];
      if(old.length===1){
        const target=old[0];
        target.supersededBy=entry.index;
        entry.replaces=target.index;
        active.delete(normalize(pair[1]));
      }else entry.unresolved=true;
    }
    if(!entry.unresolved){
      const key=normalize(entry.label);
      active.set(key,[...(active.get(key)??[]),entry]);
    }
    prepared.set(entry.index,entry);
  }
  return prepared;
}

export function attachmentLinks(parsed){
  const records=new Map();
  const add=(value,locator)=>{
    if(typeof value!=='string'||value.length>2000)return;
    let url;
    try{url=new URL(value);}catch{return;}
    if(url.protocol!=='https:'||url.username||url.password)return;
    const row=records.get(url.href)??{url:url.href,locators:[]};
    if(!row.locators.includes(locator))row.locators.push(locator);
    records.set(url.href,row);
  };
  for(const value of parsed.links??[])add(value,'Document link');
  for(const unit of parsed.units){
    for(const value of unit.links??[])add(value,unit.label);
    for(const [offset,content] of unit.text.split('\n').entries()){
      for(const match of content.matchAll(/https:\/\/[^\s<>()\[\]"'\x60]+/giu))
        add(match[0].replace(/[.,;:!?]+$/u,''),unit.line?'Line '+(unit.line+offset):unit.label);
    }
  }
  return [...records.values()];
}

export function reconcileAttachment(native,parts){
  const notes=new Map();
  for(const part of parts.filter(row=>row.status==='reviewed')){
    for(const note of part.notes??[]){
      const key=normalize(note.text);
      const entry=notes.get(key)??{text:note.text,sources:[]};
      entry.sources.push({part:part.id,label:part.label,configuration:part.configuration??null,citations:note.citations});
      notes.set(key,entry);
    }
  }
  return {...native,notes:[...notes.values()]};
}
