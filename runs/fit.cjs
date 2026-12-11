// Finds the energies and doses that keep an implant closest to a target concentration.
// usage: node fit.cjs <folder> <max keV> <file prefix> <x in Sm2Fe17X_x>   e.g. node fit.cjs nitrogen 120 N 3
// Reads <prefix><E>.json.out for 23 energies; prints the best 3-6 energy sets; writes mm_*.json into <folder>.
const fs=require('fs'),path=require('path');const R=process.argv[2];
const P=process.argv[4]||"C",XT=Number(process.argv[5]||3);
const E=[3,5,7,10,15,20,25,30,40,50,60,70,80,90,100,110,120,130,140,150,160,180,200];
const prof={};let n,w;
for(const e of E){const d=JSON.parse(fs.readFileSync(path.join(R,`${P}${e}.json.out`),'utf8'));n=d.atomsPerCm3[0];w=d.binWidthNm;prof[e]={c:d.stoppedPerBin.map(p=>p/(w*1e-7)),s:d.summary};}
const Ct=XT/19*n,B=100,tgt=Ct/(n+Ct);
// projected-gradient NNLS with weights (small problems; many iterations OK)
function wnnls(A,b,wt,x0){const k=A[0].length;let x=x0?[...x0]:new Array(k).fill(0.1);
 // precompute normal eqs
 const M=[...Array(k)].map(()=>new Array(k).fill(0)),v=new Array(k).fill(0);
 A.forEach((r,i)=>{for(let a=0;a<k;a++){v[a]+=wt[i]*r[a]*b[i];for(let c=0;c<k;c++)M[a][c]+=wt[i]*r[a]*r[c];}});
 const L=M.reduce((s,r)=>s+r.reduce((t,y)=>t+Math.abs(y),0),0);
 for(let it=0;it<400;it++){for(let a=0;a<k;a++){let g=-v[a];for(let c=0;c<k;c++)g+=M[a][c]*x[c];x[a]=Math.max(0,x[a]-g/M[a][a]);}}
 return x;}
function minimax(es,range){const [i0,i1]=range;const A=[],b=[];for(let i=i0;i<i1;i++){A.push(es.map(e=>prof[e].c[i]*1e17/Ct));b.push(1);}
 let wt=new Array(A.length).fill(1),x=null,best=null;
 for(let it=0;it<25;it++){x=wnnls(A,b,wt,x);const fit=A.map(r=>r.reduce((s,a,j)=>s+a*x[j],0));
  const dev=fit.map(f=>{const C=f*Ct;return (C/(n+C))/tgt-1});const md=Math.max(...dev.map(Math.abs));
  if(!best||md<best.md)best={md,x:[...x],dev};const s=dev.reduce((t,d)=>t+wt[dev.indexOf(d)]*Math.abs(d),0);
  wt=wt.map((q,i)=>q*(Math.abs(dev[i])+1e-3));const tot=wt.reduce((a,c)=>a+c,0);wt=wt.map(q=>q*A.length/tot);}
 return best;}
const maxE=Number(process.argv[3]||200),pool=E.filter(e=>e<=maxE);
const ranges={'whole film 0-200 nm':[0,40],'5-195 nm':[1,39]};
for(const [lab,rg] of Object.entries(ranges)){
 const all=minimax(pool,rg);console.log(`${lab}, all ${pool.length} energies up to ${maxE} keV: max dev ${(all.md*100).toFixed(1)}%`);
 for(const k of [3,4,5,6]){let best=null;const rec=(s,cur)=>{if(cur.length===k){const r=minimax(cur,rg);if(!best||r.md<best.md)best={...r,es:cur};return;}for(let i=s;i<pool.length;i++)rec(i+1,[...cur,pool[i]]);};
  if(k<=4){rec(0,[]);}else{ // greedy add from best k-1
   const prev=JSON.parse(fs.readFileSync(path.join(R,`mm_${P}${XT}_${k-1}_${rg[0]}_${maxE}.json`)));for(const e of pool)if(!prev.es.includes(e)){const es=[...prev.es,e].sort((a,b)=>a-b);const r=minimax(es,rg);if(!best||r.md<best.md)best={...r,es};}}
  fs.writeFileSync(path.join(R,`mm_${P}${XT}_${k}_${rg[0]}_${maxE}.json`),JSON.stringify(best));
  console.log(`  k=${k}: ${best.es.join(', ')} keV; doses ${best.x.map(v=>v.toFixed(3)).join(', ')} e17; total ${best.x.reduce((a,b)=>a+b,0).toFixed(2)}e17; max dev ${(best.md*100).toFixed(1)}%`);}}
