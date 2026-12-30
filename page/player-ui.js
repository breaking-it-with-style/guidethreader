// In the browser: signing in, sending messages, connecting ChatGPT, and drawing text.
const by = id => document.getElementById(id);
const privateGuide=Boolean(document.body.dataset.privateGuide);
const privatePlan=Boolean(document.body.dataset.privatePlan);
const settingsSummary=settings=>settings.cap+'% app limit, app credits '+(settings.creditsDisabled?'off':'on')+'.';
const token = document.querySelector('meta[name="guide-token"]').content;
let proposal = null, job = null, activeProfile = null, pendingApproval = null;
let pairingTimer, pairingDeadline;
let remotePairing;
const pairingProtocol='ggc-pairing-v1';
let signedOut = false;
function showSignedOut(){
  if(signedOut)return;
  signedOut=true;
  const bar=document.createElement('div');
  bar.id='signed-out';
  bar.setAttribute('role','alert');
  const words=document.createElement('span');
  words.textContent='You\'ve been signed out, so this guide has stopped updating and saves aren\'t being copied. Sign in again to carry on.';
  const button=document.createElement('button');
  button.type='button';
  button.textContent='Sign in again';
  button.addEventListener('click',()=>location.reload());
  bar.append(words,button);
  document.body.prepend(bar);
}
const signedOutError=()=>{
  showSignedOut();
  return Object.assign(new Error('You\'ve been signed out. Sign in again to carry on.'),{code:'signed_out'});
};
const send = async (op, fields, signal) => {
  let response;
  try{
    response = await fetch(['guide.attachment.upload','guide.device.save','guide.device.memory','guide.trackerBuild.fullSave'].includes(op)?'/guide-file':'/api', { method: 'POST', headers: { 'Content-Type': 'application/json',
      'X-Guide-Token': token }, body: JSON.stringify({ op, ...fields }),signal,redirect:'manual' });
  }catch(error){
    if(signal?.aborted)throw error;
    throw Object.assign(new Error('The app could not be reached. Check the connection and try again.'),{transient:true});
  }
  if(response.type==='opaqueredirect')throw signedOutError();
  let result;
  try{result = await response.json();}
  catch{
    if(activeProfile&&(response.status===401||response.status===403))throw signedOutError();
    if(response.status===200)throw Object.assign(new Error('The answer was cut off because the app restarted. Nothing was lost; try again.'),{transient:true});
    throw Object.assign(new Error('The app sent back an unreadable answer ('+response.status+'). Try again.'),{transient:true});
  }
  let status = response.status;
  if (result && typeof result === 'object' && 'heldStatus' in result) { status = result.heldStatus; result = result.body; }
  if(activeProfile&&['profile_required','private_access'].includes(result?.error?.code))throw signedOutError();
  if (status < 200 || status > 299) throw Object.assign(new Error(result?.error?.message ?? 'The request failed.'),{code:result?.error?.code,transient:status>=500});
  return result;
};
const RETRIED = new Set(['library','campaign.view','guide.messages','guide.view','player.waiting','guide.library.use',
  'checklist.summary','guide.trackerBuild','guide.work','guide.generation.status','player.connectionStatus']);
