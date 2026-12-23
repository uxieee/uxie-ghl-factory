// What a visitor sees of a page that the tool wrote, measured in a real browser. The markup and the base rules are ours (fixtures/page-look.css):
// only the class names that our rules select, in the order in which a public page nests them. A machine without a browser skips these tests.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { tempDir } from '../_tmp.mjs';

const BASE = readFileSync(new URL('../fixtures/page-look.css', import.meta.url), 'utf8');
const inCache = (dir, names) => { try { return readdirSync(dir).filter((d) => /^chromium(_headless_shell)?-\d+$/.test(d)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1])).flatMap((d) => names.map((n) => join(dir, d, n))); } catch { return []; } };
/** The path of a Chrome or Chromium on this machine, or null. PAGE_LOOK_BROWSER names one; "none" means: skip. */
export function findBrowser(env = process.env, home = homedir()) {
  if (env.PAGE_LOOK_BROWSER) return env.PAGE_LOOK_BROWSER === 'none' ? null : env.PAGE_LOOK_BROWSER;
  const names = ['chrome-headless-shell-mac-arm64/chrome-headless-shell', 'chrome-headless-shell-mac-x64/chrome-headless-shell', 'chrome-headless-shell-linux64/chrome-headless-shell', 'chrome-linux/headless_shell', 'chrome-linux64/chrome', 'chrome-linux/chrome'];
  return [...inCache(join(home, 'Library/Caches/ms-playwright'), names), ...inCache(join(home, '.cache/ms-playwright'), names), '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((path) => existsSync(path)) ?? null;
}

const val = (x) => (x && typeof x === 'object' && 'value' in x ? x.value : x);
const PICTURE = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='800' height='400'/%3E";
function markup(node) {
  const css = val(node.extra?.nodeId) ?? node.id; const cls = Object.values(node.class ?? {}).map(val).filter((x) => typeof x === 'string').join(' '); const text = val(node.extra?.text) ?? '';
  const box = (inner, own = node.id) => `<div id="${node.id}" class="${own}" data-box>${inner}</div>`;
  // The two classes of a text stand on one element. All others have their first class on the box.
  if (/^(heading|sub-heading|paragraph|rich-text|bulletList)$/.test(node.meta)) return box(`<div class="${node.id} text-output ${css} ${cls}" data-el>${text}</div>`, '');
  if (node.meta === 'button') return box(`<button class="${css} ${cls}" data-el><span class="main-heading-button" data-words>${text}</span></button>`);
  if (node.meta === 'image') return box(`<div class="look-picture image-container ${css}"><img src="${PICTURE}" class="${cls}" data-el></div>`);
  // A drawing has a width of its own. A video or a form has none: it is as wide as its box.
  return box(`<div class="${css} ${cls}" data-el><div data-words style="height:40px${/^(svg|qr-code)$/.test(node.meta) ? ';width:120px' : ''}"></div></div>`);
}
const MEASURE = `const vis=(c)=>parseFloat(c.borderTopWidth)>0&&c.borderTopStyle!=='none';
const out=[...document.querySelectorAll('.look-column')].map((col)=>{const from=col.getBoundingClientRect();return [...col.querySelectorAll('[data-box]')].map((box)=>{const el=box.querySelector('[data-el]');const r=(x)=>{const a=x.getBoundingClientRect();return {x:a.left-from.left,y:a.top-from.top,w:a.width,h:a.height};};
const chain=[];for(let x=el;x!==col;x=x.parentElement)chain.push(getComputedStyle(x));const c=chain[0];const words=el.querySelector('[data-words]');
return {box:r(box),el:r(el),words:words?r(words):null,column:from.width,colours:chain.map((s)=>s.backgroundColor).filter((x)=>x!=='rgba(0, 0, 0, 0)'),frames:chain.map((s,i)=>vis(s)?(i?'around it ':'')+s.borderTopWidth+' '+s.borderTopColor:null).filter(Boolean),opacity:chain.reduce((n,s)=>n*Number(s.opacity),1),shadows:chain.filter((s)=>s.boxShadow!=='none').length,align:c.textAlign,lineHeight:c.lineHeight,colour:c.color};});});`;

/** { width: one list for each section, with { box, el, words, column, colours, frames, opacity, … } for each element }. */
export function lookOf(page, widths, browser) {
  const dir = tempDir('page-look-'); const file = join(dir, 'page.html');
  const body = page.sections.map((s) => `<style>${s.general?.sectionStyles ?? ''}</style><div class="look-column">${s.elements.filter((n) => n.type === 'element').map(markup).join('')}</div>`).join('');
  writeFileSync(file, `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>${BASE}</style></head><body class="hl_page-preview--content">${body}<script type="application/json" id="out"></script><script>addEventListener('load',()=>{${MEASURE}document.getElementById('out').textContent=JSON.stringify(out);})</script></body></html>`);
  return Object.fromEntries(widths.map((width) => {
    let dom; try { dom = execFileSync(browser, ['--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--force-device-scale-factor=1', '--host-resolver-rules=MAP * 127.0.0.1:9', `--user-data-dir=${join(dir, `profile-${width}`)}`, `--window-size=${width},900`, '--dump-dom', `file://${file}`], { encoding: 'utf8', timeout: 60_000, maxBuffer: 5e7, stdio: ['ignore', 'pipe', 'ignore'] }); }
    // On a busy machine Chrome prints the whole page and then ends with an error, because closing took too long. The measure is there then.
    catch (e) { dom = String(e.stdout ?? ''); if (!/id="out">[^<]+<\/script>[\s\S]*<\/html>/.test(dom)) throw e; }
    return [width, JSON.parse(/id="out">([\s\S]*?)<\/script>/.exec(dom)[1])];
  }));
}
