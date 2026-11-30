// Celestial Atlas 3.0. Native SVG, no network dependencies.
// Deterministic hierarchical layout with bounded spatial-neighbour repulsion.
function layoutGraph(graph){
  const pos=new Map(), byGroup=new Map(), parent=new Map(), children=new Map();
  for(const n of graph.nodes){if(!byGroup.has(n.group))byGroup.set(n.group,[]);byGroup.get(n.group).push(n)}
  for(const [a,b] of graph.edges){parent.set(b,a);if(!children.has(a))children.set(a,[]);children.get(a).push(b)}
  const hash=s=>{let h=2166136261;for(const c of s)h=Math.imul(h^c.charCodeAt(0),16777619);return h>>>0};
  const total=graph.nodes.length, radius=Math.max(270,Math.sqrt(total)*21), centers=[];
  pos.set('core',{x:500,y:400,ax:500,ay:400,color:'#fff',fixed:true});
  for(const [i,g] of graph.groups.entries()){
    const ns=byGroup.get(g.id)||[], angle=-2.45+i*2*Math.PI/Math.max(1,graph.groups.length);
    const spread=Math.max(77,Math.sqrt(ns.length)*16), cx=500+Math.cos(angle)*radius,cy=400+Math.sin(angle)*radius*.78;
    centers.push({id:g.id,x:cx,y:cy,r:spread,color:g.color,label:g.label,count:ns.length});
    const root=g.id+':root';pos.set(root,{x:cx,y:cy,ax:cx,ay:cy,color:g.color,fixed:true});
    const local=ns.filter(n=>n.id!==root), direct=children.get(root)||[];
    const branches=new Map(direct.map((id,k)=>[id,k]));
    const branchOf=id=>{let k=id;for(let i=0;i<32;i++){const p=parent.get(k);if(!p||p===root)return k;k=p}return id};
    const ranks=new Map();
    for(const n of local){
      const branch=branchOf(n.id), k=branches.get(branch)??(hash(branch)%Math.max(1,direct.length));
      const a=angle+.73+k*2.399963, rank=ranks.get(branch)||0;ranks.set(branch,rank+1);
      const base=22+Math.min(spread*.76,Math.sqrt(k+1)*Math.max(12,spread/Math.sqrt(Math.max(1,direct.length))));
      const j=hash(n.id)/4294967296, t=rank*2.399963+j*.55;
      const branchR=rank===0?0:15*Math.sqrt(rank);
      const x=cx+Math.cos(a)*base+Math.cos(t)*branchR,y=cy+Math.sin(a)*base*.68+Math.sin(t)*branchR;
      pos.set(n.id,{x,y,ax:x,ay:y,color:g.color,fixed:false});
    }
  }
  // Bounded work per node: 9 neighbouring buckets, at most 12 samples per bucket.
  const movable=[...pos.values()].filter(p=>!p.fixed);
  for(let iter=0;iter<(total>1500?9:18);iter++){
    const grid=new Map(),cell=23;
    for(const p of pos.values()){const key=Math.floor(p.x/cell)+','+Math.floor(p.y/cell);let bucket=grid.get(key);if(!bucket)grid.set(key,bucket=[]);bucket.push(p);p.fx=0;p.fy=0}
    for(const p of movable){
      const gx=Math.floor(p.x/cell),gy=Math.floor(p.y/cell);
      for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++){
        const bucket=grid.get((gx+dx)+','+(gy+dy))||[];
        for(let i=0;i<Math.min(bucket.length,12);i++){
          const q=bucket[(i+iter*11)%bucket.length];if(q===p)continue;
          let x=p.x-q.x,y=p.y-q.y,d=Math.hypot(x,y);if(d<.01){x=.1;y=.1;d=.14}
          if(d<22){const f=(22-d)*.27/d;p.fx+=x*f;p.fy+=y*f}
        }
      }
      p.fx+=(p.ax-p.x)*.055;p.fy+=(p.ay-p.y)*.055;
    }
    for(const [a,b] of graph.edges){const p=pos.get(a),q=pos.get(b);if(!p||!q||a==='core')continue;const dx=q.x-p.x,dy=q.y-p.y,d=Math.hypot(dx,dy)||1,w=(d-31)*.025/d;if(!q.fixed){q.fx-=dx*w;q.fy-=dy*w}if(!p.fixed){p.fx+=dx*w;p.fy+=dy*w}}
    for(const p of movable){p.x+=Math.max(-7,Math.min(7,p.fx));p.y+=Math.max(-7,Math.min(7,p.fy))}
  }
  return {pos,centers,parent,children};
}

