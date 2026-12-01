/* Зимовий режим: сніг, сніжні шапки на блоках, іній, гірлянда.
 * Окремий модуль: не впливає на логіку тривог. Під час тривоги й відбою ховається сам.
 *
 * Керування:
 *  - кнопка-сніжинка у верхній стрічці (вибір зберігається на цьому пристрої);
 *  - ?winter=on / ?winter=off в адресі (теж запам'ятовується), ?winter=auto — скинути вибір;
 *  - cfg.winter.mode у assets/config.js: "auto" (за сезоном), "on", "off".
 */
(() => {
'use strict';
const cfg = (window.WALL_CONFIG && window.WALL_CONFIG.winter) || {};
const STORAGE_KEY = 'vlnasv-winter-mode';
const body = document.body;
const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function readStored(){try{return localStorage.getItem(STORAGE_KEY)||'';}catch(_){return '';}}
function writeStored(value){try{if(value)localStorage.setItem(STORAGE_KEY,value);else localStorage.removeItem(STORAGE_KEY);}catch(_){}}

function inSeason(now = new Date()){
  const md = (now.getMonth()+1)*100 + now.getDate();
  const parse = (value, fallback) => {const m=/^(\d{2})-(\d{2})$/.exec(String(value||''));return m?Number(m[1])*100+Number(m[2]):fallback;};
  const from = parse(cfg.seasonFrom, 1201), to = parse(cfg.seasonTo, 228);
  return from <= to ? md >= from && md <= to : md >= from || md <= to;
}
function decideEnabled(){
  const stored = readStored();
  if (stored === 'on') return true;
  if (stored === 'off') return false;
  if (cfg.mode === 'on') return true;
  if (cfg.mode === 'off') return false;
  return inSeason();
}
const urlMode = new URLSearchParams(location.search).get('winter');
if (urlMode === 'on' || urlMode === 'off') writeStored(urlMode);
if (urlMode === 'auto') writeStored('');

let enabled = decideEnabled();
const suppressed = () => body.classList.contains('danger-active') || body.classList.contains('all-clear');

/* ---------- Полотно снігу ---------- */
const canvas = document.createElement('canvas');
canvas.className = 'winter-snow';
canvas.setAttribute('aria-hidden', 'true');
body.append(canvas);
const ctx = canvas.getContext('2d');
let W = 0, H = 0, DPR = 1, flakes = [], caps = null, glints = [], rafId = 0, lastTs = 0;

function makeSprite(size, draw){const c=document.createElement('canvas');c.width=c.height=size;draw(c.getContext('2d'),size);return c;}
// М'яка «пухнаста» сніжинка
const dotSprite = makeSprite(32,(g,s)=>{const r=s/2;const grad=g.createRadialGradient(r,r,0,r,r,r);grad.addColorStop(0,'rgba(255,255,255,1)');grad.addColorStop(.45,'rgba(255,255,255,.85)');grad.addColorStop(1,'rgba(255,255,255,0)');g.fillStyle=grad;g.fillRect(0,0,s,s);});
// Кристал з шістьма променями та гілочками
const crystalSprite = makeSprite(64,(g,s)=>{
  const c=s/2;g.translate(c,c);g.strokeStyle='rgba(255,255,255,.95)';g.lineCap='round';
  g.shadowColor='rgba(200,230,255,.9)';g.shadowBlur=4;
  for(let i=0;i<6;i++){
    g.save();g.rotate(i*Math.PI/3);
    g.lineWidth=2.4;g.beginPath();g.moveTo(0,0);g.lineTo(0,-c+5);g.stroke();
    g.lineWidth=1.6;
    for(const [y,len] of [[-c*.38,c*.22],[-c*.62,c*.17]]){g.beginPath();g.moveTo(0,y);g.lineTo(-len,y-len*.9);g.moveTo(0,y);g.lineTo(len,y-len*.9);g.stroke();}
    g.restore();
  }
  g.fillStyle='rgba(255,255,255,1)';g.beginPath();g.arc(0,0,3,0,Math.PI*2);g.fill();
});

function rand(a,b){return a+Math.random()*(b-a);}
function newFlake(anywhere){
  const z = Math.random();                          // 0 — далеко, 1 — близько
  const crystal = z > .9;
  return {
    x: rand(-20, W+20), y: anywhere ? rand(-H*.1, H) : rand(-60, -10), z, crystal,
    size: crystal ? rand(10, 18) : 1.8 + z*z*6.5,
    vy: 16 + z*58 + rand(-4,4),
    sway: rand(8, 26)*(.4+z), swayF: rand(.25,.8), phase: rand(0,Math.PI*2),
    rot: rand(0,Math.PI*2), vr: rand(-.6,.6),
    alpha: crystal ? rand(.75,.95) : .35 + z*.6
  };
}
function resize(){
  DPR = Math.min(window.devicePixelRatio||1, 1.5);
  W = window.innerWidth; H = window.innerHeight;
  canvas.width = Math.round(W*DPR); canvas.height = Math.round(H*DPR);
  const density = Number(cfg.density)>0 ? Number(cfg.density) : 1;
  const target = Math.round(Math.max(70, Math.min(240, W*H/9000)) * density);
  while (flakes.length < target) flakes.push(newFlake(true));
  flakes.length = target;
  caps = null;
}

/* ---------- Сніжні шапки на верхніх краях блоків ---------- */
const CAP_TARGETS = ['.command-strip','.map-panel','.alert-card','.weather-card','.birthday-card','.schedule'];
function seeded(seed){let s=seed%2147483647;if(s<=0)s+=2147483646;return()=>(s=s*16807%2147483647)/2147483647;}
function buildCaps(){
  const off = document.createElement('canvas');off.width=canvas.width;off.height=canvas.height;
  const g = off.getContext('2d');g.scale(DPR,DPR);
  glints = [];
  CAP_TARGETS.forEach((selector, index) => {
    const el = document.querySelector(selector);
    if (!el || el.hidden) return;
    const r = el.getBoundingClientRect();
    if (r.width < 40 || r.height < 10) return;
    const rnd = seeded(97 + index*131 + Math.round(r.width));
    const maxH = selector === '.command-strip' ? 5 : Math.min(11, 5 + r.width/260);
    const left = r.left - 2, right = r.right + 2, base = r.top + 1.5;
    const waves = [[rnd()*6, 0.012+rnd()*.01, maxH*.35],[rnd()*6, 0.035+rnd()*.02, maxH*.18],[rnd()*6, 0.09+rnd()*.05, maxH*.08]];
    const heightAt = x => {
      const t = (x-left)/(right-left);
      const edge = Math.min(1, Math.min(t, 1-t)*14);                 // плавні краї замету
      let h = maxH*.55; for (const [p,f,a] of waves) h += Math.sin(p + x*f)*a;
      return Math.max(1.5, h) * Math.sqrt(Math.max(0, edge));
    };
    g.beginPath();g.moveTo(left, base);
    for (let x = left; x <= right; x += 3) g.lineTo(x, base - heightAt(x));
    g.lineTo(right, base);
    // Нависання снігу трохи нижче краю блоку
    for (let x = right; x >= left; x -= 6) g.lineTo(x, base + 1.5 + Math.max(0, Math.sin(x*.07 + index))*1.6);
    g.closePath();
    const grad = g.createLinearGradient(0, base-maxH, 0, base+3);
    grad.addColorStop(0, '#FFFFFF'); grad.addColorStop(.7, '#EEF6FF'); grad.addColorStop(1, '#CFE3F7');
    g.save();g.shadowColor='rgba(0,0,0,.45)';g.shadowBlur=4;g.shadowOffsetY=1.5;g.fillStyle=grad;g.fill();g.restore();
    // Блакитний відблиск зверху
    g.save();g.clip();g.fillStyle='rgba(180,215,255,.25)';g.fillRect(left, base-maxH, right-left, maxH*.35);g.restore();
    for (let i = 0; i < Math.max(2, Math.round(r.width/180)); i++) {
      const x = left + 10 + rnd()*(right-left-20);
      glints.push({x, y: base - heightAt(x)*rnd(), phase: rnd()*Math.PI*2, speed: .6 + rnd()*1.2});
    }
  });
  caps = off;
}

/* ---------- Анімація ---------- */
let wind = 0;
function frame(ts){
  rafId = 0;
  if (!enabled || suppressed() || document.hidden) return;
  const dt = Math.min(.05, lastTs ? (ts - lastTs)/1000 : .016); lastTs = ts;
  const t = ts/1000;
  wind = Math.sin(t*.07)*14 + Math.sin(t*.023+1.3)*10 + 6;   // повільний мінливий вітер
  ctx.setTransform(DPR,0,0,DPR,0,0);
  ctx.clearRect(0,0,W,H);
  if (!caps) buildCaps();
  ctx.setTransform(1,0,0,1,0,0);ctx.drawImage(caps,0,0);ctx.setTransform(DPR,0,0,DPR,0,0);
  for (const gl of glints) {
    const a = Math.max(0, Math.sin(t*gl.speed + gl.phase)); if (a < .55) continue;
    const s = 1.5 + a*2.5;ctx.globalAlpha = (a-.55)*2.2;
    ctx.drawImage(crystalSprite, gl.x - s, gl.y - s, s*2, s*2);
  }
  for (const f of flakes) {
    f.y += f.vy*dt;
    f.x += (wind*(.35+f.z) + Math.cos(t*f.swayF + f.phase)*f.sway*.6)*dt;
    f.rot += f.vr*dt;
    if (f.y > H + 20 || f.x < -40 || f.x > W + 40) { Object.assign(f, newFlake(false)); if (wind > 0 && Math.random() < .3) f.x = rand(-40, W*.3); }
    ctx.globalAlpha = f.alpha;
    if (f.crystal) {
      ctx.save();ctx.translate(f.x, f.y);ctx.rotate(f.rot);ctx.drawImage(crystalSprite, -f.size, -f.size, f.size*2, f.size*2);ctx.restore();
    } else {
      const s = f.size*2.2;ctx.drawImage(dotSprite, f.x - s/2, f.y - s/2, s, s);
    }
  }
  ctx.globalAlpha = 1;
  schedule();
}
function schedule(){ if (!rafId) rafId = requestAnimationFrame(frame); }
function drawStatic(){ // для prefers-reduced-motion: лише шапки, без падіння
  ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,canvas.width,canvas.height);
  if (!caps) buildCaps(); ctx.drawImage(caps,0,0);
}

/* ---------- Гірлянда ---------- */
const garland = document.createElement('div');
garland.className = 'winter-garland';garland.setAttribute('aria-hidden','true');
body.append(garland);
const BULB_COLORS = ['gold','red','green','blue','white'];
function buildGarland(){
  const width = window.innerWidth, span = width < 900 ? 90 : 150, sag = 16, top = 3;
  const segments = Math.max(4, Math.round(width/span)), step = width/segments;
  let wire = `M0 ${top}`;
  for (let i = 0; i < segments; i++) wire += ` Q${(i+.5)*step} ${top+sag*2} ${(i+1)*step} ${top}`;
  let bulbs = '', n = 0;
  for (let i = 0; i < segments; i++) {
    for (const p of [.2,.5,.8]) {
      const x = (i+p)*step, y = top + 2*p*(1-p)*sag*2;           // точка на кривій Безьє
      const color = BULB_COLORS[n % BULB_COLORS.length];
      const delay = ((n*0.37) % 2.6).toFixed(2);
      bulbs += `<g class="bulb bulb-${color}" style="animation-delay:-${delay}s" transform="translate(${x.toFixed(1)} ${y.toFixed(1)})">`+
               `<circle class="bulb-glow" r="17" cy="10"/><rect class="bulb-cap" x="-3" y="-1" width="6" height="4" rx="1"/><ellipse class="bulb-body" cy="10" rx="5" ry="7.5"/><ellipse class="bulb-shine" cx="-1.6" cy="7" rx="1.2" ry="2.4"/></g>`;
      n++;
    }
  }
  const glow = c => `<radialGradient id="glow-${c[0]}"><stop offset="0" stop-color="${c[1]}" stop-opacity=".75"/><stop offset="1" stop-color="${c[1]}" stop-opacity="0"/></radialGradient>`;
  garland.innerHTML = `<svg width="${width}" height="${top+sag+34}" viewBox="0 0 ${width} ${top+sag+34}"><defs>${
    [['gold','#FFC233'],['red','#FF4D4D'],['green','#4CDB6B'],['blue','#5AB4FF'],['white','#FFFFFF']].map(glow).join('')
  }</defs><path class="garland-wire" d="${wire}"/>${bulbs}</svg>`;
}

/* ---------- Кнопка-сніжинка ---------- */
function makeToggle(){
  const button = document.createElement('button');
  button.type = 'button';button.className = 'winter-toggle';
  button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 2v20M3.3 7l17.4 10M3.3 17 20.7 7"/><path d="m9.5 3.8 2.5 2 2.5-2M9.5 20.2l2.5-2 2.5 2M4.3 10.2l3-.8-.8-3M19.7 13.8l-3 .8.8 3M4.3 13.8l3 .8-.8 3M19.7 10.2l-3-.8.8-3"/></g></svg>';
  button.addEventListener('click', () => { setEnabled(!enabled); writeStored(enabled ? 'on' : 'off'); });
  const strip = document.querySelector('.command-strip');
  (strip || body).append(button);
  return button;
}
const toggle = makeToggle();

/* ---------- Увімкнення / вимкнення ---------- */
function apply(){
  const visible = enabled && !suppressed();
  body.classList.toggle('winter', enabled);
  body.classList.toggle('winter-visible', visible);
  toggle.setAttribute('aria-pressed', String(enabled));
  toggle.title = enabled ? 'Зимова атмосфера увімкнена — натисніть, щоб вимкнути' : 'Увімкнути зимову атмосферу (сніг, іній, гірлянда)';
  if (visible) {
    if (!garland.firstChild) buildGarland();
    if (reducedMotion) drawStatic(); else { lastTs = 0; schedule(); }
  } else {
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
  }
}
function setEnabled(value){ enabled = value; caps = null; apply(); }

resize();
apply();
let resizeTimer = 0;
window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { resize(); buildGarland(); apply(); }, 200); });
document.addEventListener('visibilitychange', apply);
// Тривога/відбій змінюють класи body — ховаємо або повертаємо зиму.
new MutationObserver(() => { const visible = enabled && !suppressed(); if (visible !== body.classList.contains('winter-visible')) apply(); })
  .observe(body, { attributes: true, attributeFilter: ['class'] });
// Розміри блоків можуть змінитися (дні народження, шрифти) — оновлюємо шапки.
setInterval(() => { caps = null; if (reducedMotion && enabled && !suppressed()) drawStatic(); }, 15000);
document.fonts && document.fonts.ready.then(() => { caps = null; });
window.WinterMode = { set: value => { setEnabled(Boolean(value)); writeStored(value ? 'on' : 'off'); }, reset: () => { writeStored(''); setEnabled(decideEnabled()); } };
})();
