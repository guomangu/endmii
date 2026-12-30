import {mountPdf} from './pdf.js'

// In the sandbox self.origin is opaque. Pin the parent to the served URL.
const url=new URL(location.href)
const team=window.parent!==window && url.pathname==='/team-pdf.html' &&
  url.protocol==='http:' && url.hostname==='127.0.0.1' && url.port &&
  url.href===url.origin+'/team-pdf.html'
mountPdf(document.querySelector('main'),team ? url.origin : null)