const api = async (op, fields = {}, signal) => {
  for (let attempt = 0; ; attempt++) {
    try { return await send(op, fields, signal); }
    catch (error) {
      if (!error.transient || !RETRIED.has(op) || attempt >= 2 || signal?.aborted) throw error;
      await new Promise(resolve => setTimeout(resolve, 400 * (attempt + 1)));
    }
  }
};
const run = operation => async event => {
  event.preventDefault();
  by('feedback').textContent = '';
  try { await operation(event); } catch (error) { by('feedback').textContent = error.message; }
};
const showConnection = info => {
  const descriptions = {
    connect_required:'Connect your ChatGPT account when you want to use your plan.',
    approval_required:'Account connected. Review plan approval when you’re ready to use ChatGPT.',
    ready:'ChatGPT is connected and available for this player’s guide.',
    permission_required:'ChatGPT needs you to review this app’s permission to use your plan.',
    provider_ineligible:'ChatGPT reported that this account is ineligible for plan use.',
    connection_uncertain:'The ChatGPT connection could not be checked. Try again shortly.',
    connection_busy:'Your ChatGPT connection is being set up.',
    quota_stop:'ChatGPT reported a usage limit. Plan use is paused.',
  };
  const saved=info.settings?' Settings you last confirmed: '+settingsSummary(info.settings):'';
  const account=info.accountLabel?' Account: '+info.accountLabel+'.':'';
  const explanation=info.issue==='storage'?'The app can’t read its protected ChatGPT connection right now. Unlock the system credential store, then refresh here.':
    info.issue==='expired'?'ChatGPT needs you to reconnect this player. Your guide progress is saved.':
    descriptions[info.state]??'ChatGPT is unavailable.';
  by('connection').textContent=explanation+account+saved+(info.note?' '+info.note:'');
  by('connection').dataset.planState=info.issue==='expired'?'permission_required':info.state;
  document.dispatchEvent(new Event('guide-plan-status'));
  if(info.state==='ready'||info.state==='approval_required'){
    if(!by('hosted-plan-setup').dataset.connectionSaved)by('hosted-plan-setup').hidden=true;
    clearTimeout(pairingTimer);
  }
  by('reset').hidden=info.state!=='quota_stop';
  by('signin').hidden=info.issue==='storage'||['ready','quota_stop','provider_ineligible'].includes(info.state);
  by('signin').textContent=info.state==='approval_required'?'Review plan approval':
    info.issue==='expired'||info.state==='permission_required'?'Reconnect ChatGPT':'Connect ChatGPT';
  by('revoke').hidden=info.state!=='ready';
  by('disconnect').hidden=info.state==='connect_required';
  by('test-approval').hidden=!info.needsTestApproval;
};
const update=async (operation='player.connectionStatus',fields)=>{
  if(!privateGuide){showConnection(await api(operation,fields));return;}
  if(privatePlan)showConnection(await api(operation,fields));
  const status=by(privatePlan?'private-live-status':'connection');
  status.hidden=false;
  if(status.dataset.streaming)return;
  status.dataset.streaming='checking';
  const stream=new EventSource('/guide-events');
  stream.addEventListener('progress',()=>{
    stream.close();
    status.dataset.streaming='ready';
    status.textContent='Private connection · live updates ready';
  },{once:true});
  stream.onerror=()=>{
    stream.close();
    delete status.dataset.streaming;
    status.textContent='Private connection · live updates unavailable';
  };
};
const dialog=by('plan-approval');
function closeRemote(flow,{notify=false}={}){
  clearTimeout(flow.timer);
  if(notify&&flow.popup){
    flow.popup.postMessage({protocol:pairingProtocol,state:'cancel',id:flow.id},flow.origin);
    setTimeout(()=>flow.popup.close(),500);
  }else flow.popup?.close();
  if(remotePairing===flow)remotePairing=null;
}
function remoteSetup(panel,setup){
  if(remotePairing)closeRemote(remotePairing);
  const location=new URL(setup.remote.location);
  if(location.protocol!=='http:'||location.hostname!=='127.0.0.1'||location.pathname!=='/'||location.search||location.hash)
    throw new Error('Unexpected local connection helper address.');
  const flow={id:setup.id,origin:location.origin,setup};
  remotePairing=flow;
  line(panel,'Download the ZIP and choose Extract all. The default folder in Downloads is fine. Open the extracted folder and run Connect ChatGPT.cmd.');
  line(panel,'After the guide confirms your connection and the helper closes, you can delete the ZIP and extracted folder. If you ever need to reconnect, download a fresh copy from Player settings.');
  const download=line(panel,'Download Windows connection helper','a');
  download.href=setup.remote.download;
  const begin=line(panel,'Open connection helper','button');
  begin.type='button';
  const cancel=line(panel,'Cancel setup','button');
  cancel.type='button';
  flow.status=line(panel,'After the helper says it is ready, select Open connection helper.');
  flow.status.setAttribute('role','status');
  begin.addEventListener('click',()=>{
    if(Date.now()>=setup.expires){
      flow.status.textContent='This request expired. Select Connect ChatGPT to start again.';
      return;
    }
    clearTimeout(flow.timer);
    flow.popup?.close();
    flow.popup=window.open(location.href,'ggc-connection-helper','popup,width=580,height=390');
    if(!flow.popup){
      flow.status.textContent='Allow the connection helper popup and try again.';
      return;
    }
    flow.status.textContent='Opening the helper on this computer…';
    flow.timer=setTimeout(()=>{
      if(remotePairing===flow)flow.status.textContent='The helper did not open. Start Connect ChatGPT.cmd on this computer, then try again.';
    },4200);
  });
  cancel.addEventListener('click',run(async()=>{
    closeRemote(flow,{notify:true});
    panel.hidden=true;
    await api('player.pair.cancel',{id:flow.id});
  }));
}
window.addEventListener('message',async event=>{
  const flow=remotePairing;
  const data=event.data;
  if(!flow||event.source!==flow.popup||event.origin!==flow.origin||data?.protocol!==pairingProtocol)return;
  if(data.state==='ready'){
    clearTimeout(flow.timer);
    flow.popup.postMessage({protocol:pairingProtocol,state:'start',id:flow.id,expires:flow.setup.expires,
      publicKey:flow.setup.remote.publicKey,reconsent:flow.setup.remote.reconsent===true,
      registration:flow.setup.remote.registration},flow.origin);
    return;
  }
  if(data.id!==flow.id)return;
  if(data.state==='signing')flow.status.textContent='Finish ChatGPT sign-in on this computer. This guide updates when you return.';
  if(data.state==='failed')flow.status.textContent=String(data.message??'Sign-in did not finish.').slice(0,300);
  if(data.state!=='sealed'||flow.saving)return;
  flow.saving=true;
  flow.status.textContent='Checking and saving your connection…';
  try{
    await api('player.pair.complete',{id:flow.id,envelope:data.envelope});
  }catch(error){
    flow.status.textContent=error.message+' Select Connect ChatGPT for a fresh request if needed.';
    return;
  }
  flow.popup?.postMessage({protocol:pairingProtocol,state:'accepted',id:flow.id},flow.origin);
  if(remotePairing===flow)remotePairing=null;
  const panel=by('hosted-plan-setup');
  panel.replaceChildren();
  panel.dataset.connectionSaved='true';
  line(panel,'Connection saved. Once the helper closes, you can delete the downloaded ZIP and extracted folder. The guide renews your connection on its own when ChatGPT allows it.');
  const dismiss=line(panel,'Done','button');
  dismiss.type='button';
  dismiss.addEventListener('click',()=>{panel.hidden=true;},{once:true});
  try{
    await update();
    if(by('connection').dataset.planState==='approval_required'&&(!by('guide-waiting')||by('guide-waiting').hidden))
      await requestPlayer('player.connect',{},result=>showConnection(result.connection));
  }catch(error){by('feedback').textContent=error.message;}
});
function watchPairing(){
  clearTimeout(pairingTimer);
  if(Date.now()>=pairingDeadline||by('hosted-plan-setup').hidden)return;
  pairingTimer=setTimeout(async()=>{
    try{await update();}catch{ }
    watchPairing();
  },2600);
}
async function playerResponse(response,handle){
  if(response.setup){
    pendingApproval=null;
    if(dialog.open)dialog.close();
    const panel=by('hosted-plan-setup');
    panel.replaceChildren();
    delete panel.dataset.connectionSaved;
    if(response.setup.remote){
      remoteSetup(panel,response.setup);
      panel.hidden=false;
      by('owner').open=true;
      panel.scrollIntoView({block:'nearest'});
      if(response.waiting)document.dispatchEvent(new CustomEvent('guide-pairing',{detail:response.waiting}));
      return;
    }
    line(panel,'On the development PC, open local connection setup and enter the one-time code below.');
    const code=line(panel,response.setup.code,'code');
    code.className='hosted-setup-code';
    if(navigator.clipboard?.writeText){
      const copy=line(panel,'Copy setup code','button');
      copy.type='button';
      copy.addEventListener('click',run(async()=>{
        await navigator.clipboard.writeText(response.setup.code);
        announcement.textContent='Setup code copied.';
      }));
    }
    const announcement=line(panel,'','p');
    announcement.setAttribute('role','status');
    line(panel,'Use the code within five minutes. You can request a new one in Player settings.','p');
    const setup=line(panel,'Open local connection setup','a');
    const address=new URL(response.setup.location);
    if(address.protocol==='http:'&&address.hostname==='127.0.0.1'){
      setup.href=address.href;setup.target='_blank';setup.rel='noopener noreferrer';
    }
    line(panel,'Return here after signing in. The guide checks for your connection and continues when you approve plan use.');
    panel.hidden=false;
    by('owner').open=true;
    panel.scrollIntoView({block:'nearest'});
    pairingDeadline=response.setup.expires;
    watchPairing();
    if(response.waiting)document.dispatchEvent(new CustomEvent('guide-pairing',{detail:response.waiting}));
    return;
  }
  if(!response.approval){
    pendingApproval=null;
    if(dialog.open)dialog.close();
    await handle(response);
    return;
  }
  const {approval}=response;
  pendingApproval={id:approval.id,handle};
  const account=approval.accountLabel?' ('+approval.accountLabel+')':'';
  by('approval-description').textContent=approval.operation+account+'. '+(approval.connect?
    'Step 1 of 2: click Approve. ChatGPT opens in your browser. Sign in there, leave "Use your ChatGPT plan" on and click Continue. Then come back here.':
    approval.calls?'Approve up to '+approval.calls+' calls for this test.':
      approval.confirmSettings?'Step 2 of 2: you are signed in. Set a limit before you approve, so this app can\'t eat your whole plan.':'Approve plan use for this player and continue here.');
  by('approval-settings').style.whiteSpace='pre-line';
  by('approval-settings').textContent=approval.connect?'':approval.confirmSettings?
    '1. Click Open ChatGPT Usage, down here.\n2. Under App limits, find GuideThreader, set it to 90% or less and click Save. Not in the list yet? Look again after your first page.\n3. If there is a switch for credits, turn it off, so it can\'t cost you extra.\n4. Come back here and click Approve. That says you did this.':
    'Last approved settings you confirmed: '+settingsSummary(approval.settings);
  by('initial-settings').hidden=!approval.confirmSettings;
  by('approval-progress').textContent='';
  by('approve-plan').disabled=false;
  if(!dialog.open)dialog.showModal();
}
const requestPlayer=async(op,fields,handle,signal)=>playerResponse(await api(op,fields,signal),handle);
const cancelApproval=async()=>{
  const pending=pendingApproval;
  if(!pending)return;
  pendingApproval=null;
  dialog.close();
  await api('player.cancelApproval',{id:pending.id});
};
by('approve-plan').addEventListener('click',run(async()=>{
  const pending=pendingApproval;
  if(!pending)return;
  by('approve-plan').disabled=true;
  by('approval-progress').textContent='Continuing…';
  try{
    const response=await api('player.approve',{id:pending.id});
    if(pendingApproval===pending){
      await playerResponse(response,pending.handle);
      if(!response.approval&&!response.setup)await update();
    }
  }catch(error){
    if(pendingApproval!==pending)return;
    pendingApproval=null;
    dialog.close();
    throw error;
  }
}));
by('cancel-approval').addEventListener('click',run(cancelApproval));
dialog.addEventListener('cancel',run(cancelApproval));
by('login').addEventListener('submit', run(async () => {
  const fields = { name: by('name').value.trim(), passphrase: by('passphrase').value };
  const problem=loginProblem();
  problem.textContent='';
  if(by('login').dataset.creating==='true'&&by('passphrase-again').value!==fields.passphrase){
    problem.textContent='The two passwords aren\'t the same.';by('passphrase-again').focus();return;
  }
  const setup=await api('bootstrap');
  const own=!privateGuide||fields.name.toLowerCase()===String(setup.player).toLowerCase();
  if(privateGuide&&own)fields.name=setup.player;
  try{
    if(by('login').dataset.creating==='true')await api('profile.create',fields);
    else if(!setup.initialized&&own)await api(privateGuide?'profile.enroll':'profile.create',fields);
    await api('login', fields);
  }catch(error){
    problem.textContent=error.message;
    by(error.code==='login_unknown_profile'?'name':'passphrase').focus();
    throw error;
  }
  by('passphrase').value = '';
  by('login').hidden = true;
  by('owner').hidden = false;
  await update();
  await loadLibrary();
}));
by('signin').addEventListener('click', run(() => requestPlayer('player.connect',{},result=>showConnection(result.connection))));
by('test-approval').addEventListener('click',run(()=>requestPlayer('player.test',{},async result=>{
  by('feedback').textContent='Test approved for up to '+result.test.remaining+' calls.';
  await update();
})));
by('status').addEventListener('click', run(() => update()));
by('revoke').addEventListener('click', run(() => update('player.revoke')));
by('disconnect').addEventListener('click', run(() => update('player.disconnect')));
by('reset').addEventListener('submit', run(() => update('player.resetQuota',{confirmed:true})));
by('switch-player').addEventListener('click',run(async()=>{
  await api('logout');
  if(privateGuide)location.href='/cdn-cgi/access/logout';
  else location.reload();
}));

