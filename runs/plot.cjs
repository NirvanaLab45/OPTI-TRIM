// Draws how the implants add up by depth. usage: node plot.cjs <folder> <out.svg> <title> <element> <prefix> <suffix> <x> <keV:dose> ...
// node plot.cjs <runsDir> <out.svg> <title> <element> <prefix> <suffix> <x> e:dose ...
const fs=require('fs');const [dir,out,title,el,pref,suf,xt,...spec]=process.argv.slice(2);const XT=Number(xt);
const cols=['#257de0','#f47230','#00b894','#f2a600'],ink='#191919',ink2='#666666',grid='#e6e6e6';
let n,bw;const parts=spec.map((s,k)=>{const [e,D]=s.split(':').map(Number);const d=JSON.parse(fs.readFileSync(`${dir}/${pref}${e}${suf}`));n=d.atomsPerCm3[0];bw=d.binWidthNm;
 return {e,D,c:d.stoppedPerBin.map(p=>D*p/(bw*1e-7)/1e21),col:cols[k]};});
const tot=parts[0].c.map((_,i)=>parts.reduce((s,p)=>s+p.c[i],0));
const tgtAt=XT/(19+XT),tgt=n*tgtAt/(1-tgtAt)/1e21,lo=n*0.8*tgtAt/(1-0.8*tgtAt)/1e21,hi=n*1.2*tgtAt/(1-1.2*tgtAt)/1e21;
const W=900,H=540,L=78,R=150,T=70,B=70,pw=W-L-R,ph=H-T-B,ymax=Math.ceil(Math.max(...tot,hi)*1.08/2)*2;
const X=x=>L+x/200*pw,Y=y=>T+ph-y/ymax*ph;
const mid=i=>(i+0.5)*bw;const path=a=>a.map((v,i)=>`${i?'L':'M'}${X(mid(i)).toFixed(1)},${Y(v).toFixed(1)}`).join('');
let s=`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Segoe UI, Arial, sans-serif"><rect width="${W}" height="${H}" fill="#ffffff"/>`;
s+=`<text x="${L}" y="30" font-size="20" font-weight="600" fill="${ink}">${title}</text>`;
s+=`<text x="${L}" y="52" font-size="14" fill="${ink2}">Each energy fills a different depth; the total stays within 20% of ${(100*tgtAt).toFixed(1)} at.% (shaded band) except in the first and last 5 nm</text>`;
s+=`<rect x="${L}" y="${Y(hi)}" width="${pw}" height="${Y(lo)-Y(hi)}" fill="#e8e8e8"/>`;
for(let y=0;y<=ymax;y+=2){s+=`<line x1="${L}" x2="${L+pw}" y1="${Y(y)}" y2="${Y(y)}" stroke="${grid}"/><text x="${L-8}" y="${Y(y)+4}" font-size="13" text-anchor="end" fill="${ink2}">${y}</text>`;}
for(let x=0;x<=200;x+=25){s+=`<text x="${X(x)}" y="${T+ph+20}" font-size="13" text-anchor="middle" fill="${ink2}">${x}</text>`;}
s+=`<line x1="${L}" x2="${L+pw}" y1="${Y(0)}" y2="${Y(0)}" stroke="${ink2}"/>`;
s+=`<line x1="${L}" x2="${L+pw}" y1="${Y(tgt)}" y2="${Y(tgt)}" stroke="${ink}" stroke-dasharray="6 5" stroke-width="1.5"/>`;
s+=`<text x="${L+pw+8}" y="${Y(tgt)+4}" font-size="13" fill="${ink}">target ${(100*tgtAt).toFixed(1)} at.%</text>`;
s+=`<text x="${L+pw/2}" y="${H-22}" font-size="14" text-anchor="middle" fill="${ink}">Depth below the surface (nm)</text>`;
s+=`<text transform="translate(22 ${T+ph/2}) rotate(-90)" font-size="14" text-anchor="middle" fill="${ink}">${el} concentration (10²¹ atoms/cm³)</text>`;
for(const [k,p] of parts.entries()){s+=`<path d="${path(p.c)}" fill="none" stroke="#ffffff" stroke-width="5" stroke-linejoin="round"/><path d="${path(p.c)}" fill="none" stroke="${p.col}" stroke-width="2.5" stroke-linejoin="round"/>`;
 let i=p.c.indexOf(Math.max(...p.c));let dy=-9;if(Math.abs(p.c[i]-tot[i])<0.5*p.c[i]*0.2){i=Math.min(i,19+k);dy=24;}s+=`<text x="${X(mid(i))+(dy>0?28:0)}" y="${Y(p.c[i])+dy}" font-size="13" font-weight="600" text-anchor="middle" fill="${ink}">${p.e} keV</text>`;}
s+=`<path d="${path(tot)}" fill="none" stroke="${ink}" stroke-width="4" stroke-linejoin="round" stroke-opacity="0.55"/>`;
s+=`<text x="${L+pw+8}" y="${Math.min(Y(tot[37]),Y(tgt)-18)}" font-size="13" font-weight="600" fill="${ink}">total</text>`;
let ly=T+ph-20-22*parts.length;s+=`<text x="${L+pw+8}" y="${ly-8}" font-size="13" fill="${ink2}">dose (ions/cm²)</text>`;
for(const p of parts){const [m,ex]=p.D.toExponential(2).split('e');s+=`<line x1="${L+pw+8}" x2="${L+pw+28}" y1="${ly+8}" y2="${ly+8}" stroke="${p.col}" stroke-width="3"/><text x="${L+pw+33}" y="${ly+12}" font-size="12.5" fill="${ink}">${p.e} keV  ${m}×10${String(+ex).split('').map(c=>'⁰¹²³⁴⁵⁶⁷⁸⁹'[c]).join('')}</text>`;ly+=22;}
s+=`<text x="${L}" y="${H-4}" font-size="11" fill="${ink2}">OPTI-TRIM, 200 nm Sm2Fe17, 7.89 g/cm³, 7° tilt, independent check runs (200,000 ions per energy), 5 nm slices</text></svg>`;
fs.writeFileSync(out,s);
