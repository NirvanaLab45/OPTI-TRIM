// M{e}.json.out = C (100k, seed 1) + check (200k, seed 2), weighted by ions
const fs=require('fs');
for(const e of [3,5,7,10,15,20,25,30,40,50,60,70,80,90,100,110,120,130,140,150,160,180,200]){
 const a=JSON.parse(fs.readFileSync(`C${e}.json.out`));let out=a;
 if(fs.existsSync(`check${e}.out`)){const b=JSON.parse(fs.readFileSync(`check${e}.out`));const na=a.ions,nb=b.ions,N=na+nb;
  out={...a,ions:N,stoppedPerBin:a.stoppedPerBin.map((v,i)=>(v*na+b.stoppedPerBin[i]*nb)/N),summary:{...a.summary}};
  for(const k of ['backscatterFraction','transmitFraction','stoppedFraction','meanDepthNm','straggleNm','vacanciesPerIon'])out.summary[k]=(a.summary[k]*na+b.summary[k]*nb)/N;}
 fs.writeFileSync(`M${e}.json.out`,JSON.stringify(out));}
