// Adds up implants and reports the profile.
// usage: node evaluate.cjs <folder> <prefix> <suffix> <x> <keV:dose> ...   e.g. node evaluate.cjs nitrogen check .out 3 10:2.0e16 40:5.9e16 120:2.26e17
const fs=require('fs');const [dir,pref,suf,xt,...spec]=process.argv.slice(2);const XT=Number(xt);
const pairs=spec.map(s=>s.split(':').map(Number));let n,C=null,ret=0,bs=0,tr=0,tot=0;const per=[];
for(const [e,D] of pairs){const d=JSON.parse(fs.readFileSync(`${dir}/${pref}${e}${suf}`,'utf8'));n=d.atomsPerCm3[0];const w=d.binWidthNm*1e-7;
 const c=d.stoppedPerBin.map(p=>D*p/w);C=C?C.map((v,i)=>v+c[i]):c;const s=d.summary;tot+=D;bs+=D*s.backscatterFraction;tr+=D*s.transmitFraction;ret+=D*s.stoppedFraction;
 per.push(`${e} keV: mean depth ${s.meanDepthNm.toFixed(1)} nm, straggle ${s.straggleNm.toFixed(1)}, backscatter ${(100*s.backscatterFraction).toFixed(1)}%, through ${(100*s.transmitFraction).toFixed(1)}%, vacancies/ion ${s.vacanciesPerIon.toFixed(0)}`);}
const at=C.map(c=>100*c/(n+c)),tgt=100*XT/(19+XT),mid=at.slice(1,39);
console.log(per.join('\n'));
console.log(`target ${tgt.toFixed(2)} at.%; 5-195 nm: ${Math.min(...mid).toFixed(1)}-${Math.max(...mid).toFixed(1)}, worst dev ${(100*Math.max(...mid.map(a=>Math.abs(a/tgt-1)))).toFixed(1)}%; first 5 nm ${at[0].toFixed(1)}, last 5 nm ${at[39].toFixed(1)}; film avg ${(at.reduce((a,b)=>a+b)/40).toFixed(2)}`);
console.log(`total dose ${tot.toExponential(3)}; stays ${(100*ret/tot).toFixed(1)}%, through ${(100*tr/tot).toFixed(1)}%, back out ${(100*bs/tot).toFixed(1)}%`);