function loginProblem(){
  let problem=by('login-problem');
  if(!problem){
    problem=Object.assign(document.createElement('p'),{id:'login-problem',role:'alert',className:'login-problem'});
    by('login').append(problem);
  }
  return problem;
}

async function privateLogin(){
  const setup=await api('bootstrap');
  by('name').value=setup.player;
  by('name').readOnly=false;
  if(privateGuide&&!by('cloudflare-signout')){
    const note=Object.assign(document.createElement('p'),{id:'cloudflare-signout',className:'login-note'});
    note.append('Signed in to Cloudflare as '+setup.player+'. To open the other player\'s guide, type their name and passphrase, or ');
    note.append(Object.assign(document.createElement('a'),{href:'/cdn-cgi/access/logout',textContent:'Sign out of Cloudflare'}));
    by('login').append(note);
  }
  by('passphrase').autocomplete=setup.initialized?'current-password':'new-password';
  by('login').querySelector('button').textContent=setup.initialized?'Open my guide':'Create my guide passphrase';
  by('login').hidden=false;
}

const selected = () => {
  if(!by('campaign').value)throw new Error('Choose a campaign first.');
  return by('campaign').value;
};
const line = (parent,value,tag='p') => {
  const item=document.createElement(tag);
  item.textContent=value;
  parent.append(item);
  return item;
};
function inlineMarkdown(parent,text){
  const pattern=/(!\[[^\]]*\]\([^)\s]+\)|\*\*[^*]+\*\*|__[^_]+__|`[^`]+`|\[[^\]]+\]\([^)\s]+\)|\*[^*\s][^*]*\*|_[^_\s][^_]*_)/u;
  let rest=String(text);
  while(rest){
    const match=rest.match(pattern);
    if(!match){parent.append(document.createTextNode(rest));break;}
    if(match.index)parent.append(document.createTextNode(rest.slice(0,match.index)));
    const token=match[0];
    if(token.startsWith('**')||token.startsWith('__'))inlineMarkdown(parent.appendChild(document.createElement('strong')),token.slice(2,-2));
    else if(token.startsWith('`'))parent.appendChild(document.createElement('code')).textContent=token.slice(1,-1);
    else if(token.startsWith('![')){
      const [,label,url]=token.match(/^!\[([^\]]*)\]\(([^)\s]+)\)$/u);
      let safe=null;
      try{const link=/^\/guide-maps\/[\w./-]+$/u.test(url)?new URL(url,location.href):new URL(url);if(link.protocol==='https:'||link.origin===location.origin)safe=link.href;}catch{}
      const text=label||'Screenshot';
      if(safe){
        const anchor=parent.appendChild(document.createElement('a'));
        anchor.href=safe;anchor.target='_blank';anchor.rel='noopener noreferrer';anchor.className='guide-image';
        const image=anchor.appendChild(document.createElement('img'));
        image.alt=text;image.loading='lazy';image.referrerPolicy='no-referrer';
        image.addEventListener('error',()=>{anchor.className='';anchor.textContent=text+' (open image link)';},{once:true});
        image.src=safe;
      }else parent.append(document.createTextNode(text));
    }else if(token.startsWith('[')){
      const [,label,url]=token.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/u);
      let safe=null;
      try{const link=new URL(url);if(link.protocol==='https:')safe=link.href;}catch{}
      if(safe){
        const anchor=parent.appendChild(document.createElement('a'));
        anchor.href=safe;anchor.target='_blank';anchor.rel='noopener noreferrer';
        if(/^(?:www\.)?[\w-]+(?:\.[\w-]+)+$/u.test(label.trim())){anchor.className='source-chip';anchor.textContent=label.trim().replace(/^www\./u,'');}
        else inlineMarkdown(anchor,label);
      }else parent.append(document.createTextNode(label));
    }else inlineMarkdown(parent.appendChild(document.createElement('em')),token.slice(1,-1));
    rest=rest.slice(match.index+token.length);
  }
}
let tickHandler=null;
export function setTickHandler(handler){tickHandler=handler;}
export function renderMarkdown(parent,source,{title=''}={}){
  const root=document.createElement('div');
  root.className='guide-markdown';
  const lines=String(source??'').replace(/\r\n?/gu,'\n').split('\n');
  let paragraph=[],lists=[],context='',page=title,before=null;
  const flush=()=>{
    if(paragraph.length){inlineMarkdown(root.appendChild(document.createElement('p')),paragraph.join(' '));paragraph=[];}
  };
  const closeLists=()=>{lists=[];};
  const picture=/^(?:!\[[^\]]*\]\([^)\s]+\)\s*)+$/u;
  const goesOn=index=>{
    const next=lines.slice(index+1).find(line=>line.trim());
    return Boolean(lists.length&&next&&/^\s{2,}/u.test(next)&&(picture.test(next.trim())||/^\s*(?:[-*+]|\d+[.)])\s/u.test(next)));
  };
  const cells=row=>row.trim().replace(/^\|/u,'').replace(/\|$/u,'').split('|').map(cell=>cell.trim());
  for(let index=0;index<lines.length;index++){
    const raw=lines[index].replace(/\(\s*(\[(?:www\.)?[\w-]+(?:\.[\w-]+)+\]\(https:\/\/[^)\s]+\))\s*\)/gu,'$1');
    const text=raw.trim();
    if(!text){flush();if(!goesOn(index))closeLists();continue;}
    if(picture.test(text)){
      flush();
      lists=lists.slice(0,Math.floor(raw.match(/^\s*/u)[0].replace(/\t/gu,'  ').length/2));
      const gallery=(lists.at(-1)?.lastElementChild??root).appendChild(document.createElement('p'));
      gallery.className='guide-gallery';
      inlineMarkdown(gallery,text);
      if(!goesOn(index))closeLists();
      continue;
    }
    if(/^\*\*[^*]+\*\*$/u.test(text)){
      flush();closeLists();
      const bold=root.appendChild(document.createElement('p'));
      bold.className='guide-item-title';
      inlineMarkdown(bold,text);
      before=/^missed on the way\b/iu.test(bold.textContent.trim())?context:null;
      context=(before!==null&&page?page+' — ':'')+bold.textContent.trim();
      continue;
    }
    const heading=text.match(/^(#{1,6})\s+(.*)$/u);
    if(heading){
      flush();closeLists();
      const shown=root.appendChild(document.createElement('h'+Math.min(6,heading[1].length+2)));
      inlineMarkdown(shown,heading[2]);
      const named=shown.textContent.trim();
      if(/^missed on the way\b/iu.test(named)){before=context;context=(page?page+' — ':'')+named;}
      else{context=page=named;before=null;}
      continue;
    }
    if(/^([-*_])\1{2,}$/u.test(text.replace(/\s/gu,''))){flush();closeLists();root.append(document.createElement('hr'));continue;}
    if(text.startsWith('|')&&/^\|?\s*:?-{2,}/u.test(lines[index+1]?.trim()??'')){
      flush();closeLists();
      const table=root.appendChild(document.createElement('table'));
      const head=table.createTHead().insertRow();
      for(const cell of cells(text))inlineMarkdown(head.appendChild(document.createElement('th')),cell);
      const body=table.createTBody();
      index+=2;
      while(index<lines.length&&lines[index].trim().startsWith('|')){
        const row=body.insertRow();
        for(const cell of cells(lines[index]))inlineMarkdown(row.insertCell(),cell);
        index++;
      }
      index--;
      continue;
    }
    if(text.startsWith('>')){flush();closeLists();inlineMarkdown(root.appendChild(document.createElement('blockquote')),text.replace(/^>\s?/u,''));continue;}
    const item=raw.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/u);
    if(item){
      flush();
      const depth=Math.floor(item[1].replace(/\t/gu,'  ').length/2);
      const tag=/\d/u.test(item[2])?'ol':'ul';
      if(before!==null&&tag==='ol'&&!depth){context=before;before=null;}
      while(lists.length>depth+1)lists.pop();
      if(lists.length<depth+1||lists[lists.length-1].tagName.toLowerCase()!==tag){
        if(lists.length===depth+1)lists.pop();
        const host=lists.length?(lists[lists.length-1].lastElementChild??lists[lists.length-1]):root;
        const list=host.appendChild(document.createElement(tag));
        if(tag==='ol'){const start=Number.parseInt(item[2],10);if(start>1)list.start=start;}
        lists.push(list);
      }
      const entry=lists[lists.length-1].appendChild(document.createElement('li'));
      const task=item[3].match(/^\[([ xX])\]\s+(.*)$/u);
      if(task){
        const label=entry.appendChild(document.createElement('label'));
        const box=label.appendChild(document.createElement('input'));
        box.type='checkbox';box.disabled=true;box.checked=task[1]!==' ';
        label.append(document.createTextNode(' '));
        inlineMarkdown(label,task[2]);
        tickHandler?.(box,{context,label:label.textContent.trim()});
      }else inlineMarkdown(entry,item[3]);
      continue;
    }
    const inwards=Math.floor(raw.match(/^\s*/u)[0].replace(/\t/gu,'  ').length/2);
    if(lists.length&&inwards>=lists.length){
      const entry=lists[lists.length-1].lastElementChild;
      if(entry){entry.append(document.createTextNode(' '));inlineMarkdown(entry,text);continue;}
    }
    closeLists();
    paragraph.push(text);
  }
  flush();
  parent.append(root);
  return root;
}
function showCustomizations(parent,coverage){
  const applicable=coverage?.rows.filter(row=>row.applicability==='applies')??[];
  if(!applicable.length)return;
  const block=line(parent,'','div');
  block.className='guide-settings-note';
  for(const row of applicable){
    const heading=row.purpose==='guidance'?row.title:
      (row.purpose==='personal goal'?'Personal goal':'Recommendation')+' · '+row.title;
    line(block,heading,'strong');
    if(row.guidance){
      line(block,row.guidance.text);
      if(row.guidance.fixture)line(block,'Synthetic preview evidence','small');
      for(const reference of row.guidance.sources??(row.guidance.source?[row.guidance.source]:[])){
        if(/^https:\/\//.test(reference.url??'')&&!new URL(reference.url).hostname.endsWith('.invalid')){
          const link=line(block,reference.title??'Reviewed source','a');
          link.href=reference.url;link.target='_blank';link.rel='noopener noreferrer';
        }
      }
    }else{
      line(block,row.instruction);
      if(row.topic)line(block,row.status==='conflicting evidence'?
        'Available sources disagree. I’ll leave this recommendation open.':'There is no verified answer for this setting here yet.','small');
    }
  }
}

