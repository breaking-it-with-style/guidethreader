// Reads the library files of Steam and Epic for that.
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, realpath, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { normalize } from '../base/contracts.mjs';

const run=promisify(execFile);
const number=/^\d{1,12}$/u;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu;

async function smallFile(path,max=32_000_000){
  const metadata=await stat(path);
  if(!metadata.isFile()||metadata.size>max)throw Error('The Steam metadata has an unexpected format or size.');
  return readFile(path,'utf8');
}

export async function steamInstalls(appId,roots){
  if(!number.test(appId))throw Error('Enter a valid Steam app ID.');
  const libraries=new Set();
  for(const path of roots){
    if(!path||!isAbsolute(path)||/^[/\\]{2}/u.test(path))continue;
    const library=join(path,'steamapps');
    libraries.add(library);
    const index=await smallFile(join(library,'libraryfolders.vdf')).catch(()=>null);
    for(const match of index?.matchAll(/^\s*"path"\s+"([^"]+)"\s*$/gimu)??[]){
      const directory=match[1].replaceAll('\\\\','\\');
      if(isAbsolute(directory)&&!/^[/\\]{2}/u.test(directory))libraries.add(join(directory,'steamapps'));
    }
  }
  const installed=new Map();
  for(const library of libraries){
    try{
      const root=await realpath(library);
      const manifest=await realpath(join(root,'appmanifest_'+appId+'.acf'));
      if(dirname(manifest)!==root)continue;
      const raw=await smallFile(manifest);
      if(!/^\s*"AppState"\s*\{/iu.test(raw))continue;
      const entries=new Map([...raw.matchAll(/^\s*"(appid|buildid|installdir|StateFlags)"\s+"([^"\r\n]+)"\s*$/gimu)]
        .map(([,name,value])=>[name.toLowerCase(),value]));
      const build=entries.get('buildid'), folder=entries.get('installdir'), flags=entries.get('stateflags');
      if(entries.get('appid')!==appId||!number.test(build??'')||!number.test(flags??'')||!(Number(flags)&4)||
        !folder||basename(folder)!==folder||/[:/\\]/u.test(folder)||['.','..'].includes(folder))continue;
      const common=await realpath(join(root,'common'));
      if(dirname(common)!==root)continue;
      const install=await realpath(join(common,folder));
      if(dirname(install)!==common||!(await stat(install)).isDirectory())continue;
      installed.set(install,{appId,build,launcher:'Steam',localInstallChecked:true});
    }catch(error){
      if(!['ENOENT','ENOTDIR'].includes(error.code))throw error;
    }
  }
  return [...installed.values()];
}

export async function epicInstalls({catalog,app,title,directory}){
  if(!/^[a-z0-9_-]{8,80}$/iu.test(catalog??'')||!/^[a-z0-9_-]{1,100}$/iu.test(app??'')||!title?.trim())
    throw Error('Choose the exact Epic catalog item, application and guide title.');
  const root=await realpath(directory);
  const entries=(await readdir(root,{withFileTypes:true})).filter(entry=>entry.isFile()&&/^[a-z0-9_-]+\.item$/iu.test(entry.name));
  if(entries.length>100_000)throw Error('Too many Epic manifests. Use an exact installation receipt.');
  const found=[];
  for(const entry of entries){
    const path=join(root,entry.name);
    if(await realpath(path)!==path)continue;
    let record;
    try{record=JSON.parse(await smallFile(path,32_000_000));}catch{continue;}
    if(record.CatalogItemId!==catalog||record.AppName!==app||normalize(record.DisplayName)!==normalize(title)||record.bIsIncompleteInstall===true)continue;
    const {InstallLocation,LaunchExecutable,AppVersionString}=record;
    if(typeof InstallLocation!=='string'||!isAbsolute(InstallLocation)||/^[/\\]{2}/u.test(InstallLocation)||
      typeof LaunchExecutable!=='string'||!LaunchExecutable||isAbsolute(LaunchExecutable)||LaunchExecutable.split(/[/\\]/u).includes('..')||
      typeof AppVersionString!=='string'||!/^[a-z0-9 ._()+-]{1,120}$/iu.test(AppVersionString))continue;
    try{
      const install=await realpath(InstallLocation), executable=await realpath(join(install,LaunchExecutable));
      const contained=relative(install,executable);
      if(!contained||contained.startsWith('..')||isAbsolute(contained)||!(await lstat(executable)).isFile())continue;
      found.push({catalog,app,title:record.DisplayName,build:AppVersionString,launcher:'Epic',localInstallChecked:true});
    }catch(error){if(!['ENOENT','ENOTDIR'].includes(error.code))throw error;}
  }
  return found;
}

export async function windowsSteamRoots(){
  if(process.platform!=='win32')throw Error('This scanner currently checks Windows Steam installs.');
  const powershell=join(process.env.SystemRoot??'C:/Windows','System32/WindowsPowerShell/v1.0/powershell.exe');
  const {stdout}=await run(powershell,['-NoProfile','-NonInteractive','-Command',
    '(Get-ItemProperty -LiteralPath HKCU:\\Software\\Valve\\Steam -Name SteamPath -ErrorAction SilentlyContinue).SteamPath'],
  {timeout:30_000,maxBuffer:1_048_576,windowsHide:true}).catch(()=>({stdout:''}));
  return [stdout.trim(),...['ProgramFiles(x86)','ProgramFiles'].map(name=>process.env[name]&&join(process.env[name],'Steam'))];
}

async function localDevice(root){
  const path=join(root,'tracker-device');
  await mkdir(root,{recursive:true});
  await writeFile(path,randomUUID(),{flag:'wx'}).catch(error=>{if(error.code!=='EEXIST')throw error;});
  const identifier=(await smallFile(path,100)).trim();
  if(!uuid.test(identifier))throw Error('The local tracker device identifier could not be read.');
  return identifier;
}
