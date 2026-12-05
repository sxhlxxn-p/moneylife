// Character-led events and real monthly progression with explicit API fixtures.
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const {chromium}=require('playwright');
const path=require('node:path');
const catalog=require('../Shared/life-events.json');
const root=path.resolve(__dirname,'..');
const url='http://127.0.0.1:'+(process.env.EXPERIENCE_UI_PORT||5196);
let server,browser;
before(async()=>{
  server=spawn(process.execPath,['scripts/dev-server.cjs'],{cwd:root,env:{...process.env,PORT:new URL(url).port},stdio:'ignore'});
  for(let i=0;i<200;i++){try{if((await fetch(url)).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
  browser=await chromium.launch({headless:true,...(process.platform==='win32'?{executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'}:{})});
});
after(async()=>{await browser?.close();if(server?.exitCode===null)await new Promise(r=>{server.once('exit',r);server.kill();});});
async function open(t,viewport={width:1366,height:900}){
  const context=await browser.newContext({viewport,reducedMotion:'reduce'});t.after(()=>context.close());
  const page=await context.newPage(),errors=[];
  await page.route('https://fonts.googleapis.com/**',route=>route.abort());
  page.on('pageerror',error=>errors.push(error.message));t.after(()=>assert.deepEqual(errors,[]));
  await page.goto(url);await page.locator('#game-continue').click();return page;
}

test('큰 금액은 억·만 단위로 읽고 입력한 원 단위는 그대로 보존한다',async t=>{
  const page=await open(t);
  await page.evaluate(()=>mlShowPage('finance'));
  await page.locator('#ml-cash').fill('134021014');
  await page.locator('#ml-saved').fill('0');
  assert.equal(await page.locator('#ml-cash').inputValue(),'134,021,014');
  assert.equal(await page.locator('#ml-cash-readable').innerText(),'1억 3,402만 1,014원');
  assert.equal(await page.locator('#ml-total-assets').innerText(),'1억 3,402만 1,014원');
  for(const viewport of [{width:1366,height:625},{width:390,height:844},{width:320,height:740}]){
    await page.setViewportSize(viewport);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  }
});

test('AI·저장 창은 중앙 팝업으로 열리고 초안·키보드 초점·원래 컨트롤을 유지한다',async t=>{
  const page=await open(t);
  for(const viewport of [{width:1366,height:625},{width:390,height:844},{width:320,height:740}]){
    await page.setViewportSize(viewport);
    const aiButton=page.getByRole('button',{name:/AI로 계획 바꾸기/});
    await aiButton.click();
    assert.equal(await page.locator('#modal h2').innerText(),'AI로 계획 바꾸기');
    assert.equal(await page.locator('#money-life-app').evaluate(e=>e.inert),true);
    await page.locator('#modal #ask').fill('다음 달부터 생활비 20만 원 줄여줘');
    const inputBox=await page.locator('#modal #ask').boundingBox();
    const introBox=await page.locator('#modal .dialog-intro').boundingBox();
    const submitBox=await page.locator('#modal [data-plan-action=ai-ask]').boundingBox();
    assert.ok(introBox.y+introBox.height<=inputBox.y,'intro never overlaps the input');
    assert.ok(inputBox.y+inputBox.height+8<=submitBox.y,'input never overlaps the action');
    assert.equal(await page.locator('#ask').count(),1);
    await page.keyboard.press('Escape');
    assert.equal(await aiButton.evaluate(e=>e===document.activeElement),true);
    assert.equal(await page.locator('#ask').inputValue(),'다음 달부터 생활비 20만 원 줄여줘');
    const storage=viewport.width>1023?page.locator('.desktop-storage-trigger'):page.locator('.journey-drawer > summary');
    await storage.click();
    assert.equal(await page.locator('#modal h2').innerText(),'여정 저장·불러오기');
    assert.equal(await page.locator('#modal [data-plan-action=save]').isVisible(),true);
    const box=await page.locator('#modal').boundingBox();
    const overlayBox=await page.locator('#overlay').boundingBox();
    assert.ok(Math.abs(box.x+box.width/2-overlayBox.x-overlayBox.width/2)<2,'dialog is centered');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    assert.equal(await page.locator('#modal').evaluate(e=>e.scrollWidth<=e.clientWidth),true);
    await page.evaluate(()=>show('<h2>저장한 여정</h2><p>다른 창으로 전환</p>'));
    assert.equal(await page.locator('.journey-drawer .server-tools [data-plan-action=save]').count(),1);
    assert.equal(await page.locator('#serverstatus').count(),1);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#money-life-app').evaluate(e=>e.inert),false);
  }
  await page.locator('.journey-drawer > summary').click();
  await page.locator('#modal [data-plan-action=paper-open]').click();
  assert.equal(await page.locator('#ml-page-investment').isVisible(),true);
  assert.equal(await page.locator('#overlay').isVisible(),false);
  assert.equal(await page.locator('#money-life-app').evaluate(e=>e.inert),false);
  assert.equal(await page.locator('.journey-drawer .server-tools').count(),1);
});
test('월 정산·작은 목표 달성·다음 장과 재접속은 실제 자산을 유지한다',{timeout:30000},async t=>{
  const page=await open(t);
  const expected=await page.evaluate(()=>simulate()[2].total);
  await page.locator('#ml-one-month').click();
  assert.equal(await page.locator('#life-settlement').isVisible(),true);
  assert.match(await page.locator('#life-settlement').innerText(),/저축 이동\s*70만 원/);
  await page.locator('#ml-one-month').click();
  await page.locator('#life-chapter-continue').waitFor();
  assert.equal(await page.locator('#overlay').getAttribute('data-scene'),'life-milestone');
  assert.equal(await page.evaluate(()=>simulate()[JourneyStore.current.month].total),expected);
  assert.equal(await page.evaluate(()=>JourneyStore.current.timer),null);
  await page.locator('#life-chapter-continue').click();
  assert.equal(await page.evaluate(()=>JourneyStore.current.month),2);
  assert.match(await page.locator('#ml-game-chapter').innerText(),/2장/);
  await page.reload();await page.locator('#game-continue').click();
  assert.equal(await page.locator('#overlay').isVisible(),false);
  assert.equal(await page.evaluate(()=>JourneyStore.current.month),2);
  await page.locator('.life-album-trigger').click();
  assert.equal(await page.locator('.life-chapter-step.is-complete').count(),1);
  assert.match(await page.locator('.life-chapter-list').innerText(),/2026년 12월/);
});

test('비교 화면의 같은 지표는 같은 행에 정렬되고 모바일에서는 한 계획씩 읽는다',{timeout:30000},async t=>{
  const page=await open(t);
  await page.locator('.play-header-tools [data-page="report"]').click();
  const rows=await page.locator('.ml-report-item').evaluateAll(cards=>cards.map(card=>[...card.querySelectorAll('dl > div')].map(group=>group.getBoundingClientRect().top)));
  for(let i=0;i<3;i++)assert.ok(Math.max(...rows.map(row=>row[i]))-Math.min(...rows.map(row=>row[i]))<2);
  assert.ok(await page.locator('.ml-report-item dt').first().evaluate(e=>parseFloat(getComputedStyle(e).fontSize))>=12);
  await page.setViewportSize({width:320,height:740});
  for(const name of ['처음 계획','내 선택','가정 실험']){
    await page.getByRole('tab',{name,exact:true}).click();
    assert.equal(await page.locator('.ml-report-item:visible').count(),1);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  }
});

test('팝업은 제목에서 시작하고 키보드 초점과 닫기 후 위치를 유지한다',{timeout:30000},async t=>{
  const page=await open(t);
  await page.locator('.life-album-trigger').click();
  assert.equal(await page.locator('#modal h2').evaluate(e=>e===document.activeElement),true);
  assert.equal(await page.locator('#modal').evaluate(e=>e.getAnimations().length),0,'reduced motion does not animate the dialog');
  await page.locator('#life-album-report').focus();await page.keyboard.press('Tab');
  assert.equal(await page.locator('#modal .close').evaluate(e=>e===document.activeElement),true);
  await page.keyboard.press('Shift+Tab');
  assert.equal(await page.locator('#life-album-report').evaluate(e=>e===document.activeElement),true);
  await page.evaluate(()=>show('<h2>상세 내역</h2><details><summary id="test-detail-summary">내역 펼치기</summary><p>월별 내역</p></details><button class="btn" id="test-dialog-action">확인</button>'));
  assert.equal(await page.locator('#modal').evaluate(e=>e.scrollTop),0);
  await page.keyboard.press('Tab');assert.equal(await page.locator('#test-detail-summary').evaluate(e=>e===document.activeElement),true);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.life-album-trigger').evaluate(e=>e===document.activeElement),true);
});

test('AI 비교에서 자산 증가와 부족 기간 증가의 강조 방향을 구분한다',{timeout:30000},async t=>{
  const page=await open(t);
  await page.evaluate(()=>{show('<h2>계획 비교</h2><div id="test-comparison"></div>');renderAIComparison(document.getElementById('test-comparison'),{baseGoalMonth:0,candidateGoalMonth:1,finalAssetsDifference:100000,shortageMonthsDifference:3},120);});
  const values=page.locator('.ai-comparison-metrics dd');
  assert.equal(await values.nth(2).getAttribute('data-money-direction'),'positive');
  assert.equal(await values.nth(3).getAttribute('data-money-direction'),'negative');
  const color=await values.nth(3).evaluate(e=>getComputedStyle(e).color.match(/\d+/g).map(Number));
  assert.ok(color[0]>color[1]&&color[0]>color[2]);
});

test('비동기로 팝업 제목이 교체되어도 제목 연결과 입력 초점이 유지된다',async t=>{
  const page=await open(t);
  await page.evaluate(()=>show('<h2>불러오는 중</h2><div id="async-dialog-body"></div>'));
  await page.evaluate(()=>{
    const heading=document.createElement('h2');heading.textContent='다음 달 조건';
    document.querySelector('#modal h2').replaceWith(heading);
  });
  await page.waitForFunction(()=>document.getElementById(document.getElementById('overlay').getAttribute('aria-labelledby'))?.textContent==='다음 달 조건');
  assert.equal(await page.locator('#modal h2').evaluate(e=>e===document.activeElement),true);
  await page.evaluate(()=>{
    const input=document.createElement('input');input.id='async-dialog-input';input.setAttribute('aria-label','금액');
    document.getElementById('async-dialog-body').append(input);input.focus();
    document.querySelector('#modal h2').textContent='조건을 입력하세요';
  });
  await page.locator('#async-dialog-input').fill('1234');
  assert.equal(await page.locator('#async-dialog-input').evaluate(e=>e===document.activeElement),true);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#money-life-app').evaluate(e=>e.inert),false);
});

test('모든 인생 선택 결과는 오른쪽 패널에서 내부 스크롤 없이 확인한다',async t=>{
  const page=await open(t);
  for(const viewport of [{width:1024,height:560},{width:1366,height:625},{width:1920,height:1080}]){
    await page.setViewportSize(viewport);
    for(const month of [12,30,48,72,96])for(const accepted of [true,false]){
      await page.evaluate(({month,accepted})=>{
        JourneyStore.set('mods',[]);JourneyStore.set('rateMods',[]);JourneyStore.set('events',new Set());
        JourneyStore.set('month',month);const reference=simulate();
        if(accepted)JourneyStore.set('mods',eventMods(month));
        JourneyStore.mutate('events','add',month);const candidate=simulate();render();
        showChoiceResult(reference,candidate,month,accepted);
      },{month,accepted});
      const result=await page.locator('#game-choice-result').boundingBox();
      const event=await page.locator('.ml-event-card').boundingBox();
      const receipt=await page.locator('#game-month-receipt').boundingBox();
      assert.ok(Math.abs(result.width-event.width)<=1,'choice result uses the same full width as the next event');
      assert.ok(receipt&&Math.abs(receipt.width-event.width)<=1,'current month ledger remains in its own section');
      assert.ok(result.y+result.height<=event.y+1,`result and next event never overlap ${JSON.stringify({viewport,month,accepted,result,event})}`);
      assert.ok(event.y-(result.y+result.height)<=1,'no empty filler between result and event');
      assert.equal(await page.locator('#game-choice-result').evaluate(e=>!['scroll','auto'].includes(getComputedStyle(e).overflowY)&&e.scrollHeight<=e.clientHeight+1),true,'no result scrollbar');
      assert.equal(await page.locator('.play-flow-grid').evaluate(e=>e.scrollHeight<=e.clientHeight+1),true,'result and event fit the right column');
      for(const button of await page.locator('#game-choice-result button').all()){
        const box=await button.boundingBox();assert.ok(box.y>=0&&box.y+box.height<=viewport.height,'action stays visible');
      }
    }
  }
});

test('오른쪽 목표·이벤트·월 정산은 내용 순서대로 붙고 화면 크기에 따라 복원된다',async t=>{
  const page=await open(t);
  for(const viewport of [{width:1024,height:560},{width:1366,height:625},{width:1920,height:1080}]){
    await page.setViewportSize(viewport);
    for(const month of [0,1,12,30,120]){
      await page.evaluate(month=>{JourneyStore.set('month',month);render();},month);
      const flow=await page.locator('.play-flow-grid').boundingBox();
      const stage=await page.locator('.play-stage').boundingBox();
      const story=await page.locator('#play-dialogue').boundingBox();
      const event=await page.locator('.ml-event-card').boundingBox();
      const receipt=await page.locator('#game-month-receipt').boundingBox();
      assert.ok(Math.abs(story.width-event.width)<=1,'mission and next event share one width');
      assert.ok(flow.y+flow.height<=stage.y+stage.height+1,`right column stays inside the stage: ${JSON.stringify({viewport,month,flow,stage,story,event,receipt})}`);
      assert.ok(Math.abs(event.y-story.y-story.height)<=1,`story and next event are adjacent ${JSON.stringify({viewport,month,story,event})}`);
      assert.ok(Math.abs(receipt.y-event.y-event.height)<=1,'receipt follows the event');
      assert.ok(Math.abs(receipt.y+receipt.height-flow.y-flow.height)<=1,`ledger background reaches the panel bottom: ${JSON.stringify({viewport,month,flow,receipt})}`);
    }
  }
  await page.setViewportSize({width:390,height:844});
  await page.locator('.play-stage > #game-month-receipt').waitFor({state:'attached'});
  assert.equal(await page.locator('.play-stage > #game-month-receipt').count(),1,'mobile restores its original flow');
  assert.equal(await page.locator('#game-month-receipt').count(),1);
});

test('긴 목표는 왼쪽에 한 번 표시하고 오른쪽 안내와 월 진행 버튼은 겹치지 않는다',async t=>{
  const page=await open(t);
  const name='서울에서 나만의 작은 공간 마련하기';
  await page.evaluate(name=>{JourneyStore.set('goalName',name);JourneyStore.set('month',48);JourneyStore.set('events',new Set([12,30,48]));render();},name);
  for(const viewport of [{width:1440,height:660},{width:1280,height:720},{width:1024,height:560}]){
    await page.setViewportSize(viewport);
    assert.equal(await page.locator('#ml-game-goal-name').innerText(),name);
    assert.notEqual(await page.locator('#game-story-title').innerText(),name);
    assert.equal(await page.locator('#life-mission-progress').isVisible(),false);
    assert.equal(await page.locator('#life-mission-amount').isVisible(),false);
    const button=await page.locator('#ml-one-month').boundingBox();
    const next=await page.locator('.ml-event-card').boundingBox();
    assert.ok(button.y+button.height<=next.y,`complete action fits above the next card ${JSON.stringify({viewport,button,next})}`);
  }
  await page.locator('#life-mission-open').click();
  assert.equal(await page.locator('#ml-page-goal').isVisible(),true);
});

test('설정 초안은 다른 화면을 다녀와도 유지되고 적용 후에는 저장값을 따른다',async t=>{
  const page=await open(t);
  await page.evaluate(()=>mlShowPage('settings'));
  const snapshot=await page.evaluate(()=>JSON.stringify(JourneyStore.snapshot()));
  await page.locator('#ml-setting-saving').fill('990000');
  await page.locator('#ml-setting-rate').fill('4.5');
  await page.evaluate(()=>{mlShowPage('assets');mlShowPage('goal');mlShowPage('settings');});
  assert.equal(await page.locator('#ml-setting-saving').inputValue(),'990,000');
  assert.equal(await page.locator('#ml-setting-rate').inputValue(),'4.5');
  assert.equal(await page.evaluate(()=>JSON.stringify(JourneyStore.snapshot())),snapshot,'draft never changes the plan');
  await page.locator('#ml-apply-settings').click();
  await page.evaluate(()=>{mlShowPage('assets');mlShowPage('settings');});
  assert.equal(await page.locator('#ml-setting-saving').inputValue(),'990,000');
  assert.equal(await page.locator('#ml-apply-settings').isDisabled(),true);
  assert.match(await page.locator('#settings-change-receipt').innerText(),/99만 원/);
});

test('설정 오류는 해당 필드 옆에서 설명하고 고친 뒤 적용할 수 있다',async t=>{
  const page=await open(t,{width:390,height:844});await page.evaluate(()=>mlShowPage('settings'));
  const snapshot=await page.evaluate(()=>JSON.stringify(JourneyStore.snapshot()));
  await page.locator('#ml-setting-saving').fill('');await page.locator('#ml-setting-rate').fill('9');
  await page.locator('#ml-apply-settings').click();
  assert.match(await page.locator('#ml-setting-saving-error').innerText(),/정수/);
  assert.match(await page.locator('#ml-setting-rate-error').innerText(),/0~8%/);
  assert.equal(await page.locator('#ml-setting-saving').evaluate(e=>e===document.activeElement),true);
  assert.equal(await page.evaluate(()=>JSON.stringify(JourneyStore.snapshot())),snapshot);
  await page.locator('#ml-setting-saving').fill('900000');await page.locator('#ml-setting-rate').fill('4');
  assert.equal(await page.locator('#ml-setting-rate-error').isVisible(),false);
  await page.locator('#ml-apply-settings').click();
  assert.match(await page.locator('#settings-change-receipt').innerText(),/90만 원/);
});

test('AI 빈 입력은 필드에서 안내하고 Ctrl+Enter와 추가 답변 Enter로 요청한다',async t=>{
  const page=await open(t);
  await page.route('**/api/plans',route=>route.fulfill({status:201,contentType:'application/json',body:JSON.stringify({id:'ui-ai-plan'})}));
  let parses=0;
  await page.route('**/api/ai/parse-change',route=>{
    parses++;
    const body=route.request().postDataJSON();
    return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({message:body.message,basePlanId:'ui-ai-plan',...(parses===1?{status:'needs_clarification',question:'얼마를 줄일까요?',clarificationId:'ui-clarification'}:{status:'ready',proposalId:'ui-proposal',preview:['다음 달부터 생활비 20만 원 감소'],previewDetails:[]})})});
  });
  await page.getByRole('button',{name:/AI로 계획 바꾸기/}).click();
  await page.getByRole('button',{name:'변경안 확인',exact:true}).click();
  assert.equal(await page.locator('#ask').getAttribute('aria-invalid'),'true');
  assert.match(await page.locator('#ai-editor-status').innerText(),/입력해주세요/);
  assert.equal(parses,0);
  await page.locator('#ask').fill('생활비를 줄이고 싶어요');
  assert.equal(await page.locator('#ask').getAttribute('aria-invalid'),null);
  await page.locator('#ask').press('Control+Enter');
  await page.getByLabel('추가 답변').waitFor();await page.waitForFunction(()=>!serverPlanBusy);
  await page.getByLabel('추가 답변').press('Enter');
  assert.equal(parses,1);
  assert.match(await page.locator('#ai-followup-error').innerText(),/입력해주세요/);
  await page.getByLabel('추가 답변').fill('20만 원');
  await page.getByLabel('추가 답변').press('Enter');
  await page.locator('#aiapply').waitFor();assert.equal(parses,2);
});

test('저장 목록의 늦은 응답은 닫거나 새로 연 창을 덮어쓰지 않는다',async t=>{
  const page=await open(t);
  let release,started;
  const gate=new Promise(resolve=>release=resolve),arrived=new Promise(resolve=>started=resolve);
  t.after(()=>release());
  await page.route(/\/api\/plans\?/,async route=>{started();await gate;await route.fulfill({status:200,contentType:'application/json',body:'[]'});});
  await page.evaluate(()=>{void openServerPlans();});
  await arrived;await page.locator('.dialog-loading').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.life-album-trigger').click();
  const title=await page.locator('#modal h2').innerText();
  release();await page.waitForFunction(()=>!serverPlanBusy);
  assert.equal(await page.locator('#modal h2').innerText(),title);
  assert.equal(await page.locator('#serverplans').count(),0);
});

test('여정 불러오기 중 창을 닫고 이동하면 현재 진행을 뒤늦게 바꾸지 않는다',async t=>{
  const page=await open(t);let release,started;
  const gate=new Promise(resolve=>release=resolve),arrived=new Promise(resolve=>started=resolve);
  t.after(()=>release());
  const original=await page.evaluate(()=>JourneyStore.snapshot());
  const plan={id:'late-load-plan',schemaVersion:1,goalBasis:'net_assets',state:structuredClone(original)};
  plan.state.initial.cash=123456;
  await page.route(/\/api\/plans\?/,route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify([{id:plan.id,name:'이전 여정',month:0,createdAt:1796079600}])}));
  await page.route('**/api/plans/late-load-plan',async route=>{started();await gate;await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(plan)});});
  await page.evaluate(()=>openServerPlans());await page.locator('#serverplans button').click();await arrived;
  await page.keyboard.press('Escape');await page.evaluate(()=>mlShowPage('assets'));release();
  await page.waitForFunction(()=>!serverPlanBusy);
  assert.deepEqual(await page.evaluate(()=>JourneyStore.snapshot()),original);
  assert.equal(await page.locator('#ml-page-assets').isVisible(),true);
});

test('저장 목록 오류는 같은 창에서 재시도하고 빈 목록에서 저장 메뉴로 이어진다',async t=>{
  const page=await open(t);let calls=0;
  await page.route(/\/api\/plans\?/,route=>{calls++;return route.fulfill({status:calls===1?503:200,contentType:'application/json',body:calls===1?JSON.stringify({detail:'TEMPORARY_ERROR'}):'[]'});});
  await page.evaluate(()=>openServerPlans());
  await page.locator('#dialog-request-error').waitFor();
  await page.locator('#dialog-request-retry').click();
  await page.getByRole('button',{name:'저장 메뉴 열기',exact:true}).waitFor();
  await page.getByRole('button',{name:'저장 메뉴 열기',exact:true}).click();
  assert.equal(await page.locator('#modal [data-plan-action=save]').isVisible(),true);
});

test('AI 요청 중 창을 닫고 이동하면 늦은 변경안이 화면을 다시 가리지 않는다',async t=>{
  const page=await open(t);let release,started;
  const gate=new Promise(resolve=>release=resolve),arrived=new Promise(resolve=>started=resolve);
  t.after(()=>release());
  await page.route('**/api/plans',route=>route.fulfill({status:201,contentType:'application/json',body:JSON.stringify({id:'dismissed-ai-plan'})}));
  await page.route('**/api/ai/parse-change',async route=>{started();await gate;await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({status:'ready',message:'생활비 변경',proposalId:'dismissed-ai-proposal',preview:['생활비 20만 원 감소'],previewDetails:[]})});});
  await page.getByRole('button',{name:/AI로 계획 바꾸기/}).click();
  await page.locator('#ask').fill('다음 달 생활비를 20만 원 줄여줘');
  const snapshot=await page.evaluate(()=>JSON.stringify(JourneyStore.snapshot()));
  await page.getByRole('button',{name:'변경안 확인',exact:true}).click();await arrived;
  await page.keyboard.press('Escape');await page.evaluate(()=>mlShowPage('assets'));
  release();await page.waitForFunction(()=>!serverPlanBusy);
  assert.equal(await page.locator('#overlay').isVisible(),false);
  assert.equal(await page.locator('#ml-page-assets').isVisible(),true);
  assert.equal(await page.evaluate(()=>JSON.stringify(JourneyStore.snapshot())),snapshot);
});

