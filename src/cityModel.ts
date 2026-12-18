export type Coord=[number,number]; // longitude, latitude
export type Pin={id:string,n:number,label:string,xy:Coord,kind:string,done:boolean,busy:boolean,disabled:boolean};
const training:Coord[]=[[60.1064,55.0532],[60.1097,55.0515],[60.1067,55.0493],[60.1029,55.0518]];
export function pinsFor(objects:any[],demo:boolean,completed:Set<string>,going:(id:string)=>string):Pin[]{
 return objects.flatMap((o,i)=>{
  const xy:Coord|undefined=demo?training[i]:o.field?[o.field.longitude,o.field.latitude]:undefined;
  if(!xy||!xy.every(Number.isFinite)||Math.abs(xy[0])>180||Math.abs(xy[1])>90)return [];
  return [{xy,id:o._id,n:o.number??i+1,label:"Точка "+(o.number??i+1)+(o.expedition?"":" "+o.code),kind:o.kind??"cache",done:completed.has(o._id),busy:Boolean(going(o._id)),disabled:o.status!=="available"}];
 });
}
export function darkStyle(base:any){
 const src=Object.keys(base.sources).find(k=>base.sources[k].type==="vector");
 const layers=base.layers.filter((l:any)=>l.type!=="fill-extrusion"&&!(l.type==="symbol"&&(!l.layout?.["text-field"]||l["source-layer"]==="poi"))).map((l:any)=>{
  const layer=l["source-layer"],paint={...l.paint};
  if(l.type==="background")paint["background-color"]="#0c1820";
  if(l.type==="fill"){
   delete paint["fill-pattern"];
   paint["fill-color"]=layer==="water"?"#124560":layer==="building"?"#33434c":layer==="park"||layer==="landcover"?"#15342f":"#182832";
   if("fill-outline-color" in paint)paint["fill-outline-color"]="#405260";
  }
  if(l.type==="line"){
   delete paint["line-pattern"];
   paint["line-color"]=layer==="waterway"?"#286886":layer==="transportation"?
    (/cas(e|ing)|outline/i.test(l.id)?"#273541":["match",["get","class"],["primary","motorway","trunk"],"#cc9e57",["secondary","tertiary"],"#8e8067","#586974"]):"#41515d";
  }
  if(l.type==="symbol"){paint["text-color"]="#eee3c9";paint["text-halo-color"]="#0a1823";paint["text-halo-width"]=1.3;}
  return {...l,paint};
 });
 const idx=layers.findIndex((l:any)=>l.type==="symbol");
 if(src)layers.splice(idx<0?layers.length:idx,0,{
   id:"miass-volumes",type:"fill-extrusion",source:src,"source-layer":"building",minzoom:14,
   paint:{"fill-extrusion-color":["interpolate",["linear"],["coalesce",["get","render_height"],0],0,"#495969",18,"#957951",55,"#e5b469"],
    "fill-extrusion-height":["max",3,["coalesce",["get","render_height"],6]],
    "fill-extrusion-base":["coalesce",["get","render_min_height"],0],"fill-extrusion-opacity":0.95}
 });
 return {...base,layers};
}