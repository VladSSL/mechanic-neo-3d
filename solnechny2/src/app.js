import {redrawFilm,redrawSplit,boot,load4K,layout,names,setView,dirty,small,spin,stop,zoom} from './engine.js'
const $=s=>document.querySelector(s)
const $$=s=>[...document.querySelectorAll(s)]
const id=s=>document.getElementById(s)
const path={
 box:'M12 2 21 7V17L12 22 3 17V7Z M3 7 12 12 21 7 M12 22V12 M7.5 4.5 16.5 9.5',
 stack:'M2 7 12 2 22 7 12 12Z M2 12 12 17 22 12 M2 17 12 22 22 17',
 picture:'M5 3H19Q21 3 21 5V19Q21 21 19 21H5Q3 21 3 19V5Q3 3 5 3 M3 17 9 11 15 17 M13 15 17 11 21 15 M16.5 7.7A1.3 1.3 0 1 1 13.9 7.7A1.3 1.3 0 1 1 16.5 7.7Z',
 info:'M22 12A10 10 0 1 1 2 12A10 10 0 1 1 22 12 M12 16V11H11 M12 7.4V7.6',
 max:'M3 9V4Q3 3 4 3H9 M15 3H20Q21 3 21 4V9 M21 15V20Q21 21 20 21H15 M9 21H4Q3 21 3 20V15',
 min:'M8 3V8H3 M21 8H16V3 M3 16H8V21 M16 21V16H21',
 tune:'M4 7H8 M12 7H20 M4 17H13 M17 17H20 M12 7A2 2 0 1 1 8 7A2 2 0 1 1 12 7 M17 17A2 2 0 1 1 13 17A2 2 0 1 1 17 17',
 close:'M6 6 18 18 M6 18 18 6',split:'M12 2V22 M9 4H5Q3 4 3 6V18Q3 20 5 20H9 M15 4H19Q21 4 21 6V18Q21 20 19 20H15 M16 9V15',
 reset:'M4 10A8 8 0 1 1 5 17 M4 4V10H10',
 plus:'M4 12H20M12 4V20',minus:'M4 12H20',
 focus:'M3 9V6Q3 3 6 3H9 M15 3H18Q21 3 21 6V9 M21 15V18Q21 21 18 21H15 M9 21H6Q3 21 3 18V15 M16 12A4 4 0 1 1 8 12A4 4 0 1 1 16 12',
 spin:'M15 7C19 7.5 22 9 22 12S18 17 12 17 2 15 2 12 6 7 10 7 M7 4 10 7 7 10 M14 14 11 17 14 20',
 splitArrows:'M8 7 3 12 8 17 M16 7 21 12 16 17',ruler:'M3 7H21V17H3Z M7 7V11 M12 7V13 M17 7V11',
 left:'M15 6 9 12 15 18',right:'M9 6 15 12 9 18'}
