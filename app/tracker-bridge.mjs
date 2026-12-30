// Older try at the same button. Starts OpenAI's Codex for it. Not used here.
import { resolve, relative, isAbsolute } from 'node:path';
import { demand } from '../base/contracts.mjs';
import { trackerDevelopment, trackerRpc } from './tracker-worker.mjs';

const args=Object.freeze([
  'app-server','--listen','stdio://',
  '-c','model_provider="openai_chatgpt_plan"',
  '-c','model_providers.openai_chatgpt_plan.name="ChatGPT plan"',
  '-c','model_providers.openai_chatgpt_plan.base_url="https://api.openai.com/v1"',
  '-c','model_providers.openai_chatgpt_plan.env_key="ACCESS_TOKEN"',
  '-c','model_providers.openai_chatgpt_plan.wire_api="responses"',
  '-c','model_providers.openai_chatgpt_plan.requires_openai_auth=false',
  '-c','model_providers.openai_chatgpt_plan.supports_websockets=false',
]);

export function createTrackerBridge({root,authorize,launchRestricted,consumeGrant=()=>false}){
  const available=typeof authorize==='function'&&typeof launchRestricted==='function';
  const approvals=new WeakMap();
  const worker=trackerDevelopment({root,
    approveDispatch:async (job,request)=>{
      if(!available||!request?.explicit||request.job!==job.id||request.revision!==job.revision)return false;
      const grant=await authorize({profile:request.profile,sessionKey:request.sessionKey,job:job.id,revision:job.revision,consent:request.consent});
      if(!grant||grant.profile!==request.profile||grant.job!==job.id||grant.revision!==job.revision||
        grant.consent!==request.consent||typeof grant.id!=='string'||!/^[a-f0-9-]{36}$/u.test(grant.id)||
        grant.scope!=='tracker-app-server' || grant.cap!==90 || grant.creditsDisabled!==true ||
        !Number.isSafeInteger(grant.expires)||grant.expires<=Date.now()||
        typeof grant.accessToken!=='string'||!grant.accessToken.trim()||!await consumeGrant(grant.id))return false;
      approvals.set(request,grant);
      return true;
    },
    connect:async ({workspace,approval,signal})=>{
      const local=relative(resolve(root),resolve(workspace));
      const grant=approvals.get(approval);
      approvals.delete(approval);
      demand(grant&&Date.now()<grant.expires&&local&&!local.startsWith('..')&&!isAbsolute(local),
        'tracker_authorization','The restricted tracker session is unavailable.',409);
      const connection=await launchRestricted({
        argv:[...args],cwd:workspace,signal,childEnvironment:{ACCESS_TOKEN:grant.accessToken},
        policy:{readableRoots:[workspace],writableRoots:[],externalCommands:false,endpoint:'https://api.openai.com/v1/responses'},
        newAppServerSession:true,
      });
      demand(connection?.stdin&&connection?.stdout&&connection?.restricted===true,
        'tracker_sandbox','The host has not supplied a verified restricted launcher.',409);
      return {...trackerRpc({readable:connection.stdout,writable:connection.stdin}),close:()=>connection.close?.()};
    },
  });
  return {...worker,available};
}