test('저장 완료 응답은 이후에 연 이야기 창을 닫지 않는다',async t=>{
  const page=await open(t);let release,started;
  const gate=new Promise(resolve=>release=resolve),arrived=new Promise(resolve=>started=resolve);
  t.after(()=>release());
  await page.route('**/api/plan-saves',route=>route.fulfill({status:201,contentType:'application/json',body:JSON.stringify({id:'background-save-plan'})}));
  await page.route('**/api/simulations',async route=>{started();await gate;await route.fulfill({status:201,contentType:'application/json',body:'{}'});});
  await page.locator('.desktop-storage-trigger').click();
  await page.locator('#modal [data-plan-action=save]').click();await arrived;
  await page.keyboard.press('Escape');await page.locator('.life-album-trigger').click();
  const title=await page.locator('#modal h2').innerText();release();await page.waitForFunction(()=>!serverPlanBusy);
  assert.equal(await page.locator('#modal h2').innerText(),title);
  assert.equal(await page.locator('#overlay').isVisible(),true);
});

test('작은 휴대폰과 가로 화면에서도 팝업 내용과 닫기 버튼이 창 안에 들어온다',async t=>{
  const page=await open(t);
  for(const viewport of [{width:320,height:568},{width:844,height:390}]){
    await page.setViewportSize(viewport);
    for(const scene of ['ai','storage','event','album','news']){
      await page.evaluate(scene=>{
        if(scene==='ai')openAIEditor();
        if(scene==='storage')openJourneyStorage();
        if(scene==='event')eventPreview(12);
        if(scene==='album')LifeJourney.showAlbum();
        if(scene==='news')NewsGame.demo();
      },scene);
      const box=await page.locator('#modal').boundingBox();
      assert.ok(box.y>=0&&box.y+box.height<=viewport.height+1,scene+' fits the height');
      assert.equal(await page.locator('#modal').evaluate(e=>e.scrollWidth<=e.clientWidth),true,scene+' fits the width');
      assert.equal(await page.locator('#overlay').evaluate(e=>Boolean(document.getElementById(e.getAttribute('aria-labelledby')))),true,scene+' has a title');
      await page.locator('#modal .close').click();
      assert.equal(await page.locator('#overlay').isVisible(),false);
    }
  }
});