function icon(i){return `<svg width="20" height="20" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round" stroke-linecap="round"><path d="${path[i]}"/></svg>`}
$$('[data-icon]').forEach(el=>el.innerHTML=icon(el.dataset.icon))
const cams=['Общий вид','Площадка','Со двора','План','Корпуса']
const steps=[
 ['Объёмы','На плане появляются обе секции дома с перепадами высоты.'],
 ['Фасады и крыши','Появляются рамы, витрины, ограждения и оборудование на крышах.'],
 ['Базовые цвета','Терракота, охра и светлая плитка выделяют секции дома.'],
 ['Фактуры','Фототекстуры добавляют швы, рельеф и разный блеск поверхностей.'],
 ['Площадки','Во дворе появляются деревянные качели, горки и спортивные перекладины.'],
 ['Зелень и масштаб','Деревья, кустарники, трава и машины показывают масштаб двора.'],
 ['Стекло и небо','В окнах отражаются соседние корпуса и облака. За стеклом видны шторы.'],
 ['Солнце и обработка','Солнечный свет, мягкие тени, отражённый свет двора и цветокоррекция AgX из Blender.']
]
const slugs=['concrete_tile_facade','brushed_concrete','clean_asphalt','rectangular_paving','grass_ground','fine_grained_wood','rubberized_track','park_sand','kloppenheim_05','kloofendal_48d_partly_cloudy_puresky']
id('phlist').innerHTML='Материалы и небо — Poly Haven, CC0.<br>'+slugs.map((x,i)=>`<a target="_blank" rel="noopener" href="https://polyhaven.com/a/${x}">${[...names,'Kloppenheim 05','Kloofendal 48d Pure Sky'][i]}</a>`).join(' · ')
const palette=['#d29c79','#989798','#52555a','#b9b4aa','#72934b','#c48c52','#db935e','#ddc5a0']
function original(){return {texturesOn:true,colorOn:true,lighting:true,shadows:true,reflections:true,fx:true,tex:Array(8).fill(true),custom:Array(8).fill(null),az:75.54,elev:60,warm:40,intensity:100,ev:0,contrast:0,sat:0,bloom:10,vignette:13,mapBase:true,mapNormal:true,mapRough:true,mapAO:true,evOn:true,contrastOn:true,satOn:true,bloomOn:true,vignetteOn:true}}
const opt=original(),ui={mode:'view',cam:2,step:7,tab:'textures',split:false,pos:.5,panel:false}
let mapMode=false,available=true,loaded=false,fullResolution=false,toastT,wasSmall=small(),gscale=1,gx=0,gy=0
const ar=(el,active)=>el.setAttribute('aria-pressed',String(active))
function notify(s,ms=2900){clearTimeout(toastT);id('status').hidden=false;id('status').textContent=s;toastT=setTimeout(()=>id('status').hidden=true,ms)}
function toggle(key,label,value=opt[key],front='',cl=''){return `<button role="switch" data-switch="${key}" class="toggle ${cl}" aria-checked="${value}">${front}${label}</button>`}
function range(key,label,min,max,suffix=''){
 const extra=key+'On' in opt?'<button class="tiny" role="switch" aria-checked="'+(opt.fx&&opt[key+'On'])+'" aria-label="'+label+'" data-switch="'+key+'On"></button>':''
 return `<div class="ranges">${extra}<label for="setting${key}">${label}<output>${opt[key]}${suffix}</output></label><input id="setting${key}" type="range" data-k="${key}" data-suffix="${suffix}" min="${min}" max="${max}" value="${opt[key]}"></div>`}
