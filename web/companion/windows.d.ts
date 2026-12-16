export function attachWindow(media:HTMLMediaElement,fetchBytes:(start:number)=>Promise<ArrayBuffer>,fail:(message:string)=>void):()=>void
