// Keep interception installed until the target is gone. Removing the last
// handler while a page is alive could send a late request to the real network.
const guards=new WeakMap()

export async function guardRoutes(page,handler){
  if(guards.has(page))throw Error('Routage déjà installé')
  const state={pending:new Set(),errors:[],closing:null}
  guards.set(page,state)
  await page.route('**/*',route=>{
    const closing=!!state.closing
    const task=Promise.resolve().then(()=>closing?route.abort():handler(route)).catch(async error=>{
      state.errors.push(error)
      // A failed fetch must not leave the intercepted request hanging.
      if(!closing){
        try{await route.abort()}catch(abortError){state.errors.push(abortError)}
      }
    }).finally(()=>state.pending.delete(task))
    state.pending.add(task)
    return task
  })
}

async function drain(state){
  while(state.pending.size)await Promise.all(state.pending)
}

export async function closeRouted(page){
  const state=guards.get(page)
  if(!state)throw Error('Page sans routage protégé')
  // Set the gate synchronously, before yielding even if there is no work yet.
  state.closing??=Promise.resolve().then(async()=>{
    await drain(state)
    try{await page.close()}catch(error){state.errors.push(error)}
    // Include late aborts that arrived while the target was closing.
    await drain(state)
    if(state.errors.length)throw new AggregateError(state.errors,'Échec du routage ou de la fermeture')
  })
  return state.closing
}

export async function closeRoutes(browser){
  const pages=browser.contexts().flatMap(context=>context.pages()).filter(page=>guards.has(page))
  const results=await Promise.allSettled(pages.map(closeRouted))
  const errors=results.filter(result=>result.status==='rejected').flatMap(result=>
    result.reason instanceof AggregateError?result.reason.errors:[result.reason])
  try{await browser.close()}catch(error){errors.push(error)}
  if(errors.length)throw new AggregateError(errors,'Échec de fermeture du navigateur de test')
}
