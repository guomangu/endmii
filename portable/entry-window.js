// Keep names, checkboxes and primary buttons in document order. Only secondary
// actions move in and out of the window, including on variable-height grid cards.
export function entryWindow(root, enabled, signal) {
  const builders=new Map(), visible=new Set()
  let stopped=false, focused, previous, last
  const mount=row=>{
    if(stopped || signal?.aborted || !builders.has(row) || row.hasAttribute('data-mounted')) return
    builders.get(row)()
    row.toggleAttribute('data-mounted',true)
    row.style.minHeight=''
  }
  function release(row,height){
    if(!row || row===last || visible.has(row) || row===focused || row===previous ||
       !row.hasAttribute('data-mounted') || row.contains(document.activeElement)) return
    // Preserve the measured height to avoid collapsing rows above the viewport.
    if(height>0) row.style.minHeight=height+'px'
    const open=row.querySelector('.open')
    while(open.nextElementSibling) open.nextElementSibling.remove()
    row.removeAttribute('data-mounted')
  }
  function focus(event){
    const row=event.target.closest('.entry,nav')
    const old=[focused,previous]
    focused=row
    previous=row?.previousElementSibling
    mount(focused)
    mount(previous) // Shift+Tab may enter the previous row at its last action.
    for(const node of old) if(node && !visible.has(node)) release(node,node.offsetHeight)
  }
  const observer=enabled && typeof IntersectionObserver==='function' ?
    new IntersectionObserver(records=>{
      if(stopped || signal?.aborted) return
      for(const {target,isIntersecting,boundingClientRect} of records){
        if(isIntersecting){
          visible.add(target)
          mount(target)
        }else{
          visible.delete(target)
          release(target,boundingClientRect.height)
        }
      }
    },{rootMargin:'320px 0px'}) : null
  root.toggleAttribute('data-windowed',!!observer)
  if(observer) root.addEventListener('focusin',focus)
  function stop(){
    stopped=true
    observer?.disconnect()
    signal?.removeEventListener('abort',stop)
    root.removeEventListener('focusin',focus)
    builders.clear()
    visible.clear()
    focused=previous=last=undefined
  }
  signal?.addEventListener('abort',stop,{once:true})
  return {
    add(row,build){
      if(!observer){build();return}
      builders.set(row,build)
      observer.observe(row)
      if(builders.size<=5) mount(row)
    },
    finish(){
      // Backward keyboard entry from outside the list must reach its final action.
      last=root.lastElementChild
      mount(last)
    },
    mount,stop
  }
}