test('마을 이름표를 눌러 장소를 열고 결과 화면의 이야기에서 마을로 돌아온다',{timeout:30000},async t=>{
  const page=await open(t);
  await page.locator('.ml-building.home strong').click();await page.locator('#game-place-next').waitFor();
  assert.equal(await page.evaluate(()=>JourneyStore.current.month),0);await page.keyboard.press('Escape');
  await page.evaluate(()=>{JourneyStore.set('month',13);JourneyStore.set('events',new Set([12]));JourneyStore.set('logs',[{month:12,text:EV[12].a}]);render();});
  await page.locator('.ml-building.home strong').click();
  assert.equal(await page.locator('.life-place-wallet').isVisible(),true);
  assert.match(await page.locator('#modal').innerText(),/나의 집과 일상/);
  await page.keyboard.press('Escape');
  await page.locator('.play-header-tools [data-page="report"]').click();await page.locator('#life-report-story').click();
  await page.locator('#life-album-back').click();
  assert.equal(await page.locator('#ml-page-dashboard').isVisible(),true);
});

test('모바일에서는 날짜 옆에서 한 달을 진행하고 목표 초안은 화면 갱신에도 유지한다',{timeout:30000},async t=>{
  const page=await open(t,{width:320,height:740});
  const box=await page.locator('#life-step-control').boundingBox();
  assert.ok(box&&box.y+box.height<=740);
  await page.locator('#life-step-control').click();assert.equal(await page.evaluate(()=>JourneyStore.current.month),1);
  await page.locator('#ml-mobile-toggle').click();await page.locator('#ml-main-nav [data-page="goal"]').click();
  await page.locator('#ml-goal-amount').fill('87654321');
  await page.locator('#ml-goal-amount').evaluate(e=>e.setSelectionRange(3,3));
  await page.evaluate(()=>render());
  assert.equal(await page.locator('#ml-goal-amount').inputValue(),'87,654,321');
  assert.equal(await page.locator('#ml-goal-amount').evaluate(e=>e.selectionStart),3);
  assert.equal(await page.locator('#goal-save-state').innerText(),'저장 전 변경');
});

