// Injected in the private Drive top frame. Only native window-state events
// set the public state, never the request itself.
(()=>{
  const token='__CAP__', root='__ROOT__', allowed=()=>window===window.top && location.href===root
  if(!allowed()) return
  const post=window.webkit.messageHandlers.guuuFullscreen.postMessage.bind(window.webkit.messageHandlers.guuuFullscreen)
  let active=false
  Object.defineProperties(window,{
    guuuFullscreen:{value:value=>{
      if(!allowed() || typeof value!=='boolean') throw new TypeError()
      post(token+(value?':true':':false'))
    }},
    guuuFullscreenActive:{get:()=>active},
    guuuFullscreenState:{value:(cap,value)=>{
      if(!allowed() || cap!==token || typeof value!=='boolean' || value===active) return
      active=value
      window.dispatchEvent(new CustomEvent('guuu-fullscreen',{detail:active}))
    }}
  })
})()
