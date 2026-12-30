// The real app on a server behind Cloudflare Access, for exactly two players. This is how it ran at home.
import { readFile, stat } from 'node:fs/promises';
import { isIP } from 'node:net';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startApp } from './server.mjs';
import { cloudflareAccess } from './cloudflare-access.mjs';
import { createHostedPlan } from './chatgpt-on-a-server.mjs';
import { officialCompanion } from '../page/official.mjs';
import { claudeProgram, playerClaude } from './claude-writer.mjs';
import { hash } from '../base/contracts.mjs';
import { localGameDevice } from './game-devices.mjs';

const offline=Object.freeze({kind:'private development'});
const ownerStores=['../data/page','../data/base'].map(path=>fileURLToPath(new URL(path,import.meta.url)).toLowerCase());

export async function startPrivateDevelopment({directory,port=18773,config,accessOptions,hostedPlan,...options}){
  if(typeof directory!=='string'||!directory.trim()||ownerStores.includes(resolve(directory).toLowerCase()))
    throw Error('Private development requires a separate data directory.');
  const boundary=cloudflareAccess(config,{...accessOptions,planEnabled:Boolean(hostedPlan)});
  const hostedSetup=hostedPlan?createHostedPlan({players:config.players,...hostedPlan}):null;
  const app=await startApp({writtenAhead:true,...options,directory,port,boundary,hostedSetup,provider:offline,preview:false});
  if(!hostedSetup)return app;
  try{
    const setupPort=await hostedSetup.start(app.db);
    return {...app,setupPort,async close(){await hostedSetup.close();await app.close();}};
  }catch(error){await app.close();throw error;}
}

export function privateSetup(environment=process.env,platform=process.platform){
  const named=environment.GGC_PRIVATE_ROOT?.trim();
  if(named&&!isAbsolute(named))throw Error('GGC_PRIVATE_ROOT must be an absolute folder.');
  const location=environment.LOCALAPPDATA;
  if(!named&&!location)throw Error('Set GGC_PRIVATE_ROOT (or LOCALAPPDATA on Windows) for the separate private development store.');
  const host=environment.GGC_LISTEN_HOST?.trim()||'127.0.0.1';
  if(!isIP(host))throw Error('GGC_LISTEN_HOST must be an IP address.');
  const tunnel=environment.GGC_TUNNEL_ADDRESS?.trim()||'127.0.0.1';
  if(isIP(tunnel)!==4)throw Error('GGC_TUNNEL_ADDRESS must be an IPv4 address.');
  const helperAddress=environment.GGC_HELPER_ADDRESS?.trim()||null;
  if(helperAddress&&(!URL.canParse(helperAddress)||new URL(helperAddress).origin!==helperAddress||!helperAddress.startsWith('https://')))
    throw Error('GGC_HELPER_ADDRESS must be an https address.');
  return {root:named||join(location,'GameGuideCreator','PrivateDevelopment'),
    localGames:platform==='win32'&&environment.GGC_LOCAL_GAMES!=='off',listenHost:host,tunnel,helperAddress};
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const {root,localGames,listenHost,tunnel,helperAddress}=privateSetup();
  const config=JSON.parse(await readFile(join(root,'access.json'),'utf8'));
  const helper=join(root,'Guide-ChatGPT-Connection-Windows.zip');
  const helperArchive=await stat(helper).then(file=>file.isFile()?helper:undefined,error=>{
    if(error.code==='ENOENT')return undefined;
    throw error;
  });
  const gameHelper=join(root,'Guide-Game-Helper-Windows.zip');
  const gameHelperArchive=await stat(gameHelper).then(file=>file.isFile()?gameHelper:undefined,error=>{
    if(error.code==='ENOENT')return undefined;
    throw error;
  });
  const app=await startPrivateDevelopment({directory:join(root,'state'),listenHost,accessOptions:{tunnel},config,helperArchive,gameHelperArchive,...(localGames?{gameDevice:localGameDevice()}:{}),trackers:true,
    claude:claudeProgram({folder:join(root,'claude')}),playerClaude:playerClaude({folder:join(root,'player-claude')}),
    ...(helperAddress?{helperLink:{address:helperAddress,proxy:tunnel,host:listenHost}}:{}),
    hostedPlan:{remote:Boolean(helperArchive),providerFor:id=>officialCompanion(join(root,'plan-credentials',hash(id)))}});
  console.log('Private guide is listening on '+listenHost+' port '+app.port+'.');
}