const $=id=>document.getElementById(id), NS='http://www.w3.org/2000/svg', map=$('map'), world=$('world');
const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
let data=null, model=null, selected='core', revealed=new Set(), sequence=[], cursor=0, timer=null, paused=false, focus=false, auto=true, loading=false, scale=1, tx=0,ty=0, camera=0, motion=0, drag=null, ignoreClick=false, page=0, large=false, previous=null, bounds=null;
let nodeEls=new Map(), rowEls=new Map(), edgeEls=new Map(), ticks=[], nodesById=new Map(), edgeByChild=new Map(), activeEls=[], activeRows=[], activeEdges=[], dimmed=false, groupsLayer=null,linksLayer=null,starsLayer=null,effectsLayer=null, activeBeam=null;
function svg(tag,attrs={},parent=world){const e=document.createElementNS(NS,tag);for(const [k,v] of Object.entries(attrs))e.setAttribute(k,String(v));parent.append(e);return e}
function dom(tag,text,parent){const e=document.createElement(tag);e.textContent=text;parent.append(e);return e}
function rng(seed){return()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296}}
const rnd=rng(621);for(let i=0;i<520;i++){const s=svg('circle',{cx:rnd()*1000,cy:rnd()*800,r:.18+rnd()*.9,fill:i%7===0?'#f4d8a2':'#c6ccd8',opacity:.05+rnd()*.33},$('sky'));if(i%19===0){s.classList.add('sky-star');s.style.setProperty('--delay',(-rnd()*8)+'s')}}
function applyCamera(){world.setAttribute('transform','translate('+tx+' '+ty+') scale('+scale+')');$('coordinates').textContent='МАСШТАБ '+Math.round(scale*100)+'%'}
function cancelCamera(){if(camera)cancelAnimationFrame(camera);camera=0}
function moveCamera(s,x,y,animate=true){cancelCamera();if(!animate||reduced){scale=s;tx=x;ty=y;applyCamera();return}const from=[scale,tx,ty],start=performance.now();function frame(now){const t=Math.min(1,(now-start)/650),e=1-Math.pow(1-t,3);scale=from[0]+(s-from[0])*e;tx=from[1]+(x-from[1])*e;ty=from[2]+(y-from[2])*e;applyCamera();camera=t<1?requestAnimationFrame(frame):0}camera=requestAnimationFrame(frame)}
function include(p){if(!p)return;if(!bounds)bounds=[p.x,p.y,p.x,p.y];else{bounds[0]=Math.min(bounds[0],p.x);bounds[1]=Math.min(bounds[1],p.y);bounds[2]=Math.max(bounds[2],p.x);bounds[3]=Math.max(bounds[3],p.y)}}
function fit(animate=true,all=false){let box=bounds;if(all){box=null;for(const p of model.pos.values()){if(!box)box=[p.x,p.y,p.x,p.y];else{box[0]=Math.min(box[0],p.x);box[1]=Math.min(box[1],p.y);box[2]=Math.max(box[2],p.x);box[3]=Math.max(box[3],p.y)}}}if(!box)return;const [x0,y0,x1,y1]=box,s=Math.max(.04,Math.min(1.45,820/Math.max(150,x1-x0),600/Math.max(150,y1-y0)));moveCamera(s,500-(x0+x1)/2*s,400-(y0+y1)/2*s,animate)}
function setAuto(value){auto=value;$('camera').setAttribute('aria-pressed',String(auto))}
function point(e){const p=map.createSVGPoint();p.x=e.clientX;p.y=e.clientY;return p.matrixTransform(map.getScreenCTM().inverse())}
function zoom(f,p={x:500,y:400}){setAuto(false);cancelCamera();const n=Math.max(.04,Math.min(6,scale*f));tx=p.x-(p.x-tx)*n/scale;ty=p.y-(p.y-ty)*n/scale;scale=n;applyCamera()}
map.addEventListener('wheel',e=>{e.preventDefault();zoom(e.deltaY<0?1.13:1/1.13,point(e))},{passive:false});
map.addEventListener('pointerdown',e=>{if(e.button!==0)return;const p=point(e);drag={id:e.pointerId,x:p.x,y:p.y,tx,ty};ignoreClick=false});
map.addEventListener('pointermove',e=>{if(!drag||drag.id!==e.pointerId)return;const p=point(e);if(!ignoreClick&&Math.hypot(p.x-drag.x,p.y-drag.y)>4){ignoreClick=true;setAuto(false);cancelCamera();map.setPointerCapture(e.pointerId)}if(ignoreClick){tx=drag.tx+p.x-drag.x;ty=drag.ty+p.y-drag.y;applyCamera()}});
for(const event of ['pointerup','pointercancel','lostpointercapture'])map.addEventListener(event,()=>{drag=null});
$('zoomin').onclick=()=>zoom(1.25);$('zoomout').onclick=()=>zoom(.8);$('reset').onclick=()=>{if(model){setAuto(true);fit(true,true)}};
$('camera').onclick=()=>{setAuto(!auto);if(auto&&model)fit()};
$('replay').onclick=()=>{if(data){setAuto(true);render(true)}};
$('pause').onclick=()=>{paused=!paused;$('pause').textContent=paused?'▶':'Ⅱ';$('pause').setAttribute('aria-label',paused?'Продолжить':'Пауза');map.classList.toggle('paused',paused);if(paused)cancelCamera();else if(auto&&model)fit()};
$('focus').onclick=()=>{focus=!focus;$('focus').setAttribute('aria-pressed',String(focus));if(data)select(selected)};
$('search').oninput=()=>{page=0;if(data)catalog()};$('refresh').onclick=()=>load();
function curve(a,b){const dx=b.x-a.x,dy=b.y-a.y;return 'M '+a.x+' '+a.y+' Q '+((a.x+b.x)/2-dy*.065)+' '+((a.y+b.y)/2+dx*.065)+' '+b.x+' '+b.y}
function updateEdge(id){const e=edgeEls.get(id),p=model.pos.get(model.parent.get(id)),q=model.pos.get(id);if(e&&p&&q)e.setAttribute('d',curve(p,q))}
function updateNode(id){const e=nodeEls.get(id),p=model.pos.get(id);if(e&&p)e.setAttribute('transform','translate('+p.x+' '+p.y+')')}
let cinematic=false, tourGroup=null, marker=null, wave=null;
$('cinema').onclick=()=>{cinematic=!cinematic;document.body.classList.toggle('cinema',cinematic);$('cinema').setAttribute('aria-pressed',String(cinematic));if(model&&auto)fit()};
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&cinematic)$('cinema').click()});
function stageCamera(id){
 const n=nodesById.get(id),p=model.pos.get(id);if(!n||!p||!auto||paused)return;
 if(id==='core'){tourGroup='core';moveCamera(1.65,500-p.x*1.65,400-p.y*1.65);return}
 const changed=tourGroup!==n.group;tourGroup=n.group;
 if(changed){const group=model.centers.find(g=>g.id===n.group);if(group){const size=Math.min(1.8,Math.max(.22,260/Math.max(90,group.r)));const blend=Math.min(.72,.42+revealed.size/Math.max(1,sequence.length)*.3),cx=p.x*(1-blend)+500*blend,cy=p.y*(1-blend)+400*blend;moveCamera(size,500-cx*size,400-cy*size);return}}
 if(cursor%Math.max(2,Math.ceil(sequence.length/14))===0)fit();
}
function highlightStar(id){
 if(marker)marker.remove();marker=null;
 const p=model.pos.get(id),n=nodesById.get(id);if(!p||!n)return;
 marker=svg('g',{transform:'translate('+p.x+' '+p.y+')',class:'hero-marker','pointer-events':'none'},effectsLayer);
 const r=id==='core'?20:13, label=n.label.length>36?n.label.slice(0,35)+'…':n.label,w=Math.max(65,label.length*7+16);
 const left=p.x>740?-w-r-12:r+12;
 svg('circle',{r:r+4,fill:'none',stroke:p.color,'stroke-width':.85,class:'hero-ring'},marker);
 svg('circle',{r:r+12,fill:'none',stroke:p.color,'stroke-width':.6,class:'hero-ring outer'},marker);
 svg('circle',{r:5,fill:p.color,filter:'url(#glow)'},marker);
 svg('path',{d:'M '+(left<0?-r:r)+' 0 H '+(left<0?left+w:left),stroke:p.color,'stroke-width':.7},marker);
 svg('rect',{x:left,y:-11,width:w,height:22,rx:3,fill:'#090807',stroke:p.color,'stroke-width':.9},marker);
 const t=svg('text',{x:left+8,y:4,fill:p.color,class:'hero-label'},marker);t.textContent=label;
 $('phase').textContent=(data.groups.find(g=>g.id===n.group)?.label||'Ядро')+' / '+n.label;
}
function coreWave(){if(reduced||large||paused)return;if(wave)wave.remove();const p=model.pos.get('core');if(!p)return;const w=svg('circle',{cx:p.x,cy:p.y,r:36,fill:'none',stroke:'#fff1d2','stroke-width':.75,class:'core-wave'},effectsLayer);wave=w;w.addEventListener('animationend',()=>w.remove(),{once:true});setTimeout(()=>w.remove(),1700)}
function trace(id){const path=new Set([id]);let n=id;while(model.parent.has(n)&&!path.has(model.parent.get(n))){n=model.parent.get(n);path.add(n)}for(const child of model.children.get(id)||[])path.add(child);return path}
function clearActive(){for(const e of [...activeEls,...activeRows,...activeEdges])e.classList.remove('active');activeEls=[];activeRows=[];activeEdges=[]}
function select(id,scroll=false){
 const n=nodesById.get(id);if(!n||!revealed.has(id))return;selected=id;clearActive();
 const path=trace(id), star=nodeEls.get(id), row=rowEls.get(id);
 if(star){star.classList.add('active');activeEls.push(star)}if(row){row.classList.add('active');activeRows.push(row);if(scroll)row.scrollIntoView({block:'nearest',behavior:'instant'})}
 if(focus||dimmed){for(const [key,e] of nodeEls)e.classList.toggle('dim',focus&&!path.has(key));for(const [key,e] of edgeEls)e.classList.toggle('dim',focus&&!(path.has(key)&&path.has(model.parent.get(key))));dimmed=focus}
 for(const key of path){const e=edgeEls.get(key);if(e&&path.has(model.parent.get(key))){e.classList.add('active');activeEdges.push(e)}}
 if(activeBeam){activeBeam.remove();activeBeam=null}
 const p=model.pos.get(model.parent.get(id)),q=model.pos.get(id);if(p&&q){activeBeam=svg('path',{d:curve(p,q),stroke:q.color,class:'energy active',pathLength:98},effectsLayer)}
 highlightStar(id);
 const d=$('detail');d.replaceChildren();dom('small',data.groups.find(g=>g.id===n.group)?.label||'ЯДРО',d);dom('strong',n.label,d);dom('div',n.detail,d);
}
function catalog(){
 const c=$('catalog');c.replaceChildren();rowEls.clear();const query=$('search').value.toLowerCase(),list=data.nodes.filter(n=>(n.label+' '+n.detail).toLowerCase().includes(query)),size=160,pages=Math.max(1,Math.ceil(list.length/size));page=Math.min(page,pages-1);const visible=list.slice(page*size,(page+1)*size);
 for(const g of [{id:'core',label:'Ядро',color:'#fff'},...data.groups]){const ns=visible.filter(n=>n.group===g.id);if(!ns.length)continue;const section=dom('section','',c);section.className='group';section.style.setProperty('--c',g.color);const h=dom('h2','',section);dom('span',g.label,h);dom('span',String(ns.length),h);for(const n of ns){const row=dom('button','',section);row.className='item'+(n.id===selected?' active':'')+(!revealed.has(n.id)?' pending':'');row.dataset.node=n.id;rowEls.set(n.id,row);dom('span','',row).className='dot';dom('span',n.label,row);row.onclick=()=>{if(!revealed.has(n.id))finish();select(n.id);setAuto(false);const p=model.pos.get(n.id);if(p)moveCamera(Math.max(scale,.8),500-p.x*Math.max(scale,.8),400-p.y*Math.max(scale,.8))}}}
 if(pages>1){const bar=dom('div','',c);bar.className='pages';const prev=dom('button','‹',bar),next=dom('button','›',bar);dom('span',(page+1)+' / '+pages,bar);prev.disabled=page===0;next.disabled=page===pages-1;prev.onclick=()=>{page--;catalog()};next.onclick=()=>{page++;catalog()}}
}

