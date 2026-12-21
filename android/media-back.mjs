// Execute the actual Java WebView expression in Chromium, without a device.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {launchFixture} from '../portable/tests/launch-fixture.mjs'
const source=await readFile(new URL('src/Portable.java',import.meta.url),'utf8')
const expression=source.split('void back() {')[1].split('evaluateJavascript(')[1].split(', result ->')[0]
const script=[...expression.matchAll(/"(?:[^"\\]|\\.)*"/g)].map(([code])=>JSON.parse(code)).join('')
const browser=await launchFixture()
try{
  const page=await browser.newPage()
  await page.setContent(`<main id="drive" data-destination="media"><section id="catalog-home">
    <button data-media-back="true" onclick="window.events.push('media')">Retour</button></section>
    <dialog open class="guuu-viewer"><button id="viewer-close" onclick="window.events.push('viewer');this.parentNode.close()">Fermer</button></dialog></main>`)
  await page.evaluate(()=>window.events=[])
  assert.equal(await page.evaluate(script),true)
  assert.equal(await page.evaluate(script),true)
  await page.locator('#catalog-home').evaluate(node=>node.hidden=true)
  assert.equal(await page.evaluate(script),false)
  assert.deepEqual(await page.evaluate(()=>window.events),['viewer','media'])
}finally{await browser.close()}
