import { chromium } from 'playwright';
import fs from 'node:fs';
const b=await chromium.launch({executablePath:'/usr/bin/google-chrome'});
const p=await b.newPage();
const css=fs.readFileSync('src/cosmetic/ads.css','utf8');
await p.setContent('<div class="adsbygoogle" id="a">x</div>');
const r=await p.evaluate((css)=>{const s=document.createElement('style');s.textContent=css;document.head.append(s);const rules=s.sheet.cssRules;return {n:rules.length, groups:(css.match(/\{display/g)||[]).length, disp:getComputedStyle(document.getElementById('a')).display, first: rules[0]?.cssText.slice(0,80)}},css);
console.log(r);
await b.close();
