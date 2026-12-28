import {deliver} from '../_shared/actions.mjs';

const cors={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type'};
const reply=(data:unknown,status=200)=>Response.json(data,{status,headers:cors});
Deno.serve(async(req)=>{
  if(req.method==='OPTIONS')return new Response('ok',{headers:cors});
  if(req.method!=='POST')return reply({},405);
  const base=Deno.env.get('SUPABASE_URL')!;
  const service=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const authorization=req.headers.get('Authorization')||'';
  try{
    const {company}=await req.json();
    if(typeof company!=='string'||!/^[a-f0-9-]{36}$/i.test(company))return reply({},400);
    const auth=await fetch(base+'/auth/v1/user',{headers:{apikey:service,Authorization:authorization}});
    if(!auth.ok)return reply({},401);
    const {id}=await auth.json();
    // The caller cannot pass a recipient, event, revision or service command.
    const result=await deliver(id,async(request:unknown)=>{
      const response=await fetch(base+'/rest/v1/rpc/synchrony_delivery',{method:'POST',
        headers:{apikey:service,Authorization:'Bearer '+service,'Content-Type':'application/json'},
        body:JSON.stringify({company,request})});
      if(!response.ok)throw Error('Delivery retry required');
      return response.json();
    });
    return reply(result);
  }catch{return reply({error:'Refresh required'},409)}
});