// Decorative dust uses batched SVG paths, not thousands of independent DOM nodes.
let dustLayer=null, threadLayer=null, dustGroups=new Map(), threadGroups=new Map(), dustVisible=true, samples=[], eventLog=[], knownIds=null, lastGraphAt=0, lastLatency=0;
const GOLD=['#713a20','#b66b36','#d99752','#efbd79','#fff0bc'];
function dustPath(r,count,seed,stretch=1,angle=0){
  const rand=rng(seed), result=Array.from({length:5},()=>[]);
  for(let i=0;i<count;i++){
    const a=rand()*Math.PI*2, t=Math.pow(rand(),.67), arm=a+1.9*t, rr=r*t*(.64+.36*rand());
    const x=Math.cos(arm)*rr*stretch,y=Math.sin(arm)*rr, u=x*Math.cos(angle)-y*Math.sin(angle),v=x*Math.sin(angle)+y*Math.cos(angle);
    const length=.28+rand()*.65, bucket=Math.min(4,Math.floor(Math.pow(rand(),1.7)*5));
    result[bucket].push('M'+u.toFixed(1)+' '+v.toFixed(1)+'h'+length.toFixed(1));
  }
  return result.map(p=>p.join(' '));
}
function makeDust(id,radius,count,seed,stretch=1){
  const p=model.pos.get(id);if(!p)return;
  const g=svg('g',{transform:'translate('+p.x+' '+p.y+')',class:'ember-cloud unborn','pointer-events':'none'},dustLayer);
  dustGroups.set(id,g);
  svg('circle',{r:radius*1.25,fill:'url(#emberHalo)',opacity:id==='core'?.58:.27},g);
  for(const [i,d] of dustPath(radius,count,seed,stretch,seed*.05).entries()){
    svg('path',{d,fill:'none',stroke:GOLD[i],'stroke-width':.45+i*.15,'stroke-linecap':'round',opacity:.36+i*.13,class:i===4?'ember-hot':''},g);
  }
  return g;
}
function makeThreads(id,seed){
  const p=model.pos.get(model.parent.get(id)),q=model.pos.get(id);if(!p||!q)return;
  const rand=rng(seed),dx=q.x-p.x,dy=q.y-p.y,dist=Math.hypot(dx,dy)||1,nx=-dy/dist,ny=dx/dist;
  const count=id.endsWith(':root')?34:7, lines=[];
  for(let i=0;i<count;i++){
    const o=(rand()-.5)*(id.endsWith(':root')?70:18),e=(rand()-.5)*12;
    lines.push('M'+(p.x+nx*o*.28).toFixed(1)+' '+(p.y+ny*o*.28).toFixed(1)+' Q'+((p.x+q.x)/2+nx*o).toFixed(1)+' '+((p.y+q.y)/2+ny*o).toFixed(1)+' '+(q.x+nx*e).toFixed(1)+' '+(q.y+ny*e).toFixed(1));
  }
  const path=svg('path',{d:lines.join(' '),fill:'none',stroke:'#c47d3e','stroke-width':.38,opacity:.23,class:'ember-thread unborn'},threadLayer);
  threadGroups.set(id,path);
}
function emberVisibility(){if(dustLayer)dustLayer.style.display=dustVisible?'':'none';if(threadLayer)threadLayer.style.display=dustVisible?'':'none';$('dust').setAttribute('aria-pressed',String(dustVisible))}
$('dust').onclick=()=>{dustVisible=!dustVisible;emberVisibility()};
function buildEmbers(){
  threadLayer=svg('g',{'pointer-events':'none'},groupsLayer);dustLayer=svg('g',{'pointer-events':'none'},groupsLayer);
  dustGroups.clear();threadGroups.clear();
  makeDust('core',70,large?1500:3200,181,1.15);
  for(const [i,g] of model.centers.entries()){
    makeDust(g.id+':root',Math.max(28,Math.min(68,g.r*.65)),large?450:1250,389+i*137,1.2);
    makeThreads(g.id+':root',621+i*41);
  }
  if(!large){
    let i=0;for(const n of data.nodes){if(n.id==='core'||n.id.endsWith(':root'))continue;
      if(i<220){makeDust(n.id,10+(i%5)*1.3,36,739+i*17);makeThreads(n.id,143+i*31)}i++;
    }
  }
  emberVisibility();
}
function revealEmbers(id){dustGroups.get(id)?.classList.remove('unborn');if(revealed.has(model.parent.get(id)))threadGroups.get(id)?.classList.remove('unborn')}
function recordGraph(next,elapsed){
  const ids=new Set(next.nodes.map(n=>n.id)), now=Date.now();
  if(knownIds){
    const added=next.nodes.filter(n=>!knownIds.has(n.id)),removed=[...knownIds].filter(id=>!ids.has(id));
    for(const n of added.slice(0,4))eventLog.unshift(['+','Новый объект: '+n.label]);
    if(removed.length)eventLog.unshift(['−','Удалено объектов: '+removed.length]);
    if(added.length>4)eventLog.unshift(['+','Дополнительно объектов: '+(added.length-4)]);
  }else eventLog.unshift(['●','Первый снимок графа SQLite']);
  knownIds=ids;lastGraphAt=now;lastLatency=elapsed;eventLog=eventLog.slice(0,5);
  samples.push({time:now,latency:elapsed,count:ids.size});if(samples.length>48)samples.shift();
  telemetry(next);
}
function telemetry(next){
  $('latency').textContent=lastLatency+' мс';$('snapshotCount').textContent=String(next.nodes.length);
  $('pollTime').textContent=new Date(lastGraphAt).toLocaleTimeString('ru-RU');
  const log=$('events');log.replaceChildren();for(const [kind,label] of eventLog){const row=dom('div','',log);dom('b',kind,row);dom('span',label,row)}
  const spark=$('spark');spark.replaceChildren();const max=Math.max(1,...samples.map(s=>s.latency));
  if(samples.length>1){const pts=samples.map((s,i)=>(6+i*168/Math.max(1,samples.length-1)).toFixed(1)+','+(44-s.latency/max*36).toFixed(1)).join(' ');
    svg('polyline',{points:pts,stroke:'#e9a458','stroke-width':1.5,fill:'none','stroke-linejoin':'round'},spark)
  }else svg('circle',{cx:6,cy:8,r:2,fill:'#e9a458'},spark);
  const dist=$('distribution');dist.replaceChildren();const counts=new Map();for(const n of next.nodes)counts.set(n.group,(counts.get(n.group)||0)+1);
  for(const g of next.groups){const row=dom('div','',dist);row.className='dist-row';dom('span',g.label,row);const track=dom('i','',row),bar=dom('b','',track);bar.style.width=(100*(counts.get(g.id)||0)/Math.max(1,next.nodes.length))+'%';bar.style.background=g.color;dom('em',String(counts.get(g.id)||0),row)}
}