test('목표에 도달한 뒤 지출이 커지면 과거 달성과 현재 부족분을 구분한다',{timeout:30000},async t=>{
  const page=await open(t);
  await page.evaluate(()=>{JourneyStore.set('start',{...JourneyStore.current.start,target:1100});JourneyStore.set('mods',[{type:'once',v:2000,m:3,end:null}]);JourneyStore.set('month',3);render();});
  assert.match(await page.locator('#game-story-title').innerText(),/다시 준비/);
  assert.match(await page.locator('#game-story-body').innerText(),/지금은 목표보다.*부족/);
  assert.match(await page.locator('#life-mission-amount').innerText(),/−/);
  await page.locator('#life-mission-open').click();assert.equal(await page.locator('#ml-page-goal').isVisible(),true);
});

test('이벤트와 겹친 목표 달성은 선택 후 확인하고 닫은 팝업은 다시 강제하지 않는다',{timeout:30000},async t=>{
  const page=await open(t);
  await page.route('**/api/event-branches',async route=>{
    const command=route.request().postDataJSON(),state=structuredClone(command.base.state);
    state.events.push(12);state.logs.unshift({month:12,text:catalog.events[0].b});
    await route.fulfill({status:201,contentType:'application/json',body:JSON.stringify({plan:{id:'coincident-goal',schemaVersion:1,goalBasis:'net_assets',state}})});
  });
  await page.evaluate(()=>{JourneyStore.set('start',{...JourneyStore.current.start,income:168.3334});JourneyStore.set('baseSaving',0);JourneyStore.set('baseRate',0);JourneyStore.set('month',11);render();});
  await page.locator('#ml-one-month').click();await page.locator('.eventoptions button').last().click();
  await page.waitForFunction(()=>JourneyStore.current.events.has(12)&&!serverPlanBusy);
  await page.locator('#game-choice-result button').first().click();
  await page.locator('#life-chapter-continue').waitFor();assert.equal(await page.evaluate(()=>JourneyStore.current.month),12);
  await page.keyboard.press('Escape');await page.locator('#game-choice-result button').first().click();
  assert.equal(await page.evaluate(()=>JourneyStore.current.month),13);
});

