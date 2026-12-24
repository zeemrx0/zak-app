/** Enumerate agent payload files by explicitly selected kit. */
const fs=require("fs");
const path=require("path");
const {hashBytes}=require("./install-lock");
const {ITEM_NAME,agentName,listKits,kitResources}=require("../../shared/kit-layout");
const {sourceKits}=require("../shared/kit-source");
const NOISE=new Set([".DS_Store",".git","node_modules"]);
function* walkFiles(dir){if(!fs.existsSync(dir))return;const entries=fs.readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name));for(const entry of entries){if(NOISE.has(entry.name))continue;const abs=path.join(dir,entry.name);const stat=fs.lstatSync(abs);if(stat.isSymbolicLink())continue;if(stat.isDirectory())yield* walkFiles(abs);else if(stat.isFile())yield abs;}}
function hashFile(abs){return hashBytes(fs.readFileSync(abs));}
function sourceFile(kitDir,abs,kit){return {hash:hashFile(abs),kit,srcAbs:abs};}
// Loose files, dot files, README.md and unnamed agents in rules or agents are documentation, not items.
function isContent(kind,parts,abs){
  if(kind==="skills")return parts.length>1&&!parts[0].startsWith(".");
  const name=parts[parts.length-1],markdown=name.endsWith(".md");
  if(parts.some(part=>part.startsWith("."))||name.toLowerCase()==="readme.md"||(parts.length===1&&!markdown))return false;
  return kind!=="agents"||!markdown||!!agentName(fs.readFileSync(abs,"utf8"));
}
// Item names, and every name under a nested rule, reach paths, locks and the Codex hook text.
function assertNames(kind,parts,abs){
  const names=kind==="rules"&&parts[parts.length-1].endsWith(".md")?parts:parts.slice(0,1);
  const bad=names.find(name=>!ITEM_NAME.test(name));
  if(bad!==undefined)throw new Error(`invalid item name ${JSON.stringify(bad)} in ${abs}: names match ${ITEM_NAME.source.slice(1,-1)}`);
}
function kitFiles(kitDir,kit){const out={};const resources=kitResources(kitDir,kit);for(const sub of ["rules","skills","agents"]){if(!resources[sub])continue;for(const abs of walkFiles(resources[sub])){const rel=path.relative(resources[sub],abs).split(path.sep).join("/");const parts=rel.split("/");if(!isContent(sub,parts,abs))continue;assertNames(sub,parts,abs);out[sub+"/"+rel]=sourceFile(kitDir,abs,kit);}}return out;}
// macOS folds letter case, so two such names would be one file or folder there.
function assertNoCaseClash(rels){const seen=new Map();for(const rel of rels){const parts=rel.split("/");for(let i=1;i<=parts.length;i++){const prefix=parts.slice(0,i).join("/"),key=prefix.toLowerCase();if(seen.has(key)&&seen.get(key)!==prefix)throw new Error(`names differ only by letter case: ${seen.get(key)} and ${prefix}`);seen.set(key,prefix);}}}
function availableKits(kitDir){return sourceKits(listKits(kitDir));}
function computePayload(kitDir,kits=[],selectedResources){const payload={};for(const kit of new Set(kits))for(const [dest,meta] of Object.entries(kitFiles(kitDir,kit))){if(payload[dest])throw new Error("payload collision at "+dest);payload[dest]=meta;}assertNoCaseClash(Object.keys(payload));return require("../shared/resource-selection").filterResources(payload,selectedResources);}
module.exports={walkFiles,kitFiles,availableKits,computePayload,hashFile};
