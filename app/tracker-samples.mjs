// Reads the sample saves for that older try.
import { lstat, readFile, realpath } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { demand } from '../base/contracts.mjs';

const formats=new Set(['json','txt','csv','tsv','sav','bin','dat']);
const filename=/^[a-zA-Z0-9][a-zA-Z0-9_. -]{0,79}\.[a-zA-Z0-9]{2,4}$/u;
const reserved=/^(?:CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])(?:\.|$)/iu;
const utf8=new TextDecoder('utf-8',{fatal:true});

export function trackerSampleFormat(name){
  const format=typeof name==='string'&&extname(name).slice(1).toLowerCase();
  demand(typeof name==='string'&&name===basename(name)&&filename.test(name)&&!reserved.test(name)&&formats.has(format),
    'tracker_samples','Use a plain, unique sample filename ending in JSON, TXT, CSV, TSV, SAV, BIN or DAT.',409);
  return format;
}

export function decodeTrackerUpload(entry){
  demand(entry&&typeof entry.name==='string','tracker_samples','Choose a named sample copy.',409);
  trackerSampleFormat(entry.name);
  if(typeof entry.base64==='string'){
    demand(entry.base64.length<=8_000_000,'tracker_samples','The selected sample copies exceeded the review size.',409);
    const bytes=Buffer.from(entry.base64,'base64');
    demand(bytes.toString('base64')===entry.base64,'tracker_samples','A sample transfer was incomplete.',409);
    return {name:entry.name,bytes};
  }
  demand(typeof entry.body==='string'&&extname(entry.name).toLowerCase()==='.json',
    'tracker_samples','Confirm and upload the original sample copies.',409);
  return {name:entry.name,bytes:Buffer.from(entry.body,'utf8')};
}

function table(text,delimiter){
  const rows=[];
  let row=[],field='',quoted=false,closed=false;
  for(let i=0;i<text.length;i++){
    const char=text[i];
    if(quoted){
      if(char==='"'&&text[i+1]==='"'){field+='"';i++;}
      else if(char==='"'){quoted=false;closed=true;}
      else field+=char;
    }else if(char===delimiter||char==='\n'){
      row.push(field);field='';closed=false;
      if(char==='\n'){rows.push(row);row=[];}
    }else if(char==='"'&&!field&&!closed)quoted=true;
    else{
      if(closed||char==='"')throw Error('Malformed delimited sample');
      field+=char;
    }
  }
  if(quoted)throw Error('Unclosed quoted sample field');
  if(field||row.length||closed)rows.push([...row,field]);
  return rows;
}

export function trackerSampleProjection(name,bytes){
  const format=trackerSampleFormat(name);
  if(['sav','bin','dat'].includes(format))return {format,readable:false};
  try{
    const text=utf8.decode(bytes);
    if(text.includes('\0'))throw Error('Binary data in text sample');
    const lines=text.replace(/\r\n?/gu,'\n');
    const data=format==='json'?JSON.parse(text):format==='txt'?{lines:lines.split('\n')}:
      {rows:table(lines,format==='csv'?',':'\t')};
    return {format,readable:true,data};
  }catch{
    demand(false,'tracker_samples','The '+format.toUpperCase()+' copy is malformed or has an unsupported text encoding. Keep the original and choose a supported export.',409);
  }
}

export async function readStagedTrackerSample(directory,name){
  trackerSampleFormat(name);
  const file=join(directory,name);
  const entry=await lstat(file);
  demand(entry.isFile()&&!entry.isSymbolicLink()&&await realpath(file)===file&&entry.size>0&&entry.size<=6_000_000,
    'tracker_samples','A staged sample was moved or replaced.',409);
  const bytes=await readFile(file);
  demand(bytes.length===entry.size,'tracker_samples','A staged sample changed while reading it.',409);
  return bytes;
}
