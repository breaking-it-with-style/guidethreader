// Moves a ChatGPT sign-in from the PC to the player's own server, encrypted.
import { randomUUID } from 'node:crypto';
import { ConnectionStore } from '../base/chatgpt-sign-in.mjs';
import { verifyIdentity } from '../base/chatgpt-sign-in.mjs';
import { credentialEncryption } from './credential-sealing.mjs';
import { demand } from '../base/contracts.mjs';

const scope='chatgpt.tokens.use.direct';
const normalized=value=>typeof value==='string'?value.trim().toLowerCase():'';
const bare=()=>({version:2,profiles:[],pendingRegistrations:[]});

export function createTransferStore(directory,{encryption=credentialEncryption,verify=verifyIdentity}={}){
  const store=new ConnectionStore(directory,encryption);
  return {
    prepare(signal){return store.withLock(()=>store.getHostId(),signal);},
    reconnectDetails(signal){
      return store.withLock(async()=>{
        const hostId=await store.getHostId();
        const state=await store.read();
        const selected=state?.profiles.find(profile=>profile.id===state.activeProfileId);
        return selected&&!selected.requiresNewRegistration?{clientId:selected.clientId,hostId}:null;
      },signal);
    },
    readSelected(signal){
      return store.withLock(async()=>{
        const state=await store.read();
        const chosen=state?.profiles.find(profile=>profile.id===state.activeProfileId);
        demand(chosen?.status==='connected'&&chosen.scopes.includes(scope)&&chosen.credentials?.refreshToken&&chosen.profileIdToken,
          'pairing_permission','Complete ChatGPT sign-in and allow plan use for this guide.',409);
        return chosen;
      },signal);
    },
    async importSelected(record,expectedEmail,{signal,allowReconnect=false,assertActive=()=>{}}={}){
      const {clientId,profileIdToken,credentials}=record??{};
      demand(record?.version===1&&record.status==='connected'&&!record.pendingRefresh&&
        typeof clientId==='string'&&clientId.length>0&&clientId.length<=500&&
        typeof profileIdToken==='string'&&profileIdToken.length>0&&profileIdToken.length<=20_000&&
        Array.isArray(record.scopes)&&record.scopes.includes(scope)&&record.scopes.every(value=>typeof value==='string')&&
        typeof credentials?.accessToken==='string'&&credentials.accessToken&&
        typeof credentials?.refreshToken==='string'&&credentials.refreshToken&&
        Number.isFinite(credentials.expiresAt)&&credentials.expiresAt>Date.now(),
      'pairing_invalid','The helper did not return a current ChatGPT plan connection. Try a fresh connection.',409);
      const verified=await verify(profileIdToken,clientId);
      demand(verified.subject===record.subject&&normalized(expectedEmail)&&normalized(verified.identity?.email)===normalized(expectedEmail),
        'pairing_account','That ChatGPT account belongs to a different guide profile. Select your own account.',409);
      signal?.throwIfAborted();
      await store.withLock(async()=>{
        assertActive();
        await store.getHostId();
        const saved=(await store.read())??bare();
        const active=saved.profiles.find(profile=>profile.id===saved.activeProfileId);
        const same=saved.profiles.find(profile=>profile.subject===verified.subject&&
          normalized(profile.identity?.email)===normalized(expectedEmail));
        demand(!active||active===same,'pairing_existing','An existing ChatGPT connection belongs to a different registration.',409);
        if(same?.status==='connected'&&same.scopes.includes(scope)&&same.credentials?.expiresAt>Date.now()&&!allowReconnect)return;
        const id=same?.id??randomUUID();
        const {accessToken,refreshToken,expiresAt,earliestRefreshAt}=credentials;
        const profile={version:1,clientId,status:'connected',scopes:[...record.scopes],savedAt:new Date().toISOString(),
          ...verified,profileIdToken,credentials:{accessToken,refreshToken,expiresAt,...(earliestRefreshAt===undefined?{}:{earliestRefreshAt})},
          id,label:same?.label??('Connection '+(saved.profiles.length+1))};
        signal?.throwIfAborted();
        assertActive();
        await store.write({...saved,activeProfileId:id,profiles:[...saved.profiles.filter(item=>item.id!==id),profile],
          pendingRegistrations:saved.pendingRegistrations.filter(item=>item.id!==id)});
      },signal);
    },
  };
}