function showCheckpoint(parent,guide){
  if(!guide)return;
  const item=line(parent,'','div');
  item.className='checkpoint-story';
  const audit=line(item,'','section');
  line(audit,'1. Latest observations','h4');
  line(audit,[guide.audit.area,'Level '+(guide.audit.level.state==='KNOWN'?guide.audit.level.value:'unverified'),
    'EXP '+(guide.audit.xp.state==='KNOWN'?guide.audit.xp.value:'unverified')].join(' · ')).className='checkpoint-measurements';
  const observed=[guide.audit.level,guide.audit.xp].filter(row=>row.time).map(row=>row.time);
  const basis=[...new Set([guide.audit.level.basis,guide.audit.xp.basis].filter(Boolean))];
  if(observed.length)line(audit,'Latest observation · '+new Date(Math.max(...observed)).toLocaleTimeString()+
    (basis.length?' · '+basis.join(' and '):''),'small');
  for(const key of ['deposited','held']){
    const stock=guide.audit.materials[key];
    if(stock.length)line(audit,(key==='deposited'?'Workshop stock':'Held separately')+' · '+stock.map(row=>row.amount+' '+row.item).join(', '));
  }
  if(guide.target)line(audit,(guide.target.kind==='recommendation'?'Recommended level ':'Personal target · level ')+guide.target.level+
    (guide.remainingXp===null?' · EXP still unverified':guide.reached?' · reached':' · '+guide.remainingXp+' EXP remaining after planned rewards'));
  const actionPanel=line(item,'','section');
  line(actionPanel,'2. Preparation and route','h4');
  const actions=new Map([...guide.preparation,...guide.route,...(guide.farming?[guide.farming]:[])].map(row=>[row.id,row]));
  const interests=new Set(guide.preparation.map(row=>row.id));
  const rendered=line(actionPanel,'','ol');
  for(const id of guide.orderedIds){
    const action=actions.get(id);
    if(!action)continue;
    const entry=line(rendered,'','li');
    line(entry,(interests.has(id)?'Prep · ':guide.farming?.id===id?'Available farming · ':'')+action.title,'strong');
    if(action.access?.route)line(entry,'Landmarks · '+action.access.route.split(/\s*>\s*/u).join(' → '),'p').className='checkpoint-route';
    for(const step of action.steps)line(entry,step);
    if(action.runs){
      line(entry,action.runs+' estimated runs · '+action.xpPerRun+' EXP per verified run');
      if(action.reset)line(entry,action.reset);
      if(action.materialOverlap?.length)line(entry,'Material overlap · '+action.materialOverlap.join(', '));
    }
    if(action.costs.length)line(entry,'Costs · '+action.costs.map(row=>row.amount+' '+row.item.replace(/^workshop:/,'')).join(', '));
    if(action.criteria?.length)line(entry,action.criteria.map(row=>row.goal).join(' · '),'small');
    if(/^https:\/\//.test(action.reference?.url??'')){
      const reference=line(entry,action.reference.title??'Reviewed route evidence','a');
      reference.href=action.reference.url;reference.target='_blank';reference.rel='noopener noreferrer';
    }
  }
  if(guide.forecastInputs.length)line(actionPanel,'Confirm earlier outputs before spending · '+guide.forecastInputs.map(item=>item.replace(/^workshop:/,'')).join(', '),'small');
  if(guide.farmingNote)line(actionPanel,guide.farmingNote);
  const stop=line(item,'','section');
  line(stop,'3. Stop and resume','h4');
  if(guide.stop){
    line(stop,guide.stop.title,'strong');
    for(const criterion of guide.stop.criteria)line(stop,criterion);
    if(guide.stop.fallback)line(stop,'This is the next verified route stop. The requested benchmark still needs evidence.','small');
    line(stop,'Say “next” here to recheck observations before planning further.','small');
  }else line(stop,'A verified stopping point is still open. Recheck the items below before advancing.');
  if(guide.pending.length||guide.coverage.later.length){
    const followup=line(item,'','details');
    line(followup,'Waiting, deferred and later objectives · '+(guide.pending.length+guide.coverage.later.length),'summary');
    for(const row of guide.pending)line(followup,row.title+' · '+row.reason);
    for(const row of guide.coverage.later)line(followup,row.title+' · later in this guide');
  }
}

