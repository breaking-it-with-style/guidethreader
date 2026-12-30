// In the browser: adding and looking at files.
import { api, by, line, requestPlayer, run, selected } from '/companion.js';

function button(parent,label,action){
  const item=line(parent,label,'button');
  item.type='button';
  item.addEventListener('click',run(action));
  return item;
}
const toBase64=file=>new Promise((resolve,reject)=>{
  const reader=new FileReader();
  reader.onload=()=>resolve(String(reader.result).split(',')[1]);
  reader.onerror=()=>reject(new Error('The browser couldn’t read that file.'));
  reader.readAsDataURL(file);
});
const humanPurpose={reference:'Discuss the file',resume:'Import or resume a guide',build:'Use as equipment evidence'};
const knownStates={true:'Checked',false:'Unchecked',null:'Unknown'};
function reconciliation(parent,result){
  const {fileRows,conflicts,links,remaining,notes}=result;
  const details=line(parent,'','details');
  line(details,'File summary and conflicts','summary');
  line(details,'File entries stay separate from confirmed guide progress.');
  const show=(title,entries,render)=>{
    if(!entries.length)return;
    const group=line(details,'','details');
    line(group,title+' · '+entries.length,'summary');
    group.addEventListener('toggle',()=>{
      if(!group.open||group.dataset.rendered)return;
      group.dataset.rendered='true';
      const list=line(group,'','ul');
      let shown=0;
      const more=()=>{
        for(const row of entries.slice(shown,shown+25))render(line(list,'','li'),row);
        shown+=25;
      };
      more();
      if(shown<entries.length)button(group,'Show more',event=>{more();if(shown>=entries.length)event.currentTarget.remove();});
    });
  };
  show('File conflicts',conflicts,(node,row)=>{
    line(node,row.subject,'strong');
    for(const entry of row.entries)line(node,entry.label+' · '+(entry.state===undefined?'Reported location':knownStates[entry.state])+' · '+entry.locator,'small');
  });
  show('Recorded instructions and corrections',fileRows.filter(row=>row.type==='instruction'),(node,row)=>{
    line(node,row.label,'strong');
    line(node,[row.locator,row.recordedAt,row.note].filter(Boolean).join(' · '),'small');
  });
  for(const [heading,rows] of [['Matched checklist entries',fileRows.filter(row=>row.type==='check'&&row.match)],
    ['Unmatched or custom checklist entries',fileRows.filter(row=>row.type==='check'&&!row.match)]]){
    show(heading,rows,(node,row)=>{
      line(node,row.label+' · File: '+knownStates[row.state],'strong');
      line(node,row.locator+(row.match?' · Guide: '+(row.existingState===null?'unconfirmed':knownStates[row.existingState]):' · File record'), 'small');
    });
  }
  show('Verified file notes',notes,(node,row)=>{
    line(node,row.text);
    for(const source of row.sources){
      line(node,source.label,'small');
      for(const cite of source.citations)if(cite.excerpt)line(node,cite.excerpt,'small');
    }
  });
  show('Links recorded in the file',links,(node,row)=>{
    const anchor=line(node,row.url,'a');
    anchor.href=row.url;anchor.rel='noopener noreferrer';anchor.target='_blank';
    line(node,row.locators.join(' · '),'small');
  });
  line(details,remaining.basis+' · '+remaining.total,'p');
  show('Current guide objectives still open',remaining.rows,(node,row)=>line(node,row.title+' · '+row.region+' · '+row.state));
  if(remaining.total>remaining.rows.length)line(details,'Open the guide audit for all remaining objectives.');
}

