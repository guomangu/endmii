import assert from 'node:assert/strict'
import {writeFileSync} from 'node:fs'

export async function recoveryProject(page,linked,fresh){
  const task='Planification 731',meeting='Planification 364'
  const card=page.locator('#project-board button[data-id]',{hasText:task})
  const saved=()=>page.locator('#project-form').waitFor({state:'hidden'})
  const result=hasText=>page.locator('#project-link-result',{hasText}).waitFor()
  if(!fresh){
    writeFileSync(linked,'FICHIER_LIE_731',{flag:'wx',mode:0o600})
    await page.click('#project-create summary')
    await page.fill('#project-name','Planification')
    await page.click('#project-init')
    await page.click('#project-new')
    await page.fill('#project-title',task)
    await page.selectOption('#project-assignee','alice')
    await page.click('#project-save')
    await saved()
  }
  await card.waitFor()
  await page.fill('#agenda-month','2032-04')
  await page.dispatchEvent('#agenda-month','change')
  if(!fresh){
    await page.click('#agenda-new')
    await page.fill('#agenda-title',meeting)
    await page.fill('#agenda-start','2032-04-06T09:00')
    await page.fill('#agenda-end','2032-04-06T10:00')
    await page.selectOption('#agenda-freq','DAILY')
    await page.fill('#agenda-count','3')
    await page.fill('#agenda-interval','1')
    await page.click('#agenda-save')
    await page.locator('#agenda-message',{hasText:'Agenda enregistré'}).waitFor()
  }
  const occurrences=page.locator('.agenda-event[data-uid]',{hasText:meeting})
  await occurrences.nth(2).waitFor()
  assert.equal(await occurrences.count(),3)
  assert.equal(await occurrences.evaluateAll(nodes=>new Set(nodes.map(n=>n.dataset.uid)).size),1)
  assert.equal(await occurrences.locator('.agenda-move').count(),3)
  await card.click()
  assert.equal(await page.inputValue('#project-assignee'),'alice')
  if(!fresh){
    await page.setInputFiles('#project-link-file',linked)
    page.once('dialog',dialog=>dialog.accept())
    await page.click('#project-link-attach')
    await result('Version associée.')
    return
  }
  // Same length and filename, one altered byte, never overwrite the original.
  await page.setInputFiles('#project-link-file',{name:'linked.txt',mimeType:'text/plain',buffer:Buffer.from('FICHIER_LIE_732')})
  await page.click('#project-link-open')
  await result('Fichier différent.')
  await page.setInputFiles('#project-link-file',linked)
  await page.click('#project-link-open')
  await result('Fichier identique.')
  await page.selectOption('#project-status','doing')
  await page.click('#project-save')
  await saved()
  await card.click()
  assert.equal(await page.inputValue('#project-status'),'doing')
}
