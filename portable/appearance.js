// Device-only presentation preferences. No account identifiers or remote writes.
const settings=[
  ['density','guuu:display-density',['comfortable','compact']],
  ['size','guuu:display-size',['normal','large']],
  ['view','guuu:display-view',['list','grid']],
  ['start','guuu:default-view',['files','home','media']]
]

export function bindAppearance(page,storage=()=>globalThis.localStorage){
  const root=page.documentElement
  let status=page.getElementById('appearance-status')
  const category=page.getElementById('category-appearance')
  if(!status && category){
    status=page.createElement('p')
    status.id='appearance-status'
    status.setAttribute('role','status')
    category.append(status)
  }
  const unavailable=new Set()
  function saved(name,ok){
    if(ok) unavailable.delete(name)
    else unavailable.add(name)
    if(status) status.textContent=unavailable.size?
      'Stockage local indisponible. Certains réglages ne seront pas conservés après fermeture.':''
  }
  for(const [name,key,allowed] of settings){
    const select=page.getElementById('display-'+name)
    if(!select) continue
    function apply(value){
      const choice=allowed.includes(value)?value:allowed[0]
      root.dataset[name]=select.value=choice
      // Account forms can reset independently of local display preferences.
      for(const option of select.options) option.defaultSelected=option.value===choice
    }
    let initial
    try { initial=storage().getItem(key) }
    catch { saved(name,false) }
    apply(initial)
    select.addEventListener('change',()=>{
      if(!allowed.includes(select.value)){
        apply(root.dataset[name])
        return
      }
      const choice=select.value
      apply(choice)
      try {
        const store=storage()
        store.setItem(key,choice)
        saved(name,store.getItem(key)===choice)
      }catch{saved(name,false)}
    })
  }
}

if(typeof document!=='undefined') bindAppearance(document)