test('마지막 여정의 미달성 목표와 늦은 도달을 정확히 설명한다',{timeout:30000},async t=>{
  const page=await open(t);
  await page.evaluate(()=>{JourneyStore.set('start',{...JourneyStore.current.start,target:1000000});JourneyStore.set('month',120);render();LifeJourney.showAlbum();});
  assert.match(await page.locator('.life-chapter-list').innerText(),/이번 여정에서는 미도달/);
  assert.doesNotMatch(await page.locator('.life-chapter-list').innerText(),/앞으로 만들어갈/);
  assert.match(await page.locator('.life-empty').innerText(),/저장된 인생 선택이 없어요/);
  await page.keyboard.press('Escape');
  await page.evaluate(()=>{JourneyStore.set('start',{...JourneyStore.current.start,target:1100});JourneyStore.set('goalMonths',1);JourneyStore.set('month',1);LifeJourney.reset();render();});
  await page.locator('#ml-one-month').click();await page.locator('#life-next-goal').waitFor();
  assert.match(await page.locator('.life-goal-timing').innerText(),/기한보다 1개월 늦게/);
});

test('소득 없는 시작과 생활비 부족을 구분하고 작은 PC에서도 두 번째 목표가 겹치지 않는다',{timeout:30000},async t=>{
  const page=await open(t,{width:1024,height:560});
  await page.evaluate(()=>{window.originalStart={...JourneyStore.current.start};JourneyStore.set('month',2);render();});
  assert.match(await page.locator('#game-story-title').innerText(),/시작 생활비/);
  assert.equal(await page.locator('#ml-one-month').evaluate(button=>{const r=button.getBoundingClientRect();return button.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));}),true);
  await page.evaluate(()=>{JourneyStore.set('start',{...originalStart,income:0,expense:0});JourneyStore.set('month',0);render();});
  assert.doesNotMatch(await page.locator('#ml-world-title').innerText(),/월급/);
  await page.locator('#ml-one-month').click();assert.match(await page.locator('#ml-world-title').innerText(),/소득 없이/);
  await page.evaluate(()=>{JourneyStore.set('start',{...originalStart,income:0,expense:50000});render();});
  assert.match(await page.locator('#game-story-body').innerText(),/부족액/);
  assert.equal(await page.locator('.play-flow-grid').evaluate(e=>{
    const style=getComputedStyle(e);
    return !['auto','scroll'].includes(style.overflowY)&&e.scrollHeight<=e.clientHeight+1;
  }),true,'right panel fits without an internal scrollbar');
  const missionLink=await page.locator('#life-mission-open').boundingBox();
  const nextEvent=await page.locator('.ml-event-card').boundingBox();
  assert.ok(missionLink.y+missionLink.height<=nextEvent.y,'mission link stays above the next event');
  await page.locator('#life-mission-open').click();assert.equal(await page.locator('#ml-page-assets').isVisible(),true);
});

test('독립 선택은 다음 달에 마을을 바꾸고 다음 이벤트의 이야기에 이어진다',{timeout:30000},async t=>{
  const page=await open(t);
  await page.route('**/api/event-branches',async route=>{
    const command=route.request().postDataJSON(),state=structuredClone(command.base.state);
    const event=catalog.events.find(item=>item.month===command.eventMonth);
    state.events.push(event.month);state.logs.unshift({month:event.month,text:command.accepted?event.a:event.b});
    if(command.accepted)state.changes.push(...event.rule.effects.map(effect=>({type:effect.type,v:effect.value,m:event.month+1,end:null})));
    await route.fulfill({status:201,contentType:'application/json',body:JSON.stringify({plan:{id:'life-story-fixture',schemaVersion:1,goalBasis:'net_assets',state}})});
  });
  await page.evaluate(()=>{JourneyStore.set('month',12);render();eventPreview(12);});
  await page.locator('.eventoptions button').first().click();
  await page.waitForFunction(()=>JourneyStore.current.events.has(12)&&!serverPlanBusy);
  assert.equal(await page.locator('.ml-world').getAttribute('data-life-home'),'family');
  await page.locator('#game-choice-result button').first().click();
  assert.equal(await page.evaluate(()=>JourneyStore.current.month),13);
  assert.equal(await page.locator('.ml-world').getAttribute('data-life-home'),'independent');
  assert.match(await page.locator('.ml-building.home strong').innerText(),/나의 집/);
  await page.reload();await page.locator('#game-continue').click();
  assert.equal(await page.locator('.ml-world').getAttribute('data-life-home'),'independent');
  await page.evaluate(()=>{JourneyStore.set('month',30);render();eventPreview(30);});
  assert.match(await page.locator('.life-event-context').innerText(),/독립을 선택한 뒤/);
  for(const [width,height] of [[1366,768],[375,667],[320,740]]){
    await page.setViewportSize({width,height});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    const box=await page.locator('#modal').boundingBox();assert.ok(box.x>=0&&box.y>=0&&box.y+box.height<=height+1);
    await page.locator('.eventoptions button').last().scrollIntoViewIfNeeded();
    assert.equal(await page.locator('.eventoptions button').last().isEnabled(),true);
  }
});

test('낮은 PC 화면에서도 월 정산 뒤 진행 버튼과 다음 이벤트가 겹치지 않는다',{timeout:30000},async t=>{
  const page=await open(t,{width:1024,height:560});
  await page.locator('#ml-one-month').click();
  const fit=await page.locator('#ml-one-month').evaluate(button=>{
    const rect=button.getBoundingClientRect(),top=document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2);
    const actor=document.querySelector('.play-avatar').getBoundingClientRect(),world=document.querySelector('.ml-world').getBoundingClientRect();
    return {clickable:button.contains(top),actorVisible:actor.bottom<=world.bottom+1&&actor.top>=world.top,overflow:document.documentElement.scrollHeight>innerHeight};
  });
  assert.deepEqual(fit,{clickable:true,actorVisible:true,overflow:false});
  await page.locator('#ml-one-month').click();await page.locator('#life-chapter-continue').waitFor();
});

test('한 달에 여러 목표를 넘으면 최종 목표를 축하하고 다음 목표는 직접 정한다',{timeout:30000},async t=>{
  const page=await open(t);
  await page.evaluate(()=>{JourneyStore.set('start',{...JourneyStore.current.start,target:1100,income:1000});render();});
  const expected=await page.evaluate(()=>simulate()[1].total);
  await page.locator('#ml-one-month').click();await page.locator('#life-next-goal').waitFor();
  assert.equal(await page.evaluate(()=>simulate()[1].total),expected);
  await page.locator('#life-next-goal').click();
  assert.equal(await page.locator('#ml-page-goal').isVisible(),true);
  assert.equal(await page.evaluate(()=>JourneyStore.current.start.target),1100);
});

test('목표와 인생 선택이 같은 달이면 선택 팝업을 먼저 보여준다',{timeout:30000},async t=>{
  const page=await open(t);
  await page.evaluate(()=>{JourneyStore.set('start',{...JourneyStore.current.start,income:168.3334});JourneyStore.set('baseSaving',0);JourneyStore.set('baseRate',0);JourneyStore.set('month',11);render();});
  await page.locator('#ml-one-month').click();
  assert.equal(await page.locator('#overlay').getAttribute('data-scene'),'event');
  await page.waitForTimeout(100);
  assert.equal(await page.locator('#overlay').getAttribute('data-scene'),'event');
  assert.equal(await page.locator('#life-chapter-continue').count(),0);
  assert.equal(await page.evaluate(()=>JourneyStore.current.month),12);
});

