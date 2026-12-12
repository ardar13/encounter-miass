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
if(!existsSync(join(dest,"footprints.js"))){
 const cwd=mkdtempSync(join(tmpdir(),"miass-vector-"));
 try{
  execFileSync("npm",["install","--prefix",cwd,"--ignore-scripts","--no-audit","--no-fund","@mapbox/vector-tile@2.0.4","pbf@4.0.1"],{cwd});
  const {buildSync}=await import("esbuild");
  buildSync({stdin:{resolveDir:cwd,contents:`
   import {VectorTile} from "@mapbox/vector-tile";
   import Pbf from "pbf";
   window.miassShapes=(bytes,x,y,z)=>{
    const layer=new VectorTile(new Pbf(new Uint8Array(bytes))).layers.building;
    const buildings=[];
    if(layer)for(let i=0;i<layer.length;i++){
      const f=layer.feature(i),g=f.toGeoJSON(x,y,z).geometry;
      if(g.type!=="Polygon"&&g.type!=="MultiPolygon")continue;
      for(const rings of (g.type==="Polygon"?[g.coordinates]:g.coordinates))
       buildings.push({rings,h:Number(f.properties.render_height)||6});
    }
    return buildings;
   };
  `},bundle:true,minify:true,outfile:join(dest,"footprints.js")});
  for(const name of ["@mapbox/vector-tile","@mapbox/point-geometry","pbf","ieee754"]){
    for(const file of ["LICENSE","LICENSE.txt","LICENSE.md"]){
      const path=join(cwd,"node_modules",name,file);
      if(existsSync(path))copyFileSync(path,join(dest,name.split("/").pop()+"-license.txt"));
    }
  }
 }finally{rmSync(cwd,{recursive:true,force:true});}
}