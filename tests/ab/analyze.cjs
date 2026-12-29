/* eslint-disable */
// node tests/ab/analyze.cjs <prefix> : prints control vs recall (and file if present) per shape and pooled.
const med=a=>{const s=[...a].sort((x,y)=>x-y);return s.length%2?s[(s.length-1)/2]:(s[s.length/2-1]+s[s.length/2])/2};
const mean=a=>a.reduce((x,y)=>x+y,0)/a.length, k=v=>Math.round(v/1000)+"k", pct=(x,c)=>((x/c-1)*100).toFixed(0)+"%";
const prefix=process.argv[2]; const all={control:[],recall:[]};
for (const s of ["fields","rules","defaults"]) {
  const r=require("./"+prefix+"-"+s+".json"); const cm=med(r.control.map(v=>v.contextSent));
  for (const arm of ["control","recall"]) { all[arm].push(...r[arm]);
    const a=r[arm].map(v=>v.contextSent);
    console.log(s.padEnd(9),arm.padEnd(8),"pass",r[arm].filter(v=>v.passed).length+"/"+r[arm].length,"median",k(med(a)),pct(med(a),cm),"mean",k(mean(a)),"calls",mean(r[arm].map(v=>v.toolCalls)).toFixed(1),arm==="recall"?"fired "+r[arm].filter(v=>v.recalled).length:"");}
  console.log(" ".repeat(9),"pairs cheaper",r.recall.filter((v,i)=>v.contextSent<r.control[i].contextSent).length+"/"+r.recall.length);
}
const cm=med(all.control.map(v=>v.contextSent));
for (const arm of ["control","recall"]) { const a=all[arm].map(v=>v.contextSent);
  console.log("ALL".padEnd(9),arm.padEnd(8),"pass",all[arm].filter(v=>v.passed).length+"/"+all[arm].length,"median",k(med(a)),pct(med(a),cm),"mean",k(mean(a)),pct(mean(a),mean(all.control.map(v=>v.contextSent))),"calls",mean(all[arm].map(v=>v.toolCalls)).toFixed(1));}