export function setupFiles(composer){
  const dialog=by('guide-files'), status=by('guide-file-status'), list=by('guide-file-list'), panel=by('guide-file-review');
  const picker=by('guide-file-picker');
  const draft=line(composer,'','div');
  draft.id='guide-file-draft';
  draft.hidden=true;
  let inView=0, currentDraft, lastSent, fullReviewPoll;
  dialog.addEventListener('close',()=>{clearInterval(fullReviewPoll);fullReviewPoll=null;});
  const drawDraft=file=>{
    currentDraft=file;
    draft.replaceChildren();
    draft.hidden=!file;
    delete draft.dataset.part;
    if(!file){delete draft.dataset.id;return;}
    draft.dataset.id=file.id;
    if(file.part)draft.dataset.part=file.part.id;
    line(draft,file.name+(file.part?' · '+file.part.label:'')+' · attached','span');
    button(draft,'Remove',()=>drawDraft(null));
  };
  const attach=button(composer,'Attach file',()=>open());
  by('guide-import-file').addEventListener('click',run(()=>open()));
  by('adventure-import-file').addEventListener('click',run(()=>open()));
  for(const item of [attach,by('guide-import-file'),by('adventure-import-file')]){item.disabled=true;item.classList.add('switched-off');}
  for(const name of ['dragenter','dragover','drop'])window.addEventListener(name,event=>{
    if(!event.dataTransfer?.types.includes('Files'))return;
    event.preventDefault();event.dataTransfer.dropEffect='none';
  });
  document.addEventListener('guide-file-open',run(event=>open(event.detail)));
  document.addEventListener('guide-file-sent',({detail})=>{
    if(currentDraft?.id===detail){lastSent=currentDraft;drawDraft(null);}
  });
  document.addEventListener('guide-file-retry',({detail})=>{
    if(!currentDraft&&lastSent?.id===detail)drawDraft(lastSent);
  });
  document.addEventListener('guide-campaign',({detail})=>{
    if(!currentDraft||currentDraft.campaign===detail)return;
    drawDraft(null);
  });
  by('campaign').addEventListener('change',()=>{
    inView++;
    if(dialog.open)dialog.close();
    drawDraft(null);
  });

  async function open(id){
    const campaign=selected(), stamp=++inView;
    panel.replaceChildren();
    status.textContent='Loading your adventure files…';
    if(!dialog.open)dialog.showModal();
    const {files}=await api('guide.attachment.list',{campaign});
    if(stamp!==inView)return;
    list.replaceChildren();
    for(const file of files)button(list,file.name,()=>display(campaign,file));
    status.textContent=files.length?'Choose a saved file or add another.':'Add a file to use it in this adventure.';
    const requested=files.find(file=>file.id===id);
    if(requested)await display(campaign,requested);
  }

  picker.addEventListener('change',run(async()=>{
    const file=picker.files[0];
    if(!file)return;
    picker.value='';
    if(file.size>48*1024*1024){status.textContent='Choose a file up to 48 MB.';return;}
    const campaign=selected(), stamp=++inView;
    picker.disabled=true;
    status.textContent='Saving the original to this adventure…';
    try{
      const stored=await api('guide.attachment.upload',{campaign,name:file.name,content:await toBase64(file)});
      if(stamp!==inView)return;
      button(list,stored.name,()=>display(campaign,stored));
      await display(campaign,stored);
    }catch(error){status.textContent=error.message;}
    finally{picker.disabled=false;}
  }));
  async function display(campaign,file){
    const stamp=++inView, params={campaign,id:file.id};
    clearInterval(fullReviewPoll);fullReviewPoll=null;
    panel.replaceChildren();
    status.textContent='';
    line(panel,file.name,'h4');
    const purposeLine=line(panel,file.purpose?'Saved as '+humanPurpose[file.purpose].toLowerCase()+'.':
      'This looks like '+file.description+'. How would you like to use it in this adventure?');
    button(panel,'Download original',async()=>{
      const result=await api('guide.attachment.original',params);
      const data=Uint8Array.from(atob(result.content),value=>value.charCodeAt(0));
      const url=URL.createObjectURL(new Blob([data],{type:'application/octet-stream'}));
      const anchor=document.createElement('a');
      anchor.download=result.name;anchor.href=url;anchor.click();setTimeout(()=>URL.revokeObjectURL(url),3000);
    });
    const review=line(panel,'','section');
    const choices=new Map();
    for(const [purpose,label] of Object.entries(humanPurpose))choices.set(purpose,button(panel,label,async()=>{
      for(const control of choices.values())control.disabled=true;
      status.textContent='Reading the file. Your progress will stay as it is until you confirm changes.';
      try{
        const result=await api('guide.attachment.process',{...params,purpose});
        if(stamp===inView)show(result);
      }finally{for(const control of choices.values())if(!file.applied)control.disabled=false;}
    }));
    function show(result){
      clearInterval(fullReviewPoll);fullReviewPoll=null;
      review.replaceChildren();
      if(result.error){status.textContent=result.error;return;}
      status.textContent=humanPurpose[result.purpose]+' · '+result.description;
      purposeLine.textContent=result.purpose==='resume'?'I found the saved guide material. Review what matches your current game.':
        result.purpose==='build'?'Use readable equipment details from this file in your next question.':'The original and its readable sections are ready to discuss.';
      for(const limit of result.limits)line(review,limit);
      if(result.visuals.length)line(review,result.visuals.length+' image or drawing references remain available in the original.');
      line(review,result.units.length+' readable sections saved.');
      if(result.links.length){
        const details=line(review,'','details');
        line(details,'Links found in the file','summary');
        for(const link of result.links)line(details,link);
      }
      if(result.units.length){
        const details=line(review,'','details');
        line(details,'Read extracted sections','summary');
        const units=line(details,'','select');
        units.setAttribute('aria-label','Attachment section');
        for(const unit of result.units)units.add(new Option(unit.label,unit.index));
        const body=line(details,'','div');
        const openUnit=async(offset=0,clear=true)=>{
          const part=await api('guide.attachment.unit',{...params,unit:Number(units.value),offset});
          if(clear)body.replaceChildren();
          line(body,part.text,'pre');
          if(part.links.length)for(const link of part.links)line(body,link);
          if(part.next!==null)button(body,'Read more of this section',async event=>{
            event.currentTarget.remove();
            await openUnit(part.next,false);
          });
        };
        button(details,'Read section',()=>openUnit());
        units.addEventListener('change',run(()=>openUnit()));
      }
      const full=line(review,'','section');
      void api('guide.attachment.analysis',params).then(value=>{
        if(stamp===inView&&dialog.open)showFull(value);
      }).catch(()=>{});
      function showFull(value){
        full.replaceChildren();
        const {plan,run}=value;
        const parts=plan.text+plan.visuals;
        if(!parts&&!plan.gaps.length)return;
        line(full,'Entire file review','h5');
        if(!parts){for(const gap of plan.gaps)line(full,gap);return;}
        if(!run)line(full,parts+' supported parts. Your connected plan receives them in order. Each part may use one reading call and one review call. If plan usage stops the review, your completed parts stay saved.');
        if(run){
          const reviewed=run.parts.filter(row=>row.status==='reviewed').length;
          const gaps=run.parts.filter(row=>row.status==='gap').length+plan.gaps.length;
          const progress=line(full,reviewed+' of '+parts+' parts with verified file notes'+(gaps?' · '+gaps+' gaps':'')+'.');
          progress.setAttribute('role','status');
          if(run.notice)line(full,run.notice);
          if(run.reconciliation)reconciliation(full,run.reconciliation);
          const details=line(full,'','details');
          line(details,'Open reviewed notes and coverage','summary');
          for(const row of run.parts){
            const group=line(details,'','details');
            line(group,row.label+' · '+row.status,'summary');
            if(row.reason)line(group,row.reason);
            for(const note of row.notes??[])line(group,note.text);
          }
          for(const gap of plan.gaps)line(details,gap);
        }
        if(run?.state==='reading'){
          button(full,'Pause file review',()=>api('player.cancelWork',{id:run.workId}));
          if(!fullReviewPoll)fullReviewPoll=setInterval(async()=>{
            if(!dialog.open||stamp!==inView){clearInterval(fullReviewPoll);fullReviewPoll=null;return;}
            try{
              const latest=await api('guide.attachment.analysis',params);
              if(stamp===inView&&dialog.open&&JSON.stringify(value.run)!==JSON.stringify(latest.run))showFull(latest);
            }catch{ }
          },1700);
          return;
        }
        clearInterval(fullReviewPoll);fullReviewPoll=null;
        if(run?.state==='complete'&&!run.parts.some(row=>row.status==='gap'))return;
        button(full,run?.state==='paused'?'Resume file review':run?.state==='complete'?'Review unresolved parts':'Review entire file with ChatGPT',async()=>{
          await requestPlayer('player.turn',{campaign,attachment:file.id,attachmentScope:'entire',workId:crypto.randomUUID(),useModel:true,
            retryFileGaps:run?.state==='complete',message:run?.request??'Review the entire file for '+humanPurpose[result.purpose].toLowerCase()+
              '. Keep notes grounded in each part and keep checklist status as written.'},value=>{
            if(stamp===inView&&dialog.open&&value.plan)showFull(value);
          });
        });
      }
      if(result.purpose!=='resume'){
        let selection;
        if(result.inlineMedia){
          const label=line(review,'Visual review selection ','label');
          selection=line(label,'','select');
          const parts=result.parts??[];
          for(const part of parts)selection.add(new Option(part.label+' · '+part.status,part.id));
          selection.value=(parts.find(part=>part.status==='unreviewed')??parts[0])?.id??'';
          line(review,'A connected message sends the selected visual material to ChatGPT. The status records whether a reply used details from each part.');
        }
        button(review,'Attach to next message',()=>{
          drawDraft({...file,campaign,part:result.parts?.find(item=>item.id===selection?.value)});
          dialog.close();
          if(!composer.hidden)by('message').focus();
        });
        return;
      }
      if(result.conflicts?.length){
        const conflicts=line(review,'','details');
        line(conflicts,result.conflicts.length+' differences to confirm against your game','summary');
        for(const group of result.conflicts){
          const section=line(conflicts,'','section');
          line(section,group.subject,'strong');
          for(const item of group.entries)line(section,item.label+' · '+item.locator+(Object.hasOwn(item,'state')?' · '+knownStates[item.state]:''));
        }
      }
      if(result.applied){
        file.applied=result.applied;
        line(review,'Import saved. '+result.applied.observations+' confirmed checklist entries and '+
          result.applied.instructions+' guide instructions added.'+(result.applied.location?' Current area from the import: '+result.applied.location+'.':''));
        button(review,'Open your next checkpoint',()=>{dialog.close();document.dispatchEvent(new CustomEvent('guide-resume-import'));});
      }
      if(!result.entries.length){line(review,'I didn’t find explicit checklist states or current-area notes. The full extracted text is available above.');return;}
      const eligible=result.entries.some(row=>row.eligible);
      if(eligible)line(review,'Select the entries you can confirm. You can return and review another group later.');
      const form=line(review,'','form'), rows=line(form,'','ul');
      for(const entry of result.entries){
        const li=line(rows,'','li'), label=line(li,'','label');
        if(entry.eligible){
          const check=line(label,'','input');
          check.type=entry.type==='location'?'radio':'checkbox';
          check.name=entry.type==='location'?'location':'entry';
          check.value=entry.index;
        }
        label.append(document.createTextNode((entry.type==='check'?knownStates[entry.state]+' · ':'')+entry.label+' · '+entry.locator));
        line(li,entry.note,'small');
      }
      if(!eligible)return;
      const apply=line(form,'Apply confirmed entries','button');
      apply.type='submit';
      form.addEventListener('submit',run(async()=>{
        const rows=[...new FormData(form).values()].map(Number);
        if(!rows.length){status.textContent='Choose the entries you can confirm first.';return;}
        apply.disabled=true;
        try{
          await api('guide.attachment.apply',{...params,rows,expected:result.revision});
          if(stamp!==inView)return;
          const recorded=await api('guide.attachment.review',params);
          show(recorded);
          document.dispatchEvent(new CustomEvent('guide-campaign',{detail:campaign}));
        }catch(error){status.textContent=error.message;}
        finally{apply.disabled=false;}
      }));
    }
    if(file.purpose)show(await api('guide.attachment.review',params));
    if(file.applied)for(const control of choices.values())control.disabled=true;
  }
}
