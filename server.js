const http=require('http'),fs=require('fs'),path=require('path');
const PORT=process.env.PORT||3000;
const DATA_FILE=process.env.DATA_FILE||'/data/data.json';
let db={users:{}};
try{db=JSON.parse(fs.readFileSync(DATA_FILE,'utf8'))}catch(e){}
function save(){fs.mkdirSync(path.dirname(DATA_FILE),{recursive:true});fs.writeFileSync(DATA_FILE,JSON.stringify(db,null,2))}
const valid=n=>/^[가-힣a-zA-Z0-9]{2,12}$/.test(n||'');
function send(res,code,obj){res.writeHead(code,{'Content-Type':'application/json','Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'Content-Type','Access-Control-Allow-Methods':'GET,POST,PUT,OPTIONS'});res.end(JSON.stringify(obj))}
function body(req){return new Promise(r=>{let d='';req.on('data',c=>d+=c);req.on('end',()=>{try{r(JSON.parse(d||'{}'))}catch(e){r({})}})})}
http.createServer(async(req,res)=>{
 if(req.method==='OPTIONS')return send(res,204,{});
 const url=new URL(req.url,'http://x');
 if(url.pathname==='/'||url.pathname==='/health')return send(res,200,{ok:true,service:'mandu-seudoku'});
 if(req.method==='POST'&&url.pathname==='/api/register'){const{ nickname }=await body(req);if(!valid(nickname))return send(res,400,{error:'별명은 2~12자 한글·영문·숫자만 가능해요'});if(db.users[nickname])return send(res,409,{error:'이미 있는 별명이에요'});db.users[nickname]={nickname,progress:null,ranking:null,createdAt:Date.now()};save();return send(res,201,{ok:true,nickname})}
 if(req.method==='POST'&&url.pathname==='/api/login'){const{ nickname }=await body(req);if(!db.users[nickname])return send(res,404,{error:'없는 별명이에요'});return send(res,200,{ok:true,nickname,progress:db.users[nickname].progress})}
 if(req.method==='PUT'&&url.pathname==='/api/progress'){const{ nickname,progress }=await body(req);if(!db.users[nickname])return send(res,404,{error:'없는 별명이에요'});db.users[nickname].progress=progress;
  if(progress){const u=db.users[nickname];u.bestTimes=u.bestTimes||{};const diff=progress.difficulty||'';const t=progress.elapsedTime||progress.clearTime||0;if(progress.completedFlag||progress.isComplete||t>0){if(!u.bestTimes[diff]||t<u.bestTimes[diff])u.bestTimes[diff]=t}
   const completed=progress.completed||progress.completedList||[];u.ranking={nickname,difficulty:diff,completedCount:Array.isArray(completed)?completed.length:(progress.completedCount||0),clearTime:u.bestTimes[diff]||t,bestTimes:u.bestTimes,mistakes:progress.mistakes||0}}
  save();return send(res,200,{ok:true})}
 if(req.method==='GET'&&url.pathname==='/api/progress'){const n=url.searchParams.get('nickname');if(!db.users[n])return send(res,404,{error:'없는 별명이에요'});return send(res,200,{ok:true,nickname:n,progress:db.users[n].progress})}
 if(req.method==='GET'&&url.pathname==='/api/ranking'){const list=Object.values(db.users).map(u=>u.ranking).filter(Boolean).sort((a,b)=>b.completedCount-a.completedCount||a.clearTime-b.clearTime||a.mistakes-b.mistakes);return send(res,200,{ok:true,ranking:list})}
 send(res,404,{error:'not found'});
}).listen(PORT,()=>console.log('listening',PORT));
