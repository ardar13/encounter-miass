// Serve the fixed browser distribution from this app, including its license.
import {execFileSync} from "node:child_process";
import {existsSync,mkdirSync,mkdtempSync,rmSync,copyFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
const version="5.6.1", dest=resolve("public/ml-"+version);
if(!existsSync(join(dest,"maplibre-gl.js"))){
 const cwd=mkdtempSync(join(tmpdir(),"miass-map-"));
 try{
  execFileSync("npm",["pack","maplibre-gl@"+version,"--ignore-scripts","--silent"],{cwd});
  execFileSync("tar",["-xzf","maplibre-gl-"+version+".tgz","package/dist/maplibre-gl.js","package/dist/maplibre-gl.css","package/LICENSE.txt"],{cwd});
  mkdirSync(dest,{recursive:true});
  for(const file of ["LICENSE.txt","dist/maplibre-gl.css","dist/maplibre-gl.js"])copyFileSync(join(cwd,"package",file),join(dest,file.split("/").pop()));
 }finally{rmSync(cwd,{recursive:true,force:true});}
}