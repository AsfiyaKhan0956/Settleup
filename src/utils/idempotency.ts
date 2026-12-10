export function persistentIdempotencyKey(scope:string):string{
  const storageKey=`settleup:idempotency:${scope}`;
  const existing=window.localStorage.getItem(storageKey);
  if(existing)return existing;
  const key=crypto.randomUUID();
  window.localStorage.setItem(storageKey,key);
  return key;
}

export function clearPersistentIdempotencyKey(scope:string):void{
  window.localStorage.removeItem(`settleup:idempotency:${scope}`);
}
