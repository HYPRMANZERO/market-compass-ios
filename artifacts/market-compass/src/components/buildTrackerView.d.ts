export function mountBuildTracker(root:HTMLElement, options:{load:()=>Promise<unknown>,exit?:()=>void,settings?:()=>void,standaloneUrl?:string}):()=>void;
