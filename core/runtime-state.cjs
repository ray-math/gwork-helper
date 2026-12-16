'use strict';
const fs=require('node:fs');
const path=require('node:path');

// Source/profile/DPAPI files remain in the project. Only mutable coordination
// files use this explicitly configured local state directory.
function getRuntimeStateRoot(root){
  const project=path.resolve(root),file=path.join(project,'private','runtime-state.json');
  let value;
  try{value=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));}
  catch(error){if(error.code==='ENOENT')return project;throw Object.assign(new Error('Invalid runtime state configuration'),{code:'RUNTIME_STATE_CONFIG_INVALID'});}
  if(!value||Object.keys(value).sort().join(',')!=='stateRoot,version'||value.version!==1||typeof value.stateRoot!=='string'
    ||!value.stateRoot||value.stateRoot.includes('\0')||!path.isAbsolute(value.stateRoot)
    ||value.stateRoot.startsWith('\\\\'))throw Object.assign(new Error('Invalid runtime state configuration'),{code:'RUNTIME_STATE_CONFIG_INVALID'});
  return path.resolve(value.stateRoot);
}
module.exports={getRuntimeStateRoot};
