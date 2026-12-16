// Ce proxy TLS de test ne résout aucun nom, ne contacte que le relais éphémère
// et n’enregistre ni les requêtes ni les URL du profil jetable.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { X509Certificate, createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { request } from 'node:http';
import { createServer } from 'node:https';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

export async function checkGateway({click,execute,until,progress}) {
  assert.equal(process.env.GUUU_ISOLATED, '1');
  assert.match(process.cwd(), /^\/dev\/shm\/guuu-full\.[a-zA-Z0-9]+$/);
  const gateway = fileURLToPath(new URL('../../gateway/guuu.py', import.meta.url));
  const child = spawn('python3', ['-I', '-B', gateway, '--port', '0'], {stdio:['ignore','pipe','ignore']});
  let tls, browser;
  try {
    const [line] = await once(child.stdout, 'data', { signal: AbortSignal.timeout(10000) });
    const port = Number(line);
    assert.ok(port > 0 && port < 65536);
    execFileSync('openssl', ['req','-x509','-newkey','rsa:2048','-nodes','-days','1',
      '-subj','/CN=guuu.fr','-addext','subjectAltName=DNS:guuu.fr','-keyout','tls.key','-out','tls.pem'],
      { stdio:'ignore' });
    const cert = readFileSync('tls.pem');
    const spki = new X509Certificate(cert).publicKey.export({format:'der',type:'spki'});
    const pin = createHash('sha256').update(spki).digest('base64');
    tls = createServer({cert,key:readFileSync('tls.key')}, (incoming,out) => {
      if (incoming.headers.host !== 'guuu.fr' || !incoming.url.startsWith('/')) return out.destroy();
      const headers = {...incoming.headers,'x-forwarded-proto':'https',connection:'close'};
      const relay = request({hostname:'127.0.0.1',port,path:incoming.url,method:incoming.method,headers}, response => {
        out.writeHead(response.statusCode,response.headers);
        response.pipe(out);
      });
      relay.on('error', () => out.destroy());
      incoming.pipe(relay);
    });
    tls.listen(0,'127.0.0.1');
    await once(tls,'listening');
    browser = await chromium.launch({args:[
      '--host-resolver-rules=MAP guuu.fr 127.0.0.1:' + tls.address().port + ',MAP * ~NOTFOUND',
      '--ignore-certificate-errors-spki-list=' + pin, '--no-proxy-server'
    ]});
    const page = await browser.newPage({viewport:{width:360,height:800}});
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on('pageerror', () => errors.push('script'));
    page.on('request', r => {
      const url = new URL(r.url());
      if (url.protocol !== 'about:' && (url.origin !== 'https://guuu.fr' || url.search)) errors.push('requête');
    });
    progress('accueil HTTPS sans lien');
    await page.goto('https://guuu.fr/');
    await page.locator('.gate').waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    progress('autorisation distincte depuis le bureau');
    assert.ok(await execute("return document.querySelector('#remote-start')?.disabled"));
    await click('#remote-consent');
    assert.ok(await execute("return document.querySelector('#web-start')?.disabled"));
    await click('#remote-start');
    const link = await until(() => execute("return document.querySelector('#remote-url')?.value || ''"));
    assert.ok(/^https:\/\/guuu\.fr\/#[a-f0-9]{64}$/.test(link));
    progress('chargement Vue via le proxy HTTPS privé');
    await page.goto('about:blank');
    const list = page.waitForResponse(r => r.url() === 'https://guuu.fr/api/list');
    await page.goto(link);
    progress('montage Vue');
    await page.locator('#web-end').waitFor();
    progress('retrait du fragment');
    assert.ok(page.url() === 'https://guuu.fr/');
    progress('lecture du dossier distant');
    const response = await list;
    progress('réponse du catalogue ' + response.status());
    assert.ok(response.ok());
    await page.locator('.list .row').filter({hasText:'DossierBureau'}).waitFor();
    assert.equal(await page.locator('#remote-url,#remote-start,#web-start').count(),0);
    progress('exclusion des requêtes tierces et erreurs de script');
    assert.deepEqual(errors,[]);
    progress('fermeture du relais et refus du lien expiré');
    await click('#remote-stop');
    await until(() => execute("return !!document.querySelector('#remote-start:disabled')"));
    await page.goto('about:blank');
    await page.goto(link);
    await page.getByText(/Accès impossible/).waitFor();
    assert.equal(await page.locator('.row').count(),0);
    console.log('Relais HTTPS sur boucle locale, session distante et révocation validés.');
  } finally {
    await browser?.close();
    tls?.close();
    tls?.closeAllConnections();
    child.kill();
  }
}