test('마지막 선택 뒤에는 남은 일상을 진행하고 120개월에서 여정을 마친다',{timeout:30000},async t=>{
  const page=await open(t);
  await page.evaluate(()=>{JourneyStore.set('events',new Set([12,30,48,72,96]));JourneyStore.set('month',97);JourneyStore.set('speed',12);render();});
  assert.match(await page.locator('#ml-event-title').innerText(),/내가 고른 삶/);
  await page.locator('#ml-event-yes').click();
  assert.notEqual(await page.evaluate(()=>JourneyStore.current.timer),null);
  await page.locator('#ml-event-yes').click();
  assert.equal(await page.evaluate(()=>JourneyStore.current.timer),null);
  assert.equal(await page.locator('#ml-page-dashboard').isVisible(),true);
  await page.evaluate(()=>{JourneyStore.set('month',119);render();});
  await page.locator('#ml-event-yes').click();
  await page.locator('#life-album-back').waitFor();
  assert.equal(await page.evaluate(()=>JourneyStore.current.month),120);
  assert.match(await page.locator('#ml-game-chapter').innerText(),/여정 완료/);
});

test('자동 실행은 매달 하나씩 정산하고 정지·배속·화면 이동을 존중한다',{timeout:30000},async t=>{
  const page=await open(t);
  await page.evaluate(()=>{
    window.observedMonths=[];const original=JourneyStore.increment;
    JourneyStore.increment=(key,amount)=>{const value=original(key,amount);if(key==='month')observedMonths.push(JourneyStore.current.month);return value;};
    JourneyStore.set('speed',12);render();
  });
  await page.locator('#game-play-toggle').click();
  await page.waitForFunction(()=>JourneyStore.current.month>=2);
  await page.locator('#life-chapter-continue').waitFor();
  const state=await page.evaluate(()=>({month:JourneyStore.current.month,timer:JourneyStore.current.timer,months:observedMonths,total:money(simulate()[JourneyStore.current.month].total)}));
  assert.equal(state.timer,null);assert.ok(state.month>=2&&state.month<12);
  assert.deepEqual(state.months,Array.from({length:state.month},(_,i)=>i+1));
  assert.equal(await page.locator('#ml-game-goal-current').innerText(),state.total);
  await page.waitForTimeout(350);assert.equal(await page.evaluate(()=>JourneyStore.current.month),state.month);
  await page.locator('#life-chapter-continue').click();
  await page.locator('.play-speed > summary').click();await page.locator('[data-speed="4"]').click();
  assert.equal(await page.locator('.play-speed > summary').innerText(),'4×');
  assert.equal(await page.evaluate(()=>JourneyStore.current.timer),null);
  await page.locator('#game-play-toggle').click();
  assert.equal(await page.locator('#game-play-toggle').getAttribute('aria-pressed'),'true');
  await page.locator('.play-header-tools [data-page="report"]').click();
  assert.equal(await page.evaluate(()=>JourneyStore.current.timer),null);
  assert.equal(await page.locator('#ml-page-report').isVisible(),true);
});
test('이벤트에서는 시간이 멈추고 중앙 팝업만 강조된다',{timeout:30000},async t=>{
  const page=await open(t);
  await page.evaluate(()=>{JourneyStore.set('month',11);JourneyStore.set('speed',12);render();});
  await page.locator('#game-play-toggle').click();await page.waitForFunction(()=>!document.getElementById('overlay').classList.contains('hidden'));
  assert.equal(await page.evaluate(()=>JourneyStore.current.month),12);
  assert.equal(await page.evaluate(()=>JourneyStore.current.timer),null);
  assert.equal(await page.locator('#overlay').getAttribute('data-scene'),'event');
  assert.equal(await page.locator('.event-spotlight-actor').count(),0);
  assert.equal(await page.locator('#money-life-app').evaluate(e=>e.inert),true);
  assert.equal(await page.locator('.play-avatar').evaluate(e=>getComputedStyle(e).visibility),'visible');
  assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).overflowY),'hidden');
  const before=await page.evaluate(()=>JourneyStore.snapshot());
  for(const [width,height]of [[1366,768],[375,667],[320,740],[1024,600]]){
    await page.setViewportSize({width,height});
    const panel=await page.locator('#modal').boundingBox();
    assert.ok(panel.x>=0&&panel.x+panel.width<=width&&panel.y>=0);
    assert.ok(panel.y+panel.height<=height,'popup fits within the screen');
    assert.ok(Math.abs(panel.y+panel.height/2-height/2)<2,'popup is vertically centered');
    assert.equal(await page.locator('#modal').evaluate(e=>e.scrollHeight<=e.clientHeight+1),true,'choices fit without scrolling');
  }
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#money-life-app').evaluate(e=>e.inert),false);
  assert.deepEqual(await page.evaluate(()=>JourneyStore.snapshot()),before);
  await page.locator('#game-play-toggle').click();
  assert.equal(await page.locator('#overlay').isVisible(),true,'unanswered event opens again instead of skipping a month');
  assert.equal(await page.evaluate(()=>JourneyStore.current.month),12);
});
test('선택 저장 실패는 팝업에서 재시도하며 중복 요청·자동 재개를 막는다',{timeout:30000},async t=>{
  const page=await open(t,{width:375,height:667});let calls=0,requestId;
  let releaseSave;const pendingSave=new Promise(resolve=>{releaseSave=resolve;});t.after(()=>releaseSave());
  await page.route('**/api/event-branches',async route=>{
    const command=route.request().postDataJSON();calls++;
    if(calls===1){requestId=command.requestId;await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({detail:'DATABASE_UNAVAILABLE'})});return;}
    assert.equal(command.requestId,requestId);
    await pendingSave;
    const state=structuredClone(command.base.state);state.events.push(command.eventMonth);state.logs.unshift({month:command.eventMonth,text:catalog.events[0].b});
    await route.fulfill({status:201,contentType:'application/json',body:JSON.stringify({plan:{id:'event-fixture',schemaVersion:1,goalBasis:'net_assets',state}})});
  });
  await page.evaluate(()=>{JourneyStore.set('month',12);render();eventPreview(12);});
  const before=await page.evaluate(()=>JourneyStore.snapshot());
  const choice=page.getByRole('button',{name:catalog.events[0].b,exact:true});await choice.click();
  await page.waitForFunction(()=>document.getElementById('life-event-feedback').dataset.state==='error');
  assert.deepEqual(await page.evaluate(()=>JourneyStore.snapshot()),before);
  await choice.click();
  await page.waitForFunction(()=>serverPlanBusy);
  assert.equal(await choice.isDisabled(),true);
  releaseSave();
  await page.waitForFunction(()=>JourneyStore.current.events.has(12));
  assert.equal(calls,2);assert.equal(await page.locator('#overlay').isVisible(),false);
  assert.equal(await page.locator('#game-choice-result').isVisible(),true);
  assert.equal(await page.evaluate(()=>JourneyStore.current.timer),null);
  await page.evaluate(()=>{JourneyStore.set('speed',12);render();});await page.locator('#game-play-toggle').click();
  await page.waitForFunction(()=>JourneyStore.current.month>=13);await page.locator('#game-play-toggle').click();
  assert.equal(await page.evaluate(()=>JourneyStore.current.events.size),1);
});
test('120개월에서 정지하고 전체 화면·모바일 메뉴와 계획 비교가 연결된다',{timeout:30000},async t=>{
  const page=await open(t);
  await page.evaluate(()=>{JourneyStore.set('month',119);JourneyStore.set('speed',12);render();});
  await page.locator('#game-play-toggle').click();await page.waitForFunction(()=>JourneyStore.current.month===120&&!JourneyStore.current.timer);
  await page.waitForTimeout(350);assert.equal(await page.evaluate(()=>JourneyStore.current.month),120);
  assert.equal(await page.locator('#overlay').getAttribute('data-scene'),'life-album');
  await page.locator('#life-album-back').click();
  await page.locator('#game-play-toggle').click();assert.equal(await page.locator('#ml-page-report').isVisible(),true);
  for(const width of [1366,820,375,320]){
    await page.setViewportSize({width,height:844});
    for(const screen of ['finance','assets','goal','settings','report','dashboard']){
      await page.locator('#ml-mobile-toggle').click();await page.locator('#ml-main-nav [data-page='+screen+']').click();
      assert.equal(await page.locator('#ml-page-'+screen).isVisible(),true);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`${width}px ${screen}`);
    }
    await page.locator('#ml-mobile-toggle').click();await page.locator('#ml-main-nav [data-page="report"]').click();
    if(width<761){await page.getByRole('tab',{name:'처음 계획',exact:true}).click();assert.equal(await page.locator('#experience-report-0').isVisible(),true);assert.equal(await page.locator('#experience-report-1').isVisible(),false);}
  }
});

