// Use the already installed Vite build tool. Do not rely on a transitive
// esbuild executable being linked into the workspace's command path.
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const require=createRequire(resolve('artifacts/market-compass/package.json'));
const {build}=await import(pathToFileURL(require.resolve('vite')).href);
await build({configFile:false,root:process.cwd(),logLevel:'warn',build:{target:'es2022',outDir:'.cv-browser-dist',emptyOutDir:true,minify:false,lib:{entry:resolve('tests/compact-vault-browser-fixture.ts'),formats:['es'],fileName:()=> 'fixture.js'}}});
