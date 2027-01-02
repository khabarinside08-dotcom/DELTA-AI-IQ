const fs=require("node:fs"),path=require("node:path");
const out="www";fs.rmSync(out,{recursive:true,force:true});fs.mkdirSync(out,{recursive:true});
for(const file of ["event-hybrid-engine.js"])fs.copyFileSync(file,path.join(out,file));
fs.copyFileSync("signals.html",path.join(out,"index.html"));
console.log("Prepared timeframe-free event engine web assets.");
