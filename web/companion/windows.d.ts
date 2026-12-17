export function attachWindow(media:HTMLMediaElement,fetchBytes:(start:number)=>Promise<ArrayBuffer>,fail:(message:string)=>void):()=>void
export function systemPlayback(media:HTMLMediaElement,close:()=>void):()=>void
export function canRoute(media?:HTMLMediaElement):boolean
export function routeMedia(media:HTMLMediaElement):Promise<boolean>