function stop(){if(timer!==null)clearInterval(timer);timer=null}
function counters(){const count=revealed.size;$('scan').textContent=count+' / '+sequence.length+' ЗВЁЗД';$('nodes').textContent=String(count);$('edges').textContent=String(data.edges.reduce((n,[a,b])=>n+Number(revealed.has(a)&&revealed.has(b)),0));const filled=Math.ceil(count*ticks.length/Math.max(1,sequence.length));for(let i=0;i<ticks.length;i++){ticks[i].classList.toggle('lit',i<filled);ticks[i].classList.toggle('current',i===filled-1&&count<sequence.length)}}
function birth(id,flash=false){if(revealed.has(id))return;revealed.add(id);revealEmbers(id);const p=model.pos.get(id),e=nodeEls.get(id);include(p);if(e){e.classList.remove('unborn');e.setAttribute('tabindex','0');if(flash&&!large&&!reduced){e.classList.add('born');const ring=svg('circle',{cx:p.x,cy:p.y,r:12,fill:'none',stroke:p.color,class:'birth-ring'},effectsLayer);ring.addEventListener('animationend',()=>ring.remove(),{once:true});setTimeout(()=>ring.remove(),900)}}const line=edgeEls.get(id);if(line&&revealed.has(model.parent.get(id)))line.classList.remove('unborn');rowEls.get(id)?.classList.remove('pending')}
function finish(){stop();while(cursor<sequence.length)birth(sequence[cursor++]);counters();if(auto)fit();select(revealed.has(selected)?selected:'core')}
function tick(){if(paused)return;const batch=Math.max(1,Math.ceil(sequence.length/220));let id;for(let i=0;i<batch&&cursor<sequence.length;i++){id=sequence[cursor++];birth(id,i===batch-1)}counters();if(id){if(large&&cursor%Math.max(1,batch*5)===0&&!$('search').value){page=Math.floor((cursor-1)/160);catalog()}select(id,true);if(auto){if(model.parent.get(id)==='core')coreWave();stageCamera(id)}}if(cursor>=sequence.length){stop();if(auto)fit();}}
function render(animate=false){
 stop();cancelCamera();if(motion)cancelAnimationFrame(motion);motion=0;tourGroup=null;marker=null;wave=null;previous=model;model=layoutGraph(data);large=data.nodes.length>650;
 nodesById=new Map(data.nodes.map(n=>[n.id,n]));nodeEls.clear();edgeEls.clear();rowEls.clear();world.replaceChildren();revealed=new Set();cursor=0;bounds=null;dimmed=false;activeBeam=null;activeEls=[];activeRows=[];activeEdges=[];
 groupsLayer=svg('g');linksLayer=svg('g');starsLayer=svg('g');effectsLayer=svg('g',{'pointer-events':'none'});
 for(const [i,g] of model.centers.entries()){const def=svg('defs',{},groupsLayer),grad=svg('radialGradient',{id:'nebula'+i},def);svg('stop',{'stop-color':g.color,'stop-opacity':.14},grad);svg('stop',{offset:'1','stop-color':g.color,'stop-opacity':0},grad);svg('ellipse',{cx:g.x,cy:g.y,rx:g.r*1.7,ry:g.r*1.13,fill:'url(#nebula'+i+')',transform:'rotate('+(i*29-20)+' '+g.x+' '+g.y+')'},groupsLayer);const t=svg('text',{x:g.x,y:g.y-g.r-20,fill:g.color,'text-anchor':'middle',class:'cluster-label'},groupsLayer);t.textContent=g.label.toUpperCase()+' · '+g.count}
 buildEmbers();
 // Topological reveal ensures every visible edge has an already revealed parent.
 sequence=[];const visited=new Set(),stack=['core'];while(stack.length){const id=stack.pop();if(visited.has(id)||!nodesById.has(id))continue;visited.add(id);sequence.push(id);const kids=model.children.get(id)||[];for(let i=kids.length-1;i>=0;i--)stack.push(kids[i])}for(const n of data.nodes)if(!visited.has(n.id))sequence.push(n.id);
 for(const [a,b] of data.edges){const p=model.pos.get(a),q=model.pos.get(b);if(!p||!q)continue;const e=svg('path',{d:curve(p,q),stroke:q.color,class:'edge unborn'},linksLayer);edgeEls.set(b,e)}
 for(const n of data.nodes){const p=model.pos.get(n.id);if(!p)continue;const core=n.id==='core',root=n.id.endsWith(':root'),r=core?10:root?6:large?2.5:3.4;const g=svg('g',{transform:'translate('+p.x+' '+p.y+')',class:'star-node unborn',tabindex:-1,role:'button','aria-label':n.label},starsLayer);g.dataset.node=n.id;nodeEls.set(n.id,g);if(!large||core||root){svg('circle',{r:core?74:root?26:11,fill:core?'url(#halo)':p.color,opacity:core?1:.13,class:core?'pulse':'halo-small'},g);svg('circle',{r:r*2.7,fill:'none',stroke:p.color,'stroke-width':.8,class:'ring'},g);svg('circle',{r:r*3.1,fill:'none',stroke:p.color,'stroke-width':.65,class:'ripple'},g)}
 svg('circle',{r,fill:p.color,...(!large||root||core?{filter:'url(#glow)'}:{})},g);if(core||root)svg('path',{d:'M -'+(r+9)+' 0 H '+(r+9)+' M 0 -'+(r+9)+' V '+(r+9),stroke:p.color,'stroke-width':.65,class:'pin'},g);svg('circle',{r:r+6,fill:'transparent'},g);
 if(!large){const label=svg('text',{x:r+11,y:3},g);label.textContent=n.label.length>30?n.label.slice(0,29)+'…':n.label}
 }
 $('spectrum').replaceChildren();ticks=[];const count=Math.min(sequence.length,180);for(let i=0;i<count;i++){const id=sequence[Math.floor(i*sequence.length/count)],e=dom('span','',$('spectrum')),col=model.pos.get(id)?.color||'#fff';e.style.background=col;e.style.color=col;e.style.flex='1';ticks.push(e)}
 catalog();if(animate&&!reduced){paused=false;map.classList.remove('paused');$('pause').textContent='Ⅱ';tick();timer=setInterval(tick,Math.max(45,Math.min(180,12000/Math.min(sequence.length,220))))}else{finish();if(previous&&!large&&!reduced&&!dustVisible){const target=new Map([...model.pos].map(([id,p])=>[id,{x:p.x,y:p.y}])),start=performance.now();function frame(now){const t=Math.min(1,(now-start)/720),ease=1-Math.pow(1-t,3);for(const [id,p] of model.pos){const a=previous.pos.get(id),b=target.get(id);if(a){p.x=a.x+(b.x-a.x)*ease;p.y=a.y+(b.y-a.y)*ease;updateNode(id)}}for(const id of edgeEls.keys())updateEdge(id);if(activeBeam){const a=model.pos.get(model.parent.get(selected)),b=model.pos.get(selected);if(a&&b)activeBeam.setAttribute('d',curve(a,b))}if(marker){const p=model.pos.get(selected);if(p)marker.setAttribute('transform','translate('+p.x+' '+p.y+')')}motion=t<1?requestAnimationFrame(frame):0}motion=requestAnimationFrame(frame)}}}
