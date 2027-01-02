#!/usr/bin/env bash
# UI smoke check: drives the built game in a browser through the main paths and fails on
# a console error or a missing result. app.ts has no unit tests; this checks its wiring.
# Usage: bash tools/smoke.sh <url>   (starts no server; pass the URL of a served build)
# Needs playwright-cli; set PWCLI to its path if it is not on PATH.
set -uo pipefail
URL=${1:?usage: bash tools/smoke.sh <url>}
P=${PWCLI:-playwright-cli}
S=smoke$$
fail=0
ev(){ "$P" -s=$S eval "$1" 2>&1 | grep -A1 "### Result" | tail -1; }
expect(){ local label=$1 value=$2 pattern=$3; if [[ $value =~ $pattern ]]; then echo "ok   $label: $value"; else echo "FAIL $label: $value (expected /$pattern/)"; fail=1; fi; }
click(){ ev "()=>{const b=[...document.querySelectorAll('button')].find(b=>b.offsetParent&&!b.disabled&&b.textContent.trim().startsWith('$1'));b?.click();return b?b.textContent.trim().slice(0,24):'none'}"; }
altitude(){ ev "()=>document.body.innerText.match(/(高度|Altitude)\\s*([\\d.]+)\\s*(k?m)/)?.slice(2).join('')??'none'"; }
# The game has started when the boot screen is gone: 2 s on a quiet machine, 12 s on a busy one. A page about to be left
# is marked, so that the wait is for the next one.
booted(){ local i; for i in $(seq 60); do [[ $(ev "()=>!window.smokeLeft&&!!document.getElementById('boot')?.classList.contains('done')") == *true* ]] && { sleep 1; return; }; sleep 1; done; echo "FAIL boot: no start within 60 s"; fail=1; }
# A change of screen runs behind the veil (transition-veil.ts): it is over when body has no data-transit.
arrived(){ ev "()=>new Promise(r=>{const t=()=>document.body.dataset.transit?setTimeout(t,50):r(1);t()})" >/dev/null; }
"$P" -s=$S open "$URL" >/dev/null 2>&1; booted
ev "()=>{window.smokeLeft=1;localStorage.clear();location.reload();return 1}" >/dev/null; booted
expect "first steps" "$(ev "()=>document.getElementById('centerFirstSteps')?.hidden===false")" '^"?true"?$'
ev "()=>{document.getElementById('centerTracking').click();return 1}" >/dev/null; arrived; sleep 1
expect "tracking opens" "$(ev "()=>document.getElementById('station')?.hidden===false")" 'true'
"$P" -s=$S press Escape >/dev/null 2>&1; sleep 1
expect "tracking closes" "$(ev "()=>document.getElementById('station').hidden&&!document.getElementById('spaceCenter').hidden")" 'true'
ev "()=>{document.getElementById('enterVAB').click();return 1}" >/dev/null; arrived; sleep 3
expect "every group of parts has parts" "$(ev "()=>{const g=[...document.querySelectorAll('#categories button')],n=b=>{b.click();return document.querySelectorAll('.partcard').length},all=n(g[0]),each=g.slice(1).map(n),again=n(g[0]);return each.length>6&&each.every(x=>x>0&&x<all)&&again===all}")" 'true'
expect "part selected" "$(ev "()=>{const c=[...document.querySelectorAll('.partcard')][1];c.click();return document.querySelector('.partcard.active, .partcard[aria-pressed=\"true\"]')?'yes':c?'clicked':'none'}")" 'yes|clicked'
"$P" -s=$S press Escape >/dev/null 2>&1
# A new player starts with the rocket that comes home; the checks below place on top of it.
expect "default craft" "$(ev "()=>document.getElementById('craftName').value")" 'Skylark'
expect "orbit figure" "$(ev "()=>document.getElementById('orbitNeedValue').textContent")" '高度|Altitude|軌道|Orbit|発射台|pad'
ev "()=>{document.getElementById('examples').click();document.querySelector('[data-example=\"first-rocket\"]').click();return 1}" >/dev/null; sleep 2
count(){ ev "()=>document.getElementById('assemblyTreeCount').textContent"; }
before=$(count)
# (The list is written only while it is open.)
ev "()=>{document.getElementById('assemblyTree').open=true;return 1}" >/dev/null; sleep 1
ev "()=>{[...document.querySelectorAll('#assemblyTreeRows button')].at(-1).click();document.activeElement?.blur();return 1}" >/dev/null; sleep 1
"$P" -s=$S press Delete >/dev/null 2>&1; sleep 1; deleted=$(count)
"$P" -s=$S press Control+z >/dev/null 2>&1; sleep 1; undone=$(count)
"$P" -s=$S press Control+y >/dev/null 2>&1; sleep 1; redone=$(count)
"$P" -s=$S press Control+z >/dev/null 2>&1; sleep 1
# The last part of the list goes with its symmetric copies, or alone.
[[ $before == "$undone" && $deleted == "$redone" && $before != "$deleted" ]] && steps=yes || steps=no
expect "delete/undo/redo" "$steps $before $deleted $undone $redone" '^yes'
ev "()=>{const cards=[...document.querySelectorAll('.partcard')];(cards.find(c=>/小型タンク|Small tank/.test(c.textContent))??cards.find(c=>c.dataset.card==='tank'))?.click();return 1}" >/dev/null; sleep 1
# Place on the top attachment node of the default rocket, wherever the view has framed it (the canvas takes pointer events, not page clicks).
expect "place part" "$(ev "async()=>{const {sceneCore}=await import(new URL('scene.js',location.href));const {markers,camera,canvas}=sceneCore();const c=canvas.getBoundingClientRect(),at=markers.children.map(m=>m.getWorldPosition(m.position.clone())).sort((a,b)=>b.y-a.y)[0].project(camera);const o={clientX:c.left+(at.x+1)/2*c.width,clientY:c.top+(1-at.y)/2*c.height,bubbles:true,button:0,pointerId:1,isPrimary:true};for(const t of ['pointermove','pointerdown','pointerup'])canvas.dispatchEvent(new PointerEvent(t,o));await new Promise(r=>setTimeout(r,800));return document.getElementById('assemblyTreeCount').textContent}")" "^\"$((${before//\"/}+1))\"$"
"$P" -s=$S press Control+z >/dev/null 2>&1; sleep 1
expect "example dialog" "$(click 見本機)" '見本機'
ev "()=>{document.querySelector('[data-example=\"first-rocket\"]')?.click();document.getElementById('modal').open&&document.getElementById('modal').close();return 1}" >/dev/null; sleep 2
expect "save craft" "$(click 保存)" '保存'
ev "()=>{document.getElementById('launch').click();return 1}" >/dev/null; arrived; sleep 6
"$P" -s=$S press Space >/dev/null 2>&1; "$P" -s=$S press z >/dev/null 2>&1; sleep 6
expect "climbing" "$(altitude)" '^"?[0-9.]+k?m"?$'
# A test, a look, back to the hall as if it had not been, and off again: Esc, one press, the departure, Z, Space.
world(){ ev "async()=>{const {state}=await import('./app-state.js');return [state.flight?'flight':'hall',(state.parkedWorld?.vessels??[]).length,(state.parkedWorld?.history??[]).length,state.parts.length].join(' ')}"; }
"$P" -s=$S press Escape >/dev/null 2>&1; sleep 1
expect "Esc stops the flight" "$(ev "async()=>{const {state}=await import('./app-state.js'),t=state.flight.time;await new Promise(r=>setTimeout(r,700));return document.getElementById('modal').open&&!document.getElementById('menuRevert').disabled&&state.flight.time===t}")" 'true'
ev "()=>{document.getElementById('menuRevert').click();return 1}" >/dev/null; arrived; sleep 2
expect "back as if not flown" "$(world)" '^"?hall 0 0 [1-9][0-9]*"?$'
ev "()=>{document.getElementById('launch').click();return 1}" >/dev/null; arrived; sleep 3
"$P" -s=$S press z >/dev/null 2>&1; "$P" -s=$S press Space >/dev/null 2>&1; sleep 6
expect "off again" "$(world)" '^"?flight 1 1 '
expect "climbing again" "$(altitude)" '^"?[0-9.]+k?m"?$'
# A camera key is not piloting: held, it leaves the time warp as it is (2x is allowed under thrust).
"$P" -s=$S press Period >/dev/null 2>&1; "$P" -s=$S keydown ArrowLeft >/dev/null 2>&1; sleep 1
expect "camera key keeps warp" "$(ev "()=>document.getElementById('warp').value")" '^"?2"?$'
"$P" -s=$S keyup ArrowLeft >/dev/null 2>&1; "$P" -s=$S press Slash >/dev/null 2>&1
"$P" -s=$S press F5 >/dev/null 2>&1; sleep 1
"$P" -s=$S press m >/dev/null 2>&1; arrived; sleep 2
expect "map open" "$(ev "()=>!!document.querySelector('#orbitOverlay:not([hidden])')||document.body.classList.contains('map-open')||!document.getElementById('orbitOverlay')?.hidden")" 'true'
"$P" -s=$S press m >/dev/null 2>&1; sleep 1
"$P" -s=$S press F9 >/dev/null 2>&1; arrived; sleep 2
expect "quick load" "$(ev "()=>document.getElementById('toast')?.textContent")" '復元|restored'
# The restored flight is the game save from here on, so that an autosave after it counts (it is earlier than before).
expect "quick load saved" "$(ev "async()=>{const {state}=await import('./app-state.js');return JSON.parse(localStorage.getItem('nemonaut-game-v1')).world.universalTime===state.flight.universalTime}")" 'true'
click 宇宙センター >/dev/null; arrived; sleep 2
ev "()=>{document.getElementById('centerTracking').click();return 1}" >/dev/null; arrived; sleep 1
expect "resume from tracking" "$(click 観察を再開)" '観察'
arrived; sleep 3
expect "resumed flight" "$(altitude)" '^"?[0-9.]+k?m"?$'
click 探査計画 >/dev/null; sleep 1
ev "()=>{window.smokeLeft=1;localStorage.setItem('nemonaut-lang','en');location.reload();return 1}" >/dev/null; booted
expect "english center" "$(ev "()=>{const JA=/[぀-ヿ㐀-鿿]/;const w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);let n,c=0;while(n=w.nextNode())if(JA.test(n.data)&&!/^(SCRIPT|STYLE)$/.test(n.parentNode.tagName))c++;return c}")" '^"?0"?$'
ev "()=>{localStorage.setItem('nemonaut-lang','ja');return 1}" >/dev/null
errors=$("$P" -s=$S console 2>&1 | grep -o "Errors: [0-9]*" | head -1)
expect "console" "$errors" 'Errors: 0'
"$P" -s=$S close >/dev/null 2>&1
exit $fail
