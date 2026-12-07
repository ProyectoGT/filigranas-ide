// Invoked only by the ignored real-browser Rust test, which supplies a public IP
// validated and pinned by integrations/http.rs. No DNS resolution occurs here.
import { launch } from './runtime.mjs';
import { writeFile,mkdir } from 'node:fs/promises';
import { join } from 'node:path';
const config=JSON.parse(process.argv[2]);
const rt=await launch(config);
const evidence=[];
let sequence=0;
const command=async action=>{const r=await rt.command({sequence:++sequence,action});evidence.push({action:action.kind,...r});return r;};
try {
  await command({kind:'navigate',url:config.origins[0]});
  await command({kind:'assertText',selector:'h1',expected:'Example Domain'});
  await command({kind:'capture'});
  await command({kind:'logs'});
  let blocked=false;
  try {await command({kind:'click',selector:'a'});}catch(e){blocked=e.message==='qa_public_https_read_only';}
  if(!blocked)throw Error('public mutation was not blocked');
  await mkdir(config.evidenceDir,{recursive:true});
  await writeFile(join(config.evidenceDir,'public-smoke.json'),JSON.stringify({headSha:config.headSha,origin:config.origins[0],pinnedIp:config.httpsTarget.ip,publicMutationBlocked:blocked,evidence},null,2));
  console.log(JSON.stringify({status:'passed',evidenceDir:config.evidenceDir,headSha:config.headSha}));
} finally {await rt.close();}