export function playerPlanNotes(result){
  const actions=result?.actions??[];
  const ids=new Set(actions.map(row=>row.id));
  const generic=new Map([
    ['A prerequisite needs fresh evidence.','Check the required condition for this step in the guide.'],
    ['A prerequisite is unsatisfied.','Complete the required step shown in the guide first.'],
    ['Known achievable mandatory objective remains outstanding.','See the checklist for other steps on the route.'],
  ]);
  const relevant=(result?.blockers??[]).filter(row=>!actions.length||ids.has(row.id)||!generic.has(row.reason));
  const notes=[...new Set(relevant.map(row=>generic.get(row.reason)??row.reason))];
  const urgent=actions.some(row=>row.category==='transition')?result?.warnings??[]:[];
  if(urgent.length)notes.push('Before leaving, check the closing opportunities: '+urgent.map(row=>row.title).join(', ')+'.');
  return notes;
}

function showGuide(result) {
  const panel=by('history');
  const saved=result.documentSection&&Boolean(by('saved-section'));
  if(result.text)line(panel,result.text);
  if(saved)showSavedSectionLink(panel,result.documentSection,selected());
  else showCheckpoint(panel,result.checkpointGuide);
  if(shownAsPage(result.documentSection))line(panel,'Saved as a guide page. It opens in the guide pane.','small');
  else for(const paragraph of result.communication??[]){
    if(paragraph.format==='markdown')renderMarkdown(panel,paragraph.text);
    else line(panel,paragraph.text);
    showCitations(panel,paragraph.citations);
  }
  if(result.attachment)showFileLink(panel,result.attachment);
  for(const fact of result.facts??[]){
    line(panel,(fact.lead?fact.lead+' · ':'')+fact.fact);
    if(fact.provenance?.fixture)line(panel,'Practice reference','small');
    if(fact.provenance?.observation)line(panel,'Campaign observation','small');
  }
  for(const action of saved?[]:result.plan?.actions??[]) {
    const section=document.createElement('section');
    line(section,action.title,'h3');
    line(section,[action.access.location,action.access.route,action.access.menu].filter(Boolean).join(' · '));
    for(const step of action.steps)line(section,step);
    line(section,action.criteria.map(item=>item.goal).join(' · '));
    for(const {item,amount} of action.costs)line(section,'Cost · '+amount+' '+item);
    for(const {item,amount,when} of action.rewards)line(section,'Reward · '+amount+' '+item+(when?' · '+when:''));
    if(action.count)line(section,'Collectible '+action.count);
    showCustomizations(section,action.customizations);
    panel.append(section);
  }
  if(!result.plan?.actions?.length)showCustomizations(panel,result.customizations);
  if(!saved)for(const note of playerPlanNotes(result.plan))line(panel,note);
  if(result.question)line(panel,result.question);
  proposal=result.confirmation??null;
  by('accept').hidden=!proposal;
  if(proposal)by('accept').textContent=proposal.change ?
    (proposal.change.memory?'Remember ':'Confirm ')+(proposal.change.subject??proposal.change.kind)+' · '+proposal.change.value : 'Keep checkpoint · '+proposal.checkpoint;
  if(result.model)by('feedback').textContent=result.model+' · '+result.effort;
}
function showCitations(panel,citations){
  if(!citations?.length)return;
  const sources=line(panel,'Evidence · ','small');
  for(const [index,citation] of citations.entries()){
    if(index)sources.append(document.createTextNode(' · '));
    if(/^https:\/\//.test(citation.url??'')){
      const link=line(sources,citation.label??citation.id,'a');
      link.href=citation.url;link.target='_blank';link.rel='noopener noreferrer';
      link.title=citation.excerpt??'';
    }else line(sources,citation.label??citation.id,'span').title=citation.excerpt??'';
  }
}
function showFileLink(panel,{id,name,reviewed,total,visualReviewed,part,visualGap}){
  const button=line(panel,'Open file · '+name,'button');
  button.type='button';
  button.addEventListener('click',()=>document.dispatchEvent(new CustomEvent('guide-file-open',{detail:id})));
  if(visualReviewed)line(panel,'This reply used visual details from '+(part?.label?.toLowerCase()??'the original file')+'.','small');
  if(visualGap)line(panel,visualGap,'small');
  if(Number.isInteger(total)&&reviewed<total)line(panel,'This reply used '+reviewed+' relevant excerpts of '+total+
    ' saved excerpts. Open the file to read every extracted section.','small');
}
function showSavedSectionLink(parent,record,campaign){
  const button=line(parent,'Open in guide · '+record.title,'button');
  button.type='button';
  button.addEventListener('click',()=>document.dispatchEvent(new CustomEvent('guide-document',{
    detail:{id:record.id,revision:record.revision,campaign}
  })));
}
const shownAsPage=section=>Boolean(section&&/^(?:route|live)-/u.test(section.id??'')&&by('saved-section'));
function renderMessage(panel,row,campaign){
  if(row.role==='player')line(panel,'Earlier question · '+row.body);
  else if(shownAsPage(row.documentSection))line(panel,'Earlier reply · saved as a guide page','small');
  else{
    line(panel,'Earlier reply','small');
    renderMarkdown(panel,row.body);
  }
  if(row.documentSection)showSavedSectionLink(panel,row.documentSection,campaign);
  showCitations(panel,row.citations);
  if(row.attachment)showFileLink(panel,row.attachment);
}
const campaignChanged=campaign=>document.dispatchEvent(new CustomEvent('guide-campaign',{detail:campaign}));
let earlierThan=null;
async function loadCampaign() {
  proposal=null;
  by('accept').hidden=true;
  by('adopt').hidden=true;
  const panel=by('history');
  const earlier=by('earlier-messages');
  if(earlier)earlier.hidden=true;
  earlierThan=null;
  panel.replaceChildren();
  if(!by('campaign').value){campaignChanged(null);return;}
  const chosen=selected();
  if(earlier)campaignChanged(chosen);
  const snapshot=await api('campaign.view',{campaign:chosen});
  if(by('campaign').value!==snapshot.campaign.id)return;
  by('mode').value=snapshot.campaign.mode;
  if(earlier){
    const result=await api('guide.messages',{campaign:snapshot.campaign.id});
    if(by('campaign').value!==snapshot.campaign.id)return;
    for(const row of result.messages)renderMessage(panel,row,snapshot.campaign.id);
    earlierThan=result.messages[0]?.id??null;
    earlier.hidden=!result.earlier;
    try{sessionStorage.setItem('guide-campaign-'+activeProfile.id,snapshot.campaign.id);}catch{}
  }else for(const row of snapshot.history.filter(row=>/^phase4[bc]\./.test(row.kind)).slice(-10))
    renderMessage(panel,row,snapshot.campaign.id);
  panel.scrollTop=panel.scrollHeight;
  if(!earlier)campaignChanged(snapshot.campaign.id);
}
by('earlier-messages')?.addEventListener('click',run(async event=>{
  if(!earlierThan)return;
  const button=event.currentTarget,campaign=selected(),panel=by('history');
  button.disabled=true;
  try{
    const result=await api('guide.messages',{campaign,before:earlierThan});
    if(by('campaign').value!==campaign)return;
    const fragment=document.createDocumentFragment(),height=panel.scrollHeight,top=panel.scrollTop;
    for(const row of result.messages)renderMessage(fragment,row,campaign);
    panel.prepend(fragment);
    panel.scrollTop=top+panel.scrollHeight-height;
    earlierThan=result.messages[0]?.id??null;
    button.hidden=!result.earlier;
  }finally{button.disabled=false;}
}));
async function loadLibrary(prefer) {
  const data=await api('library');
  if(privateGuide){
    const fixtureGames=new Set(data.games.filter(row=>row.identity.release==='synthetic fixture').map(row=>row.id));
    data.campaigns=data.campaigns.filter(row=>!fixtureGames.has(row.game));
  }
  activeProfile=data.profile;
  by('play').hidden=false;
  by('background').hidden=!activeProfile.admin||data.controls.enabled;
  const select=by('campaign');
  select.replaceChildren(new Option('Choose a campaign',''));
  for(const campaign of data.campaigns)select.add(new Option(campaign.name,campaign.id));
  let remembered;
  if(by('earlier-messages'))try{remembered=sessionStorage.getItem('guide-campaign-'+activeProfile.id);}catch{}
  const requested=prefer??remembered;
  if(data.campaigns.length)select.value=data.campaigns.find(row=>row.id===requested)?.id??data.campaigns[0].id;
  document.dispatchEvent(new CustomEvent('guide-library',{detail:data}));
  await loadCampaign();
}
by('practice').addEventListener('click',run(async()=>{
  const practice=await api('campaign.create',{game:'post-v1',practice:true,name:'Lantern Post practice'});
  await loadLibrary(practice.id);
}));
by('campaign').addEventListener('change',run(loadCampaign));
by('mode').addEventListener('change',run(async()=>{
  await api('campaign.change',{campaign:selected(),mode:by('mode').value});
  campaignChanged(selected());
}));
async function renderTurn(result,campaign,message,{onResult,submitted}={}){
  if(by('campaign').value!==campaign)return;
  const panel=by('history');
  const existing=submitted?.isConnected?submitted:[...panel.querySelectorAll('[data-submitted]')].reverse()
    .find(row=>row.dataset.submitted===message);
  if(existing)delete existing.dataset.submitted;
  else addSentMessage(panel,message,false);
  showGuide(result);
  panel.scrollTop=panel.scrollHeight;
  document.dispatchEvent(new CustomEvent('guide-turn',{detail:{result,campaign}}));
  if(onResult)await onResult(result,campaign);
  else campaignChanged(campaign);
  if(result.transport!=='deterministic')await update();
}
function addSentMessage(panel,message,pending=true){
  const row=line(panel,'You · '+message);
  row.className='chat-sent';
  if(pending)row.dataset.submitted=message;
  panel.scrollTop=panel.scrollHeight;
  return row;
}
async function sendPlayerTurn(message,{reference,chapterReference,attachment,attachmentPart,onResult,clearInput=false,useModel=by('live').checked,prepared=false,newest,stuck}={}){
  if(!message.trim())return;
  const campaign=selected();
  const composer=by('chat'), status=by('guide-work-status');
  if(composer.getAttribute('aria-busy')==='true')return;
  const input=by('message'), send=by('send-message');
  const submitted=addSentMessage(by('history'),message);
  if(attachment)document.dispatchEvent(new CustomEvent('guide-file-sent',{detail:attachment}));
  if(clearInput)input.value='';
  send.disabled=true;
  composer.setAttribute('aria-busy','true');
  if(status)status.textContent='Companion is responding…';
  const controller=new AbortController();
  const workId=crypto.randomUUID();
  const stop=by('guide-cancel-turn');
  if(stop)stop.hidden=false;
  const cancel=()=>{
    controller.abort();
    api('player.cancelWork',{id:workId}).catch(()=>{});
  };
  stop?.addEventListener('click',cancel);
  const live=document.createElement('div');
  live.className='guide-live-reply';
  const liveStatus=line(live,'Companion is thinking…','small');
  let liveBody=null, liveText='';
  if(useModel&&!attachment)by('history').append(live);
  let polling=useModel&&!attachment;
  const poll=async()=>{
    while(polling){
      await new Promise(resolve=>setTimeout(resolve,700));
      if(!polling)break;
      try{
        const state=await api('player.turnProgress',{id:workId});
        if(!polling)break;
        const why=state.note?state.note+' ':'';
        if(why)document.dispatchEvent(new CustomEvent('guide-turn-progress',{detail:{campaign,note:state.note,seconds:state.seconds}}));
        if(state.state==='researching')liveStatus.textContent=why+'Researching… '+state.seconds+'s';
        if(state.state==='writing'){
          liveStatus.textContent=why+'Writing… '+state.seconds+'s';
          if(state.text!==liveText){
            liveText=state.text;
            liveBody?.remove();
            liveBody=renderMarkdown(live,liveText);
            const panel=by('history');
            panel.scrollTop=panel.scrollHeight;
          }
        }
      }catch{ }
    }
  };
  void poll();
  const stopLive=()=>{polling=false;live.remove();};
  try{
    await requestPlayer('player.turn',{campaign,message,useModel,reference,chapterReference,attachment,attachmentPart,workId,page:by('guide-reader')?.dataset.page,stuck,...(prepared?{prepared:true,newest}:{})},
      result=>{stopLive();return renderTurn(result,campaign,message,{onResult,submitted});},controller.signal);
  }catch(error){
    if(submitted.dataset.submitted!==undefined){
      delete submitted.dataset.submitted;
      if(clearInput&&!input.value&&by('campaign').value===campaign)input.value=message;
      if(attachment&&by('campaign').value===campaign)
        document.dispatchEvent(new CustomEvent('guide-file-retry',{detail:attachment}));
      const note=controller.signal.aborted?'Request cancelled.':'The request didn’t finish. '+error.message;
      if(submitted.isConnected)line(submitted, note,'small');
    }
    if(!controller.signal.aborted)throw error;
    by('feedback').textContent='Request cancelled. Your guide and progress are still available.';
  }finally{
    stopLive();
    document.dispatchEvent(new CustomEvent('guide-turn-ended',{detail:{campaign}}));
    stop?.removeEventListener('click',cancel);
    if(stop)stop.hidden=true;
    send.disabled=false;
    composer.removeAttribute('aria-busy');
    if(status)status.textContent='';
  }
}
const recallKey='guide.sent-messages';
let recallIndex=null, recallDraft='';
const recallList=()=>{try{const list=JSON.parse(localStorage.getItem(recallKey)??'[]');return Array.isArray(list)?list:[];}catch{return [];}};
function rememberSent(message){
  const text=String(message??'').trim();
  if(!text)return;
  const list=recallList().filter(item=>item!==text);
  list.push(text);
  try{localStorage.setItem(recallKey,JSON.stringify(list.slice(-50)));}catch{}
  recallIndex=null;recallDraft='';
}
by('message').addEventListener('keydown',event=>{
  if((event.key==='ArrowUp'||event.key==='ArrowDown')&&!event.shiftKey&&!event.altKey&&!event.ctrlKey&&!event.metaKey&&!event.isComposing){
    const field=event.currentTarget, list=recallList();
    const caret=field.selectionStart===field.selectionEnd?field.selectionStart:null;
    const atTop=caret!==null&&!field.value.slice(0,caret).includes('\n');
    const atBottom=caret!==null&&!field.value.slice(caret).includes('\n');
    if(event.key==='ArrowUp'&&atTop&&list.length){
      if(recallIndex===null){recallDraft=field.value;recallIndex=list.length;}
      if(recallIndex>0){
        event.preventDefault();
        recallIndex--;field.value=list[recallIndex];
        field.setSelectionRange(field.value.length,field.value.length);
      }
      return;
    }
    if(event.key==='ArrowDown'&&atBottom&&recallIndex!==null){
      event.preventDefault();
      recallIndex++;
      if(recallIndex>=list.length){field.value=recallDraft;recallIndex=null;}
      else field.value=list[recallIndex];
      field.setSelectionRange(field.value.length,field.value.length);
      return;
    }
    return;
  }
  if(event.key!=='Enter'||event.shiftKey||event.isComposing||event.keyCode===229)return;
  event.preventDefault();
  if(!event.repeat&&!by('send-message').disabled&&by('message').value.trim())by('chat').requestSubmit();
});
by('chat').addEventListener('submit',run(()=>{
  const message=by('message').value, reference=by('chat-reference')?.dataset;
  rememberSent(message);
  return sendPlayerTurn(message,{reference:reference?.objective,
    chapterReference:reference?.chapter?{chapter:reference.chapter,anchor:reference.anchor}:undefined,
    attachment:by('guide-file-draft')?.dataset.id,attachmentPart:by('guide-file-draft')?.dataset.part,clearInput:true});
}));
by('accept').addEventListener('click',run(async()=>{
  const campaign=selected();
  await api('companion.confirm',{campaign,confirmed:true,id:proposal.id});
  by('accept').hidden=true;
  by('feedback').textContent='Confirmed.';
  campaignChanged(campaign);
}));
by('background').addEventListener('click',run(async()=>{
  await api('settings.jobs',{enabled:true});
  by('background').hidden=true;
}));
by('prepare').addEventListener('click',run(async()=>{
  const campaign=selected();
  await requestPlayer('player.prepare',{campaign,message:by('message').value,useModel:by('live').checked},
    ({id})=>showPreparation(campaign,id));
}));
async function showPreparation(campaign,id){
  const next={id,campaign}; job=next;
  by('cancel').hidden=false; by('adopt').hidden=true;
  for(let tries=0;tries<150&&job===next;tries++){
    const work=await api('job.get',{campaign,job:id});
    if(work.status==='DONE'){ by('adopt').hidden=by('campaign').value!==campaign; break; }
    if(!['QUEUED','RUNNING'].includes(work.status)) { by('feedback').textContent=work.error?.message??work.status; break; }
    await new Promise(resolve=>setTimeout(resolve,800));
  }
  if(job===next)by('cancel').hidden=true;
}
by('cancel').addEventListener('click',run(async()=>{
  await api('job.cancel',{campaign:job.campaign,job:job.id});
  job=null; by('cancel').hidden=true;
}));
by('adopt').addEventListener('click',run(async()=>{
  const campaign=selected();
  const result=await api('companion.adopt',{campaign,job:job.id});
  by('adopt').hidden=true;
  showGuide(result);
  by('history').scrollTop=by('history').scrollHeight;
  campaignChanged(campaign);
}));
document.addEventListener('DOMContentLoaded',async()=>{
  try{
    await api('library');
    by('login').hidden=true;
    by('owner').hidden=false;
    await update();
    await loadLibrary();
  }catch(error){
    if(!privateGuide){by('login').hidden=false;return;}
    try{await privateLogin();}catch{by('feedback').textContent=error.message;}
  }
},{once:true});

export { api, by, line, loadLibrary, renderTurn, requestPlayer, run, selected, sendPlayerTurn, showCheckpoint, showCustomizations };