world.addEventListener('click',e=>{const id=e.target.closest('.star-node')?.dataset.node;if(id&&!ignoreClick){if(timer!==null)finish();select(id,true)}});world.addEventListener('keydown',e=>{const id=e.target.closest('.star-node')?.dataset.node;if(id&&(e.key==='Enter'||e.key===' ')){e.preventDefault();if(timer!==null)finish();select(id,true)}});
async function load(){if(loading)return;loading=true;try{const started=performance.now();const r=await fetch('/api/graph',{cache:'no-store'});if(!r.ok)throw Error('HTTP '+r.status);const next=await r.json();if(!Array.isArray(next.nodes)||!Array.isArray(next.edges)||!Array.isArray(next.groups))throw Error('Некорректный граф');const signature=x=>JSON.stringify([x?.nodes.map(n=>[n.id,n.group,n.label]),x?.edges,x?.groups]),initial=!data,changed=signature(next)!==signature(data);data=next;recordGraph(next,Math.round(performance.now()-started));$('groups').textContent=String(data.groups.length);$('status').textContent=data.sqlite;$('message').textContent='SQLite · '+new Date().toLocaleTimeString('ru-RU')+(data.truncated?' · показан лимит графа':'');if(changed){$('legend').replaceChildren();for(const g of data.groups){const item=dom('span','',$('legend'));item.style.setProperty('--c',g.color);dom('i','',item).className='dot';dom('span',g.label,item)}render(initial)}else{nodesById=new Map(data.nodes.map(n=>[n.id,n]));if(timer===null){const current=nodesById.get(selected);if(current){const detail=$('detail');const body=detail.lastElementChild;if(body)body.textContent=current.detail}}}}catch(e){$('message').textContent='Ошибка подключения: '+e.message;$('status').textContent='OFFLINE'}finally{loading=false}}
load();setInterval(load,5000);
