// Marks which answers came from the real AI and which from a pretend one.
const officialProviders=new WeakSet();

export function markOfficialProvider(provider){
  officialProviders.add(provider);
  return provider;
}

export function inheritProviderEvidence(provider,source){
  if(officialProviders.has(source))officialProviders.add(provider);
  return provider;
}

export function providerEvidence(provider){
  if(officialProviders.has(provider))return 'official-provider';
  return /(?:mock|fixture|synthetic|test)/i.test(provider?.kind??'')?'mock-provider':'unverified-provider';
}