test('재무 입력 초안은 화면 이동 뒤에도 유지되고 새 여정을 시작하면 확정된다',{timeout:30000},async t=>{
  const page=await open(t);
  await page.locator('.play-header-tools [data-page="finance"]').click();
  await page.locator('#ml-income').fill('3450000');
  await page.locator('#ml-start-name').fill('입력 중인 나의 여정');
  await page.locator('.experience-back').filter({visible:true}).click();
  assert.equal(await page.evaluate(()=>JourneyStore.current.start.income),250);
  await page.locator('.play-header-tools [data-page="finance"]').click();
  assert.equal(await page.locator('#ml-income').inputValue(),'3,450,000');
  assert.equal(await page.locator('#ml-start-name').inputValue(),'입력 중인 나의 여정');
  await page.locator('#ml-finance-form button[type="submit"]').click();
  assert.equal(await page.evaluate(()=>JourneyStore.current.start.income),345);
  assert.equal(await page.locator('#ml-page-dashboard').isVisible(),true);
});

test('메뉴 키보드 닫기·일관된 아이콘·빈 설정값 검증을 지원한다',{timeout:30000},async t=>{
  const page=await open(t);
  await page.locator('#ml-mobile-toggle').click();
  await page.locator('#ml-main-nav [data-page="settings"]').focus();
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#ml-mobile-toggle').getAttribute('aria-expanded'),'false');
  assert.equal(await page.locator('#ml-mobile-toggle').evaluate(e=>e===document.activeElement),true);
  await page.locator('#ml-mobile-toggle').click();
  await page.locator('#ml-main-nav [data-page="settings"]').click();
  assert.equal(await page.locator('#ml-main-nav .ml-icon').count(),7);
  const before=await page.evaluate(()=>JSON.stringify(JourneyStore.snapshot()));
  await page.locator('#ml-setting-saving').fill('');
  await page.locator('#ml-apply-settings').click();
  assert.equal(await page.locator('#ml-setting-saving').evaluate(e=>e.validity.valueMissing),true);
  assert.equal(await page.evaluate(()=>JSON.stringify(JourneyStore.snapshot())),before);
  await page.locator('#ml-setting-saving').fill('800000');
  await page.locator('#ml-apply-settings').click();
  assert.match(await page.locator('#toast').innerText(),/次|다음 달/);
  await page.locator('#ml-page-settings .experience-back').click();
  await page.evaluate(()=>{JourneyStore.set('month',120);render();mlShowPage('settings');});
  assert.equal(await page.locator('#ml-apply-settings').isDisabled(),true);
  assert.match(await page.locator('#experience-settings-note').innerText(),/끝났어요/);
});

test('PC에서는 목표·마을·진행·이벤트가 한 화면에 들어오며 상세 창에서 돌아올 수 있다',{timeout:30000},async t=>{
  const page=await open(t);
  for(const [width,height]of [[1920,1080],[1536,864],[1366,768],[1280,720],[1100,650],[1366,625],[1280,600],[1092,590],[1024,560]]){
    await page.setViewportSize({width,height});
    const layout=await page.evaluate(()=>{
      const goal=document.querySelector('.play-objective'), tools=document.querySelector('.play-toolbelt');
      return{height:document.documentElement.scrollHeight, viewport:innerHeight,
        goalBottom:goal.getBoundingClientRect().bottom, goalFits:goal.scrollHeight<=goal.clientHeight+1,
        toolsTop:tools.getBoundingClientRect().top};
    });
    assert.ok(layout.height<=layout.viewport,'desktop game needs no vertical page scrolling');
    assert.ok(layout.goalBottom<=layout.toolsTop&&layout.goalFits,'wallet and navigation never overlap');
    for(const selector of ['.ml-world','#game-play-toggle','#ml-one-month','#ml-event-yes']){
      const bounds=await page.locator(selector).boundingBox();
      assert.ok(bounds.y>=0&&bounds.y+bounds.height<=height,selector+' stays on screen');
    }
  }
  await page.setViewportSize({width:1366,height:768});
  await page.locator('.desktop-storage-trigger').click();
  assert.equal(await page.locator('#overlay').getAttribute('data-scene'),'workspace');
  assert.equal(await page.locator('#modal [data-plan-action=save]').isVisible(),true);
  assert.equal(await page.locator('#play-details').getAttribute('open'),null);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#play-details').getAttribute('open'),null);
  await page.locator('.play-toolbelt button').last().click();
  assert.equal(await page.locator('#modal #ask').isVisible(),true);
  await page.keyboard.press('Escape');
  await page.locator('.play-toolbelt [data-page="report"]').click();
  await page.locator('.play-header-tools [data-page="dashboard"]').click();
  assert.equal(await page.locator('#play-details').getAttribute('open'),null);
});

test('목표 입력 오류는 필드 옆에 표시하고 올바르게 고친 뒤에만 저장한다',{timeout:30000},async t=>{
  const page=await open(t,{width:390,height:844});
  await page.locator('#ml-mobile-toggle').click();await page.locator('#ml-main-nav [data-page="goal"]').click();
  const before=await page.evaluate(()=>JSON.stringify(JourneyStore.snapshot()));
  await page.locator('#ml-goal-amount').fill('5,0');await page.locator('#ml-goal-months').fill('0');
  await page.locator('#ml-save-goal').click();
  assert.equal(await page.locator('#ml-goal-amount-error').isVisible(),true);
  assert.equal(await page.locator('#ml-goal-months-error').isVisible(),true);
  assert.equal(await page.locator('#ml-goal-amount').getAttribute('aria-invalid'),'true');
  assert.equal(await page.locator('#toast').isVisible(),false,'field errors do not obscure the form');
  assert.equal(await page.locator('#ml-goal-amount').evaluate(e=>e===document.activeElement),true);
  assert.equal(await page.evaluate(()=>JSON.stringify(JourneyStore.snapshot())),before);
  await page.locator('#ml-goal-amount').fill('50,000,000');await page.locator('#ml-goal-months').fill('36');
  await page.locator('#ml-goal-months').press('Enter');
  assert.equal(await page.locator('#ml-goal-amount-error').isVisible(),false);
  assert.equal(await page.locator('#ml-goal-months-error').isVisible(),false);
  assert.deepEqual(await page.evaluate(()=>[JourneyStore.current.start.target,JourneyStore.current.goalMonths,JourneyStore.current.month]),[5000,36,0]);
});

