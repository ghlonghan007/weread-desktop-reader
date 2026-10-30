'use strict';
const fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process');
const root=path.join(__dirname,'..'),source=path.join(root,'native/ocr.swift'),target=path.join(root,'work/native/weread-ocr');
if(process.platform==='darwin'){
 fs.mkdirSync(path.dirname(target),{recursive:true});
 if(!fs.existsSync(target)||fs.statSync(source).mtimeMs>fs.statSync(target).mtimeMs){
  execFileSync('/usr/bin/swiftc',['-O',source,'-o',target],{stdio:'inherit'});
 }
}