function list(){
 const staged=ui.mode==='steps',out=id('options'),prev=out.scrollTop
 id('panelTitle').textContent=staged?'Этапы визуализации':'Визуализация'
 id('tabs').hidden=staged
 $$('[data-tab]').forEach(e=>e.setAttribute('aria-selected',e.dataset.tab===ui.tab))
 let h=''
 if(staged){
   h=steps.map(([title],i)=>`<button class="stepRow ${ui.step===i?'active':''}" aria-pressed="${ui.step===i}" data-step="${i}"><b>${i+1}</b>${title}</button>`).join('')+`<div class="stepHelp">${steps[ui.step][1]}</div>`
 }else if(ui.tab==='textures'){
   const n=opt.tex.filter(Boolean).length
   if(mapMode){
     h='<button id="mapToggle" class="mapButton">'+icon('left')+' Все материалы</button><p class="small">Эти карты применяются к включённым материалам. Лучше всего разница видна с уровня двора.</p>'
     for(let [k,label,desc] of [['mapBase','Цвет поверхности','Рисунок плитки, волокна дерева и оттенки травы.'],['mapNormal','Микрорельеф','Мелкие детали меняют направление отражённого света.'],['mapRough','Шероховатость','Поверхность рассеивает блики по-разному.'],['mapAO','Затенение','Затемняет швы, поры и мелкие углубления.']]){
       h+=toggle(k,label,opt[k]&&opt.texturesOn)+'<p class="small">'+desc+'</p>'
     }
   }else{
   h=toggle('texturesOn',`Все текстуры <span class="count">${opt.texturesOn?n:0} / 8<span id="texQuality" title="Цветовые карты 4096 × 4096"${fullResolution?'':' hidden'}> · 4K</span></span>`,opt.texturesOn&&n===8,'','all')
   h+=names.map((n,i)=>toggle('m'+i,n,opt.texturesOn&&opt.tex[i],`<img src="./img/m${i}.webp" alt="">`)).join('')
   h+='<button class="mapButton" id="mapToggle">Карты поверхности '+icon('right')+'</button>'
   }
 }else if(ui.tab==='color'){
   h=toggle('colorOn','Базовые цвета')+'<p class="small">При отключении останется светлый макет. Чтобы изменить оттенок, нажмите на образец.</p>'
   h+=names.map((n,i)=>`<label class="sub">${n}<input type="color" aria-label="Цвет · ${n}" data-color="${i}" value="${opt.custom[i]||palette[i]}"></label>`).join('')
 }else if(ui.tab==='light'){
   h=toggle('lighting','Солнечный свет')+`<div class="swatches">${['Утро','День','Вечер'].map((s,i)=>`<button data-preset="${i}" class="${opt.lighting&&opt.az===[-18,75.54,148][i]?'active':''}">${s}</button>`).join('')}</div>`
   h+=toggle('shadows','Тени',opt.shadows&&opt.lighting)+toggle('reflections','Отражения в окнах')
   h+=range('az','Направление',-180,180,'°')+range('elev','Высота солнца',8,86,'°')+range('intensity','Сила света',0,165,'%')+range('warm','Теплота',-100,100)
 }else{
   h=toggle('fx','Постобработка')+range('ev','Экспозиция',-100,100)+range('contrast','Контраст',-40,40,'%')+range('sat','Насыщенность',-100,75,'%')+range('bloom','Свечение',0,100,'%')+range('vignette','Виньетка',0,75,'%')
 }
 out.innerHTML=h;out.scrollTop=prev
}
function slide(){id('splitArea').style.setProperty('--at',100*ui.pos+'%');id('rail').setAttribute('aria-valuenow',Math.round(100*ui.pos));redrawSplit()}
function shell(fit=false){
 const gal=ui.mode==='gallery',st=ui.mode==='steps'
 id('panel').hidden=gal||!ui.panel;id('open').hidden=gal||ui.panel
 id('open').querySelector('span').textContent=st?'Этап '+(ui.step+1):'Настройки'
 id('stage').hidden=gal;id('gallery').hidden=!gal
 id('feature').hidden=!st||ui.panel
 id('feature').innerHTML=`<button id="nextstep">${icon('left')} <span>${ui.step+1} / 8 · ${steps[ui.step][0]}</span> ${icon('right')}</button><p>${steps[ui.step][1]}</p>`
 id('nextstep').onclick=e=>setStep((ui.step+(e.clientX<id('feature').getBoundingClientRect().left+64?7:1))%8)
 ar(id('compare'),ui.split)
 id('splitArea').hidden=gal||!ui.split||!loaded
 id('north').hidden=gal;id('spin').hidden=gal;id('fps').hidden=gal
 $$('[data-mode]').forEach(e=>ar(e,e.dataset.mode===ui.mode))
 $$('[data-cam]').forEach(e=>{ar(e,Number(e.dataset.cam)===ui.cam);e.hidden=st&&e.dataset.cam==='4'})
 document.body.classList.toggle('closeview',!gal&&(ui.cam===1||ui.cam===2))
 id('extent').textContent=ui.cam===4?'Оба корпуса':'100 × 100 м'
 if(!gal){list();layout(fit);slide()}
 else drawPhoto()
}
function drawPhoto(){
 const art=id('art');art.src='./img/render'+ui.cam+'.webp?v=court';art.alt=cams[ui.cam]+' · Blender'
 gscale=1;gx=gy=0;gdraw()
}
function gdraw(){
 if(gscale<=1){gx=0;gy=0}
 const art=id('art')
 gx=Math.max(-art.width*gscale*.42,Math.min(art.width*gscale*.42,gx));gy=Math.max(-art.height*gscale*.42,Math.min(art.height*gscale*.42,gy))
 art.style.transform=`translate(${gx}px,${gy}px) scale(${gscale})`
 art.style.cursor=gscale>1?'grab':'zoom-in';document.body.classList.toggle('zoomed',gscale>1)
}
function setStep(i){
 ui.step=i;ui.split=true
 if(small())ui.panel=false
 shell(false);dirty(true)
}
function select(i,now=false){
 stop();ui.cam=i
 if(small())ui.panel=false
 shell(false);if(ui.mode!=='gallery')setView(i,now)
}
function mode(m){
 if(!available&&m!=='gallery'){notify('Нужен WebGL 2. Пока доступны пять рендеров.');return}
 const prev=ui.mode
 stop();ui.mode=m;ui.panel=!small()&&m!=='gallery'
 ui.split=m==='steps'
 if(ui.split){
  ui.pos=.5
  if(ui.cam===4)ui.cam=0
  if(prev!=='steps')ui.step=7
 }
 document.body.classList.remove('zoomed')
 shell(false);if(m!=='gallery'&&prev!==m)setView(ui.cam,true)
 dirty(true)
}
id('cameras').innerHTML=cams.map((n,i)=>`<button data-cam="${i}"><img alt="" draggable="false" src="./img/s${i}.webp?v=court">${n}</button>`).join('')
$$('[data-cam]').forEach(e=>e.onclick=()=>select(+e.dataset.cam))
$$('[data-mode]').forEach(e=>e.onclick=()=>mode(e.dataset.mode))
$$('[data-tab]').forEach(e=>e.onclick=()=>{ui.tab=e.dataset.tab;mapMode=false;id('options').scrollTop=0;list();layout(false);slide()})
id('open').onclick=()=>{ui.panel=true;shell(false)}
id('closePanel').onclick=()=>{ui.panel=false;shell(false)}
id('options').addEventListener('click',e=>{
 let row=e.target.closest('button');if(!row)return
 if(row.id==='mapToggle'){mapMode=!mapMode;id('options').scrollTop=0;list();layout(false);slide();return}
 const {switch:k,step,preset}=row.dataset
 if(step!=null){setStep(+step);return}
 if(preset!=null){
  const [az,elev,warm,intensity]=[[-18,32,58,92],[75.54,60,40,100],[148,18,95,73]][+preset]
  Object.assign(opt,{lighting:true,az,elev,warm,intensity})
 }else if(k?.match(/^m\d/)){
   const i=+k[1]
   if(!opt.texturesOn){opt.tex.fill(false);opt.texturesOn=true}
   opt.tex[i]=!opt.tex[i]
 }else if(k==='texturesOn'){
   if(opt.texturesOn&&opt.tex.every(Boolean))opt.texturesOn=false
   else{opt.texturesOn=true;opt.tex.fill(true)}
 }else if(k){
   if(k.startsWith('map')&&!opt.texturesOn){opt.texturesOn=true;opt.tex.fill(true);opt[k]=true}
   else if(k.endsWith('On')&&k!=='colorOn'&&!opt.fx){opt.fx=true;opt[k]=true}
   else opt[k]=!opt[k]
   if(k==='shadows'&&!opt.lighting){opt.lighting=true;opt.shadows=true}
 }
 list();if(ui.tab==='post')redrawFilm();else dirty(true)
 if(k)id('options').querySelector('[data-switch="'+k+'"]')?.focus({preventScroll:true})
})
function outFx(){$$('.tiny').forEach(b=>b.setAttribute('aria-checked',opt[b.dataset.switch]))}
id('options').addEventListener('input',e=>{
 const c=e.target.dataset.color,k=e.target.dataset.k
 if(c!=null){opt.custom[c]=e.target.value;opt.colorOn=true}
 if(k){
   opt[k]=+e.target.value;e.target.parentElement.querySelector('output').textContent=opt[k]+e.target.dataset.suffix
   if(ui.tab==='light'){opt.lighting=true;$$('[data-preset]').forEach(e=>e.classList.remove('active'))}
   else{opt.fx=true;opt[k+'On']=true;outFx()}
 }
 id('options').querySelector('.toggle')?.setAttribute('aria-checked','true');if(ui.tab==='light')id('options').querySelector('[data-switch=shadows]')?.setAttribute('aria-checked',opt.shadows)
 if(ui.tab==='post')redrawFilm();else dirty(ui.tab==='light')
})
id('defaults').onclick=()=>{Object.assign(opt,original());mapMode=false;ui.split=ui.mode==='steps';ui.step=7;shell();dirty(true);notify('Исходный вид восстановлен',1400)}
id('compare').onclick=()=>{ui.split=!ui.split;ui.pos=.5;if(small()&&ui.split)ui.panel=false;shell();dirty(true)}
const rail=id('rail')
function setPos(x){ui.pos=Math.min(.98,Math.max(.02,x));slide()}
rail.onpointerdown=e=>{rail.setPointerCapture(e.pointerId);setPos(e.clientX/innerWidth)}
rail.onpointermove=e=>{if(rail.hasPointerCapture(e.pointerId))setPos(e.clientX/innerWidth)}
rail.onkeydown=e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.stopPropagation();e.preventDefault();setPos(ui.pos+(e.key==='ArrowLeft'?-.035:.035))}}
function magnify(k){if(ui.mode==='gallery'){gscale=Math.max(1,Math.min(5,gscale/k));gdraw()}else zoom(k)}
id('plus').onclick=()=>magnify(.77);id('minus').onclick=()=>magnify(1/.77)
id('spin').onclick=spin;id('home').onclick=()=>select(ui.cam)
id('north').onclick=()=>select(3)
id('info').onclick=()=>id('about').showModal();id('closeInfo').onclick=()=>id('about').close()
id('about').addEventListener('click',e=>{if(e.target===id('about')&&!e.target.closest('button')&&((b)=>e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)(id('about').getBoundingClientRect()))id('about').close()})
const fullBtn=id('full')
if(!document.fullscreenEnabled&&!document.webkitFullscreenEnabled)fullBtn.hidden=true
fullBtn.onclick=async()=>{
 try{
   if(document.fullscreenElement||document.webkitFullscreenElement)await(document.exitFullscreen||document.webkitExitFullscreen).call(document)
   else await(document.documentElement.requestFullscreen||document.documentElement.webkitRequestFullscreen).call(document.documentElement)
 }catch{notify('Полный экран недоступен в этом браузере')}
}
document.addEventListener('fullscreenchange',()=>fullBtn.innerHTML=icon(document.fullscreenElement?'min':'max'))
window.addEventListener('resize',()=>{if(wasSmall!==small()){ui.panel=!small()&&ui.mode!=='gallery';wasSmall=small()}shell(true)})
window.addEventListener('keydown',e=>{
 if(id('about').open||e.target.tagName==='INPUT')return
 if(e.key==='Escape'){if(ui.split){ui.split=false;dirty(true)}else ui.panel=false;shell()}
 if(['ArrowLeft','ArrowRight'].includes(e.key)){
  const d=e.key==='ArrowLeft'?-1:1
  if(ui.mode==='steps')setStep((ui.step+d+8)%8)
  else select((ui.cam+d+5)%5)
 }
})
const gallery=id('gallery'),pts=new Map()
let prevDist,move=0
gallery.addEventListener('wheel',e=>{e.preventDefault();magnify(e.deltaY>0?1.16:.86)},{passive:false})
gallery.onpointerdown=e=>{gallery.setPointerCapture(e.pointerId);pts.set(e.pointerId,[e.clientX,e.clientY]);move=0;prevDist=0}
gallery.onpointermove=e=>{
 if(!pts.has(e.pointerId))return
 let [x,y]=pts.get(e.pointerId);pts.set(e.pointerId,[e.clientX,e.clientY]);move+=Math.hypot(x-e.clientX,y-e.clientY)
 if(pts.size===2){
   const [a,b]=[...pts.values()],dist=Math.hypot(a[0]-b[0],a[1]-b[1]);if(prevDist&&dist>4)magnify(prevDist/dist)
   prevDist=dist
 }else if(gscale>1){gx+=e.clientX-x;gy+=e.clientY-y;gdraw()}
}
gallery.onpointerup=e=>{if(move<5&&pts.size===1){gscale=gscale>1?1:2;gdraw()}pts.delete(e.pointerId)}
gallery.onpointercancel=e=>pts.delete(e.pointerId)
shell()
function fallback(e){
 console.warn('3D unavailable:',e);available=false;mode('gallery');id('pre').hidden=true
 notify('WebGL 2 недоступен. Открыты рендеры из Blender.',6200)
}
document.addEventListener('gpuLost',fallback)
boot(opt,ui).then(()=>{
 loaded=true;id('splitArea').hidden=ui.mode==='gallery'||!ui.split;id('pre').style.opacity=0;setTimeout(()=>id('pre').hidden=true,350)
 load4K().then(ok=>{
   fullResolution=ok
   const label=id('texQuality')
   if(label)label.hidden=!ok
 }).catch(e=>console.warn('4K:',e))
}).catch(fallback)