test('설정은 Enter로 다음 달부터 한 번만 적용하고 같은 값은 중복 기록하지 않는다',{timeout:30000},async t=>{
  const page=await open(t);
  await page.locator('#ml-mobile-toggle').click();await page.locator('#ml-main-nav [data-page="settings"]').click();
  assert.equal(await page.locator('#ml-apply-settings').isDisabled(),true);
  const count=await page.evaluate(()=>JourneyStore.current.mods.length);
  await page.locator('#ml-setting-saving').fill('900000');await page.locator('#ml-setting-saving').press('Enter');
  assert.deepEqual(await page.evaluate(()=>[JourneyStore.current.saving,JourneyStore.current.mods.length,JourneyStore.current.mods.at(-1).m]),[90,count+1,1]);
  assert.equal(await page.locator('#ml-apply-settings').isDisabled(),true);
  assert.match(await page.locator('#settings-change-receipt').innerText(),/2026년 11월부터 적용/);
  assert.match(await page.locator('#settings-change-receipt').innerText(),/70만 원 → 90만 원/);
  await page.locator('#ml-settings-form').evaluate(e=>e.requestSubmit());
  assert.equal(await page.evaluate(()=>JourneyStore.current.mods.length),count+1);
});

test('새 여정 확인에서 취소하면 진행 기록과 입력 초안을 유지하고 적자를 안내한다',{timeout:30000},async t=>{
  const page=await open(t);
  await page.evaluate(()=>{JourneyStore.set('month',4);render();});
  await page.locator('.play-header-tools [data-page="finance"]').click();
  await page.locator('#ml-income').fill('1000000');await page.locator('#ml-expense').fill('2000000');
  assert.equal(await page.locator('#ml-cashflow-hint').isVisible(),true);
  assert.match(await page.locator('#ml-cashflow-hint').innerText(),/100만/);
  const before=await page.evaluate(()=>JSON.stringify(JourneyStore.snapshot()));
  await page.locator('#ml-finance-form button[type="submit"]').click();
  await page.getByRole('button',{name:'입력으로 돌아가기',exact:true}).click();
  assert.equal(await page.evaluate(()=>JSON.stringify(JourneyStore.snapshot())),before);
  assert.equal(await page.locator('#ml-income').inputValue(),'1,000,000');
  assert.equal(await page.locator('#ml-page-finance').isVisible(),true);
});

test('목표 초안은 마을에서 시간을 진행해도 유지하고 저장 전 목표를 바꾸지 않는다',{timeout:30000},async t=>{
  const page=await open(t);
  await page.locator('#ml-mobile-toggle').click();await page.locator('#ml-main-nav [data-page="goal"]').click();
  const target=await page.evaluate(()=>JourneyStore.current.start.target);
  await page.locator('#ml-goal-name').fill('나의 여행');await page.locator('#ml-goal-amount').fill('80,000,000');await page.locator('#ml-goal-months').fill('48');
  assert.equal(await page.locator('#goal-save-state').innerText(),'저장 전 변경');
  await page.locator('#ml-page-goal .experience-back').click();await page.locator('#ml-one-month').click();
  await page.locator('#ml-mobile-toggle').click();await page.locator('#ml-main-nav [data-page="goal"]').click();
  assert.equal(await page.locator('#ml-goal-amount').inputValue(),'80,000,000');
  assert.equal(await page.locator('#ml-goal-name').inputValue(),'나의 여행');
  assert.equal(await page.evaluate(()=>JourneyStore.current.start.target),target);
  await page.locator('#ml-save-goal').click();
  assert.deepEqual(await page.evaluate(()=>[JourneyStore.current.start.target,JourneyStore.current.goalMonths,JourneyStore.current.month]),[8000,48,1]);
  assert.equal(await page.locator('#goal-save-state').innerText(),'저장됨');
});

test('원 입력은 쉼표와 커서를 유지하며 잘못된 금액을 적용하지 않는다',{timeout:30000},async t=>{
  const page=await open(t);
  await page.locator('.play-header-tools [data-page="finance"]').click();
  const income=page.locator('#ml-income');
  await income.fill('');await income.pressSequentially('3456789');
  assert.equal(await income.inputValue(),'3,456,789');
  assert.equal(await income.evaluate(e=>e.selectionStart),9);
  assert.match(await page.locator('#ml-income-readable').innerText(),/345만 6,789원/);
  await income.fill('5,0');
  assert.equal(await income.inputValue(),'5,0');
  assert.equal(await income.evaluate(e=>e.validity.valid),false);
  const before=await page.evaluate(()=>JSON.stringify(JourneyStore.snapshot()));
  await page.locator('#ml-finance-form button[type="submit"]').click();
  assert.equal(await page.evaluate(()=>JSON.stringify(JourneyStore.snapshot())),before);
  await income.fill('3456789');
  await page.locator('#ml-finance-form button[type="submit"]').click();
  assert.equal(await page.evaluate(()=>JourneyStore.current.start.income),345.6789);
});

test('AI 추가 답변 전송 실패는 현재 팝업에서 안내하고 답변을 유지한다',async t=>{
  const page=await open(t);
  await page.route('**/api/plans',r=>r.fulfill({status:201,contentType:'application/json',body:JSON.stringify({id:'followup-error-plan'})}));
  let calls=0;
  await page.route('**/api/ai/parse-change',r=>{
    calls++;
    return r.fulfill({status:calls===1?200:503,contentType:'application/json',body:JSON.stringify(calls===1?{status:'needs_clarification',message:'생활비 변경',question:'얼마를 줄일까요?',clarificationId:'followup-error'}:{detail:'TEMPORARY_ERROR'})});
  });
  await page.evaluate(()=>openAIEditor());await page.locator('#ask').fill('생활비를 줄여줘');await page.getByRole('button',{name:'변경안 확인',exact:true}).click();
  await page.locator('#aifollowup').waitFor();await page.waitForFunction(()=>!serverPlanBusy);
  await page.locator('#aifollowup').fill('20만 원');await page.locator('#aifollowup').press('Enter');
  await page.waitForFunction(()=>!serverPlanBusy && document.getElementById('ai-followup-error')?.textContent.trim());
  assert.equal(await page.locator('#aifollowup').inputValue(),'20만 원');
  assert.ok((await page.locator('#ai-followup-error').innerText()).length>0);
  assert.match(await page.locator('#aistatus').innerText(),/다시 시도/);
  assert.equal(await page.getByRole('button',{name:'답변 보내기',exact:true}).isEnabled(),true);
});

test('AI 적용의 늦은 오류는 이후에 연 팝업 안내를 덮어쓰지 않는다',async t=>{
  const page=await open(t);let release,started;
  const gate=new Promise(r=>release=r),arrived=new Promise(r=>started=r);t.after(()=>release());
  await page.route('**/api/ai/proposals/late-error/apply',async r=>{started();await gate;await r.fulfill({status:503,contentType:'application/json',body:JSON.stringify({detail:'TEMPORARY_ERROR'})});});
  await page.evaluate(()=>{show('<h2>변경안 확인</h2><p id="aistatus"></p>');void applyAIProposal('late-error',aiSnapshot());});await arrived;
  await page.keyboard.press('Escape');await page.evaluate(()=>show('<h2>다른 안내</h2><p id="aistatus">현재 안내를 유지해요.</p>'));
  release();await page.waitForFunction(()=>!serverPlanBusy);
  assert.equal(await page.locator('#aistatus').innerText(),'현재 안내를 유지해요.');
  assert.equal(await page.locator('#modal h2').innerText(),'다른 안내');
});
