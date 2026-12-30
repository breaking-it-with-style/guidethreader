// The questions at the start of a guide, and the rules for this run that come out of them.
const setupKey=campaign=>'phase4c.setup.'+campaign;
const settingsKey=campaign=>'phase4c.run-settings.'+campaign;
export const RUN_SETTINGS_MARKER='<<<RUN SETTINGS>>>';
const SETTINGS_LIMIT=1_000_000;
const KEEP_PREVIOUS=50;

export const setupState=(db,campaign)=>db.setting(setupKey(campaign))?.state??null;

export function readRunSettings(db,campaign){
  const saved=db.setting(settingsKey(campaign));
  return typeof saved?.text==='string'?saved:null;
}

const correctionsKey=campaign=>'guide.corrections.'+campaign;
export const correctionsOf=(db,campaign)=>db.setting(correctionsKey(campaign))??[];
export const saveCorrections=(db,campaign,rules)=>db.set(correctionsKey(campaign),[...new Set(rules)]);

export function saveRunSettings(db,campaign,text){
  const value=String(text??'').trim().slice(0,SETTINGS_LIMIT);
  if(!value)return null;
  const old=readRunSettings(db,campaign);
  if(old?.text===value)return old;
  const saved={text:value,updated:Date.now(),
    previous:old?[{text:old.text,updated:old.updated},...(old.previous??[])].slice(0,KEEP_PREVIOUS):[]};
  db.set(settingsKey(campaign),saved);
  return saved;
}

export function splitRunSettings(reply){
  const value=String(reply??'');
  const lines=value.split('\n');
  const start=lines.findIndex(row=>row.trim()===RUN_SETTINGS_MARKER);
  if(start<0)return {reply:value,settings:null};
  let end=lines.findIndex((row,index)=>index>start&&/^<<<[A-Z][A-Z ]*(?::[^<>]*)?>>>\s*$/u.test(row.trim()));
  if(end<0)end=lines.length;
  const settings=lines.slice(start+1,end).join('\n').trim();
  return {reply:[...lines.slice(0,start),...lines.slice(end)].join('\n').trim(),settings:settings||null};
}

function greeting(game,adventure){
  const title=game?.identity?.title??adventure.name;
  return 'Before I write any of the guide, let\'s set up this run of '+title+' so it\'s exactly how you want it, and I\'ll keep to it for the whole playthrough.\n\n'+
    'Tell me about the run in your own words: your difficulty and version or DLC, what you\'re going for (story, 100%, trophies, a challenge), '+
    'how detailed you want each section, how you want collectibles, levels and builds handled, and how careful to be with spoilers. '+
    'If you have rules or a handoff from another chat, paste it or attach the file.\n\n'+
    'I\'ll look up what this game offers and ask about anything that matters. When we\'re done I\'ll show you the run settings to confirm, then start the guide. '+
    'You can change any of it later just by telling me. Want to skip setup? Just say so and I\'ll start right away.';
}

export function openSetup(db,profile,campaign){
  const adventure=db.campaign(profile,campaign);
  const existing=db.setting(setupKey(campaign));
  if(existing)return {state:existing.state};
  const spoken=db.get(`SELECT 1 AS yes FROM history WHERE campaign=? AND (kind LIKE 'phase4c.%' OR kind LIKE 'phase4b.%') LIMIT 1`,campaign);
  if(spoken)return {state:null};
  return db.tx(()=>{
    db.set(setupKey(campaign),{state:'open',opened:Date.now()});
    db.history(campaign,'guide','phase4c.setup',greeting(db.game(adventure.game),adventure));
    return {state:'open'};
  });
}

export function closeSetup(db,campaign){
  const saved=db.setting(setupKey(campaign));
  if(saved?.state==='open')db.set(setupKey(campaign),{...saved,state:'done',closed:Date.now()});
}

export const runSetupView=(db,campaign)=>{
  const settings=readRunSettings(db,campaign);
  return {setup:setupState(db,campaign),settings:settings?{text:settings.text,updated:settings.updated}:null};
};
