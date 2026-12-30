// Sends a question to ChatGPT on the player's own plan and reads the answer.
import { join } from 'node:path';
import { createChatGPT } from '../base/chatgpt-sign-in.mjs';
import { openBrowser } from '../base/windows.mjs';
import { credentialEncryption } from './credential-sealing.mjs';
import { hash, SUBSTANTIVE_MODEL } from '../base/contracts.mjs';
import { RESPONSE_SCHEMA } from '../base/model.mjs';
import { markOfficialProvider } from './provider-evidence.mjs';
import { APP_ID, APP_NAME } from './authorization.mjs';
import { createTransferStore } from './chatgpt-transfer.mjs';

export function searchSources(response){
  const found=new Map();
  for(const item of response?.output??[]){
    const sources=item.type==='web_search_call'?item.action?.sources:
      item.type==='message'?item.content?.flatMap(part=>part.annotations?.filter(note=>note.type==='url_citation')??[]):null;
    for(const {url,title} of sources??[]){
      let link;
      try{link=new URL(url);}catch{continue;}
      if(link.protocol!=='https:'||link.port||link.username||link.password||link.href.length>600)continue;
      found.set(link.href,{url:link.href,title:String(title??link.hostname).slice(0,160)});
      if(found.size>=12)return [...found.values()];
    }
  }
  return [...found.values()];
}

const refusedSpeed=error=>error?.param==='service_tier'||error?.status===400||error?.code==='subscription_sharing_unsupported_capability';
export async function streamAtSpeed(stream,options,fast=false){
  if(!fast)return {...await stream(options),speed:'standard'};
  let started=false;
  try{
    return {...await stream({...options,onDelta:delta=>{started=true;options.onDelta?.(delta);},
      onRequest:async value=>{value.service_tier='priority';await options.onRequest?.(value);}}),speed:'fast'};
  }catch(error){
    if(started||options.signal?.aborted||!refusedSpeed(error))throw error;
    return {...await stream(options),speed:'standard',fastRefused:true};
  }
}

export function officialCompanion(credentials = join(process.env.LOCALAPPDATA, 'Game Guide Creator', 'chatgpt')) {
  const client = createChatGPT({ appName: APP_NAME, appId: APP_ID, redirectPort: 0, sendHostId: true,
    storageDir: credentials, credentialEncryption, openBrowser });
  const transfers=createTransferStore(credentials);
  return markOfficialProvider({
    kind: 'official',
    supportsInlineMedia: true,
    supportsWebSearch: true,
    session: () => client.getSession(),
    signin: ({signal,reconsent=false}={}) => client.signIn({signal,reconsent}),
    prepareTransfer: signal=>transfers.reconnectDetails(signal),
    async acceptTransfer(record,email,options){
      await transfers.importSelected(record,email,options);
      return client.getSession();
    },
    disconnect: () => client.disconnect(),
    forProfile: id => officialCompanion(join(credentials,'players',hash(id))),
    models: signal => client.listModels({ includeMetadata: true, signal }),
    async infer({ input, instructions, jsonSchema = RESPONSE_SCHEMA, webSearch = false, effort = 'high', fast = false, onDelta, signal }) {
      let request, response;
      const result = await streamAtSpeed(options => client.streamResponse(options), { model: SUBSTANTIVE_MODEL, reasoningEffort: effort === 'medium' ? 'medium' : 'high',
        input, instructions, jsonSchema, webSearch, signal, onDelta,
        onRequest: async value => { request = value; },
        onCompleted: details => { response = details.response; } }, fast);
      return { text: result.text, speed: result.speed, fastRefused: result.fastRefused, model: response?.model, effort: response?.reasoning?.effort,
        usage: response?.usage, request, response, ...(webSearch?{searchSources:searchSources(response)}:{}) };
    },
  });
}
