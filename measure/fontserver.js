// 1行1件のJSON {src, params, text, out} を受け取り、部分フォント(TTF)を書き出して "ok" を返す
const E=require(require('path').join(__dirname,'..','src','engine.js'));const fs=require('fs');const rl=require('readline').createInterface({input:process.stdin});
const cache={};
rl.on('line',async line=>{
  try{
    const q=JSON.parse(line);
    if(!cache[q.src]){const b=fs.readFileSync(q.src);cache[q.src]=E.loadSource(b.buffer.slice(b.byteOffset,b.byteOffset+b.length));}
    const s=cache[q.src]; s.cache.clear();
    const cps=[...new Set(Array.from(q.text).map(c=>c.codePointAt(0)))].sort((a,b)=>a-b);
    const r=await E.buildFont(s,q.params,{entries:[],ascii:[],extra:[],all:cps},{ja:'測定用',en:'Measure',weight:E.WEIGHTS[2]});
    fs.writeFileSync(q.out,r.ttf); process.stdout.write('ok\n');
  }catch(e){process.stdout.write('err '+e.message.replace(/\n/g,' ')+'\n');}
});
