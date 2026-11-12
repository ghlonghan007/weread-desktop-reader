'use strict';
const {packager}=require('@electron/packager');
const path=require('node:path');
const fs=require('node:fs');
const zipDir=path.join(__dirname,'../work/electron-download');
const file=`electron-v${require('electron/package.json').version}-${process.platform}-${process.arch}.zip`;
if(fs.existsSync(path.join(zipDir,file))){
 const actual=require('node:crypto').createHash('sha256').update(fs.readFileSync(path.join(zipDir,file))).digest('hex');
 if(actual!==require('electron/checksums.json')[file])throw new Error('Electron archive checksum mismatch');
}

packager({dir:path.join(__dirname,'..'),out:path.join(__dirname,'../dist'),name:'WereadReaderPreview',appBundleId:'local.weread.reader.preview',platform:process.platform,arch:process.arch,overwrite:true,prune:true,extraResource:process.platform==='darwin'?[path.join(__dirname,'../work/native/weread-ocr'),path.join(__dirname,'../desktop/breeze-worker.py')]:[],
 ignore:[/^\/\.git($|\/)/,/^\/\.codex($|\/)/,/^\/work($|\/)/,/^\/tests($|\/)/,/^\/docs($|\/)/,/^\/openspec($|\/)/,/^\/dist($|\/)/,/^\/1\.html$/],
 electronZipDir:fs.existsSync(path.join(zipDir,file))?zipDir:undefined,osxSign:false}).then(paths=>console.log('Local desktop bundle created:',paths.join(', '))).catch(error=>{console.error(error.message);process.exitCode=1;});
