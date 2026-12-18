import {test} from 'node:test'
import assert from 'node:assert/strict'
import {bindAppearance} from '../appearance.js'

function page(storage){
  const controls={'appearance-status':{textContent:''}}
  for(const [name,values] of Object.entries({density:['comfortable','compact'],size:['normal','large'],
    view:['list','grid'],start:['files','home','media']})){
    controls['display-'+name]=Object.assign(new EventTarget(),{options:values.map(value=>({value}))})
  }
  const dataset={}
  bindAppearance({documentElement:{dataset},getElementById:id=>controls[id]},storage)
  return {dataset,status:controls['appearance-status'],change(name,value){
    const select=controls['display-'+name]
    select.value=value
    select.dispatchEvent(new Event('change'))
    assert.deepEqual(select.options.filter(o=>o.defaultSelected).map(o=>o.value),[dataset[name]])
  }}
}
test('Réglages immédiats, réouverture et valeurs étrangères',()=>{
  const data=new Map([['guuu:default-view','invalid'],['guuu:display-size','unknown']])
  const storage=()=>({getItem:key=>data.get(key),setItem:(key,value)=>data.set(key,value)})
  const {dataset,change}=page(storage)
  assert.deepEqual(dataset,{density:'comfortable',size:'normal',view:'list',start:'files'})
  const choices={density:'compact',size:'large',view:'grid',start:'media'}
  for(const [name,value] of Object.entries(choices)) change(name,value)
  change('start','invalid')
  assert.deepEqual(dataset,choices)
  assert.equal(data.get('guuu:default-view'),'media')
  assert.deepEqual(page(storage).dataset,choices)
})
test('Accès refusé, quota et écriture silencieusement ignorée',()=>{
  const denied=()=>{throw Error()}
  for(const storage of [denied,()=>({getItem:()=>null,setItem:denied}),()=>({getItem:()=>null,setItem(){}})]){
    const {change,dataset,status}=page(storage)
    change('view','grid')
    assert.equal(dataset.view,'grid')
    assert.match(status.textContent,/Stockage local indisponible/)
  }
})
