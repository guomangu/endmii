// The same checks run in Chromium and the real Linux WebKit view.
export async function continuous(video,{width,height}){
  const delay=()=>new Promise(resolve=>setTimeout(resolve,150))
  const canvas=document.createElement('canvas')
  canvas.width=128; canvas.height=120
  const context=canvas.getContext('2d',{willReadFrequently:true})
  const started=performance.now()
  let last=0, advanced=started, blue=false
  for(;;){
    await delay()
    const time=video.currentTime, now=performance.now()
    const fail=reason=>{throw Error(reason+' '+[time.toFixed(2),video.readyState,video.error?.code])}
    if(video.error) fail('decode')
    if(time>last+.03){last=time;advanced=now}
    if(now-advanced>10000 || now-started>40000) fail('stall')
    if(video.paused || video.seeking || video.readyState<2 || time<.3) continue
    if(video.videoWidth!==width || video.videoHeight!==height) fail('dimensions')
    if(blue && time<16) continue
    context.drawImage(video,0,0)
    const [red,,b]=context.getImageData(48,20,1,1).data
    if(time<10 && b>180 && red<80){blue=true;continue}
    if(time<16) continue
    if(!blue || red<180 || b>80 || now-started<15000) fail('progress')
    const stripe=context.getImageData(16,90,64,1).data
    for(let i=0;i<64;i++){
      const value=stripe[i*4+1]
      if(i%8<4?value<175:value>80) fail('contrast')
    }
    return time
  }
}
