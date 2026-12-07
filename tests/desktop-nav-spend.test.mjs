import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const app=readFileSync(new URL('../artifacts/market-compass/src/App.tsx',import.meta.url),'utf8');
const css=readFileSync(new URL('../artifacts/market-compass/src/ionic-shell.css',import.meta.url),'utf8');
test('desktop AI retains the desktop navigation and chat occupies remaining column',()=>{
 const sidebar=app.match(/<aside[^>]+aria-label="Desktop navigation"/)?.[0];
 assert.ok(sidebar);
 assert.match(sidebar,/lg:flex/);
 assert.doesNotMatch(sidebar,/path===/);
 assert.match(css,/\.mc-fullscreen-chat-shell \{[^}]*display:grid;grid-template-columns:248px minmax\(0,1fr\)/);
 assert.match(css,/\.mc-fullscreen-chat-shell \.mc-ionic-footer \{display:none !important;\}/);
 assert.match(css,/\.mc-fullscreen-chat-shell \.mc-mobile-tabbar \{display:none !important;\}/);
});
test('Spend replaces Markets on primary tabs, with Markets still in the menu',()=>{
 const nav=app.match(/const navItems = \[[\s\S]*?\];/)?.[0];
 assert.ok(nav);
 assert.match(nav,/href: '\/expenses', label: 'Spend'/);
 assert.doesNotMatch(nav,/href: '\/markets'/);
 assert.match(app,/\['\/', '\/expenses', '\/assistant'\].includes\(item.href\)/);
 assert.match(app,/\['\/','\/expenses','\/assistant'\].includes\(activePath\)/);
 assert.match(app,/const activePath=path.startsWith\('\/expenses\/'\)\?'\/expenses':path/);
 assert.match(app,/label:'Markets',href:'\/markets'/);
 assert.match(app,/<Route path="\/markets"/);
});
