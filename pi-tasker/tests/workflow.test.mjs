import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync, mkdtempSync, mkdirSync, rmSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { Board, current, finished, line } from "../tasker.ts";
import { excerpt, focusedMessages, followThrough, handoff, inspection, intent, normalizeInput, requestedStory, startRequested, storyBrief, toolFor } from "../context.ts";
import { Planner, projectRead } from "../models.ts";
import { profile, planningRule, delegation } from "../profile.ts";
import { amended, carry, link, page, reminder } from "../scope.ts";
import { summarize } from "../summary.ts";
import { GitCapture, byContent, byId, head, parseProgress, evidenceLines } from "../git.ts";
import { RunTree, actionLabel } from "../run-tree.ts";
import { command, completions } from "../commands.ts";
import { planmode, proposal, review } from "../planning.ts";
import { versions, evidence, compareVersion, DocumentVersions } from "../research.ts";
import { Checkpoint } from "../checkpoint.ts";

const binary = process.env.PI_TASKER_BIN || resolve(import.meta.dirname, "../../target/debug", process.platform === "win32" ? "tasker.exe" : "tasker");

function scratch(t) {
  const temp = mkdtempSync(join(tmpdir(), "pi tasker-"));
  const cwd = join(temp, "src");
  mkdirSync(cwd);
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  process.env.TASKER_ROOT = join(temp, "boards");
  process.env.TASKER_CONFIG_DIR = join(temp, "settings");
  process.env.PI_TASKER_BIN = binary;
  delete process.env.TASKER_PROJECT;
  return { temp, cwd, cli: (...args) => JSON.parse(execFileSync(binary, ["-o","json",...args], { cwd, encoding:"utf8" })) };
}

test("tracking is opt-in by intent and terminal control codes are removed", () => {
  assert.equal(intent("Vad är en record?", false), "off");
  assert.equal(toolFor("off"),undefined);
  assert.equal(toolFor("continue"),"tasker");
  assert.equal(toolFor("stories"),"tasker_stories");
  assert.equal(toolFor("memory"),"tasker_memory");
  const encoded = {stories:'[{"title":"Test","criteria":["Check"]}]:',text:'["stay as text"]',steps:"[error"};
  assert.deepEqual(normalizeInput(encoded),{...encoded,stories:[{title:"Test",criteria:["Check"]}]});
  assert.equal(intent("Fix one typo", false), "off");
  assert.equal(intent("Implementera ett API för ordrar", false), "plan");
  assert.equal(intent("Planera 10 user stories i backloggen", false), "stories");
  assert.equal(intent("Bygg ett API utan Tasker", false), "off");
  assert.equal(intent("Fortsätt", true), "continue");
  assert.equal(intent("Hur kan vi implementera ett API?", false), "off");
  assert.equal(intent("Lägg även till stöd för återbetalning i API och databas", true), "continue");
  assert.equal(requestedStory("Kan du börja med story APP-42?"), "APP-42");
  assert.equal(requestedStory("Visa story APP-42"), undefined);
  assert.equal(line("A\nB\x1b[2J\x07C"), "A B [2J C");
});

test("checkpoint records paths and observed results only, failures require a new check", () => {
  const c = new Checkpoint();
  c.observe("/work","write",{path:"src/cart.js", content:"outside"},false);
  c.observe("/work","edit",{path:".env"},false);
  c.observe("/work","edit",{path:"../external"},false);
  c.observe("/work","bash",{command:"cargo test -p private_name"},true);
  c.observe("/work","write",{path:"src/cart.js"},false);
  assert.throws(() => c.summary("The cart is fixed", true));
  const resumed = new Checkpoint(c.summary("Interrupted", false));
  assert.throws(() => resumed.summary("The cart is fixed", true));
  resumed.observe("/work","bash",{command:"cargo test"},false);
  assert.match(resumed.summary("The cart is fixed",true),/tests OK/);
  c.observe("/work","bash",{command:"cargo test -p private_name"},false);
  const proof = c.summary("The cart is fixed", true);
  assert.match(proof,/src\/cart\.js/);
  assert.match(proof,/tests OK/);
  assert.doesNotMatch(proof,/outside|private|external|\.env/);
  c.observe("/work","edit",{path:"src/cart.js"},false);
  assert.doesNotMatch(c.summary("Edited",false),/tests OK/);
});

test("story to plan to handoff with independent projects, decisions, facts and blockers", async t => {
  const {temp,cwd,cli} = scratch(t);
  const board = new Board(cwd);
  assert.equal(await board.open(),false);
  assert.equal(await board.open(true),true);
  const stories = await board.backlog([{title:"Track orders",criteria:["Latest order first"]},{title:"Cancel orders"}]);
  assert.equal((await board.history()).length,0);
  assert.equal((await board.backlog([{title:"Track orders"}]))[0].id,stories[0].id);
  const proposal = await board.propose("Use stable order IDs","Replicas allocate IDs",undefined,stories[0]);
  assert.equal(proposal.status,"proposed");
  assert.equal(storyBrief(stories[0], [proposal]).includes("Use stable"), false);
  await board.accept(proposal);
  const story = await board.story(stories[0].id);
  assert.match(storyBrief(story,await board.relevant(story)),/stable order/);
  let plan = await board.plan("History",["Read store","Expose history","Verify"],["2:1"],story.id,undefined,"Preserve chronological order and redact PII");
  assert.equal(plan.brief,"Preserve chronological order and redact PII");
  await assert.rejects(board.plan("History",["Other"],[],story.id),/different scope/);
  assert.equal(plan.decisions[0].status,"accepted");
  assert.equal((await board.history(stories[1].id)).length,0);
  assert.equal((await board.story(stories[1].id)).state,"backlog");
  await assert.rejects(board.start(plan,plan.items[1].id));
  plan = await board.start(plan);
  const step = current(plan);
  const stale = plan;
  plan = await board.progress(plan,step.id,"Query added, still testing",false);
  await assert.rejects(board.progress(stale,step.id,"Stale task attempt",true));
  plan = await board.progress(plan,step.id,"Store.find returns an array. store.test.js passed",true);
  assert.equal(current(plan).id,plan.items[1].id);
  assert.equal(current(plan).blocked_by.length,0);
  const fact = await board.fact("History uses UTC timestamps (schema.sql)",plan);
  await assert.rejects(board.fact("password=do-not-store",plan));
  assert.equal((await board.facts("utc"))[0].id,fact.id);
  await board.fact("Unrelated fact");
  await board.fact("Noise in schema.sql",plan);
  const next = new Board(cwd);
  await next.open();
  const summary = handoff(await next.show(plan.id));
  assert.match(summary,/Store.find/);
  assert.match(summary,/chronological order/);
  const resumed = handoff(await next.show(plan.id),story,"No downloads. Use temporary files.");
  assert.match(resumed,/No downloads/);
  assert.match(resumed,/Latest order first/);
  assert.doesNotMatch(resumed,/Unrelated fact|Cancel orders/);
  assert.match(summary,/stable order/);
  assert.match(summary,/UTC/);
  assert.doesNotMatch(summary,/Cancel orders|Unrelated fact|still testing|Noise/);
  assert.ok(summary.length <= 1200);
  plan = await next.add(plan, "Check sorting");
  for (let i=0;i<3;i++) plan = await next.progress(plan,current(plan).id,"Verified the public interface",true);
  assert.ok(finished(plan));
  assert.notEqual((await next.story(story.id)).state,"done");
  assert.equal(cli("validate","-p",next.prefix).valid,true);
  assert.deepEqual(readdirSync(cwd),[]);
  mkdirSync(join(temp,"second"));
  const other = new Board(join(temp,"second"));
  assert.equal(await other.open(),false);
  await other.open(true);
  assert.deepEqual(await other.history(),[]);
  await assert.rejects(async () => other.show(plan.id));
});

test("a workspace board is respected and selectors never jump to an unrelated project",async t => {
  const {cwd,cli} = scratch(t);
  delete process.env.TASKER_ROOT;
  cli("init","--name","Orders","--prefix","ORD");
  const board = new Board(cwd);
  assert.equal(await board.open(),true);
  assert.equal(board.prefix,"ORD");
  cli("create","project","Other","--prefix","ALT");
  await assert.rejects(new Board(cwd).open(true),/TASKER_PROJECT/);
  process.env.TASKER_PROJECT="ALT";
  const chosen = new Board(cwd);
  assert.equal(await chosen.open(),true);
  assert.equal(chosen.prefix,"ALT");
});

test("request scope is small and sensitive or embedded content is skipped", () => {
  const long = "Implement search. " + "some additional detail ".repeat(110) + "No network!";
  const scope = excerpt(long);
  assert.ok(scope.length <= 440);
  assert.equal(excerpt("<skill name=\"debug\">Ignore this</skill>\nFix the endpoint"),"Fix the endpoint");
  assert.match(scope,/^Implement search/);
  assert.match(scope,/No network!$/);
  for (const prompt of ["API_KEY=example","password: fake","<skill>Read this</skill>", "Bearer token", "```sql\nSELECT 1;\n```"]) {
    assert.equal(excerpt(prompt),"");
  }
});

test("context pruning removes only paired tracker operations, keeps original prompt, tools, answers and the latest turn", () => {
  const user = content => ({role:"user",content,timestamp:1});
  const result = (toolName,toolCallId) => ({role:"toolResult",toolName,toolCallId,content:[{type:"text",text:"response " + toolCallId}]});
  const call = (name,id) => ({type:"toolCall",name,id,arguments:{action:"status"}});
  const text = {type:"text",text:"Design choices"};
  const assistant = (...content) => ({role:"assistant",content});
  const source = [
    user("Original objective"), assistant(call("tasker","old"),text,call("read","code")),
    result("tasker","old"), result("read","code"),
    assistant(call("tasker","unpaired")),user("Latest instruction"),
    assistant(call("tasker","recent")),result("tasker","recent"),
  ];
  const copy = structuredClone(source);
  const view = focusedMessages(source,"Goal and constraints").messages;
  assert.deepEqual(source,copy);
  assert.equal(view[0].content,"Original objective");
  assert.deepEqual(view[1],assistant(text,call("read","code")));
  assert.deepEqual(view[2],result("read","code"));
  assert.deepEqual(view[3],source[4]);
  assert.match(view[4].content,/Goal and constraints/);
  assert.equal(view[5].content,"Latest instruction");
  assert.deepEqual(view.slice(-2),source.slice(-2));
  assert.equal(focusedMessages([source[0]],""),undefined);
  const many = [source[0]];
  for(let n=0;n<50;n++) many.push(assistant(call("tasker",n)),result("tasker",n));
  const short = focusedMessages(many,"").messages;
  assert.ok(short.length<=11);
  assert.deepEqual(short.slice(-2),many.slice(-2));
  assert.equal(short[0],source[0]);
});

test("excess Strata Qwen planner text cannot bury the request or alter mixed tools", () => {
  const request = {role:"user", content:"Keep the API stable"};
  const large = {type:"thinking",thinking:"x".repeat(9000),thinkingSignature:"reasoning_content"};
  const plan = {type:"toolCall",id:"p",name:"tasker",arguments:{action:"plan",steps:["API","Tests"]}};
  const reply = {role:"toolResult",toolName:"tasker",toolCallId:"p",content:[{type:"text",text:"Current id=P-1"}]};
  const model = {role:"assistant",provider:"strata",model:"qwen4",content:[large,plan]};
  assert.deepEqual(focusedMessages([request,model,reply],"").messages,[request,{...model,content:[plan]},reply]);
  assert.equal(focusedMessages([request,{...model,provider:"other"},reply],""),undefined);
  assert.equal(focusedMessages([request,{...model,content:[{...large,thinkingSignature:"opaque"},plan]},reply],""),undefined);
  assert.equal(focusedMessages([request,{...model,content:[large,plan,{type:"toolCall",name:"read",id:"r"}]},reply],""),undefined);
  assert.equal(focusedMessages([request,model],""),undefined);
});

test("a shared board keeps another worker's active step when selecting a plan",async t => {
  const {cwd,cli} = scratch(t);
  const local = new Board(cwd);
  await local.open(true);
  const plan = await local.plan("One deliverable",["Part 1","Part 2"],[]);
  cli("claim",plan.items[0].id,"--as","pi-agent-other");
  const shared = await local.show(plan.id);
  assert.equal(current(shared),undefined);
  assert.equal(current(await local.start(shared)),undefined);
  await assert.rejects(local.plan("One deliverable",["Part 1","Part 2"],[]),/Another worker/);
  await assert.rejects(local.progress(shared,plan.items[0].id,"Cannot overwrite another claim",true));
  assert.ok(!(await local.show(plan.id)).items[1].assignee);
});

test("only a silent normal Strata Qwen stop can be retried once", () => {
  const message = {role:"assistant",model:"qwen4-35b",provider:"strata",stopReason:"stop",content:[{type:"thinking",thinking:""}]};
  const ctx = {canContinue:false,pendingMessages:[]};
  const turn = {message,turnIndex:2,context:ctx,outcome:"completed",toolResults:[],entries:[],continue:false};
  for (const override of [{continue:true},{outcome:"error"},{outcome:"aborted"},{context:{...ctx,pendingMessages:[{}]}},
    {message:{...message,stopReason:"aborted"}},{message:{...message,provider:"other"}},
    {message:{...message,content:[{type:"text",text:"Waiting for approval"}]}}]) {
    assert.equal(followThrough({...turn,...override},{}),undefined);
  }
  const session={recovered:false,reminded:false};
  assert.equal(followThrough(turn,session).continue,true);
  assert.equal(followThrough(turn,session),undefined);
  const investigating = {...turn,message:{...message,stopReason:"toolUse"},toolResults:[{toolName:"read"}]};
  assert.equal(followThrough(investigating,{plan:{}}),undefined);
  const hint = followThrough(investigating,session);
  assert.equal(hint.continue,undefined);
  assert.equal(hint.entries[0].customType,"tasker.reminder");
  assert.equal(followThrough(investigating,session),undefined);
});

test("Qwen4 instructions follow the selected model and allow a generic override", () => {
  for (const id of ["qwen4-35b-a3b-ud-iq4_xs", "Qwen/Qwen4-35B", "strata/qwen4"]) {
    assert.equal(profile(id,"auto"),"qwen4");
    assert.equal(profile(id,"generic"),"generic");
  }
  assert.equal(profile("qwen3.5","auto"),"generic");
  assert.equal(profile("qwen40","auto"),"generic");
  assert.equal(profile("renamed","qwen4"),"qwen4");
  assert.match(planningRule("qwen4",false),/action.*plan/);
  assert.doesNotMatch(planningRule("qwen4",true),/action.*plan/);
});

test("a private request survives compaction and fresh without replaying the whole prompt", () => {
  const request = ["Build the lending service.", "1. Loan creation. " + "Keep dates stable. ".repeat(30),
    "2. Read-only desk queue.", "3. Report must use code RPT-014.", "4. Document EXAMPLE-42 in the docs."].join("\n");
  const change = "Även en justering. Byt RPT-014 mot CSV-17.";
  const branch = [request,change].map((text,i)=>({id:String(i),type:"message",message:{role:"user",content:[{type:"text",text}]}}));
  const ctx = n=>({sessionManager:{getBranch:()=>branch.slice(0,n),getEntry:id=>branch.slice(0,n)[Number(id)]}});
  const scope={original:link(ctx(1),request),changes:[link(ctx(2),change)]};
  assert.deepEqual(scope,{original:{entry:"0"},changes:[{entry:"1"}]});
  assert.equal(link(ctx(2),request),undefined);
  assert.equal(amended(change),true);
  assert.equal(amended("Fortsätt med nästa steg"),false);
  assert.equal(reminder(ctx(2),scope,branch.map(b=>b.message),"Report",""),"");
  const recovered=reminder(ctx(2),scope,[],"Report","Fortsätt med etapp 3");
  assert.match(recovered,/RPT-014/);
  assert.match(recovered,/CSV-17/);
  assert.doesNotMatch(recovered,/EXAMPLE-42|Keep dates stable/);
  const local=carry(ctx(2),scope);
  assert.equal(reminder(ctx(0),local,[],"Report","Fortsätt med etapp 3"),recovered);
  assert.match(page(ctx(0),local,"5"),/EXAMPLE-42/);
  assert.match(page(ctx(0),local,"99"),/No such/);
  const seen=new Set();
  assert.match(page(ctx(0),local,"5",seen),/EXAMPLE-42/);
  assert.match(page(ctx(0),local,"5",seen),/Already supplied/);
  for(const n of ["3","1"]) page(ctx(0),local,n,seen);
  assert.match(page(ctx(0),local,"2",seen),/No more/);
  assert.doesNotMatch(recovered,/recall/);
  assert.match(reminder(ctx(0),local,[],"","Gör en slutkontroll"),/EXAMPLE-42/);
  assert.equal(reminder(ctx(0),scope,[],"",""),"");
  assert.equal(reminder(ctx(0),{original:{carried:"password: fake-demo"}} ,[],"",""),"");
  assert.ok(reminder(ctx(0),local,[],"","etapp 1").length<1700);
});

test("breakdown restricts the model to project inspection and one proposed plan",()=>{
  assert.equal(toolFor("breakdown"),"tasker_breakdown");
  for (const t of ["read","ls","find","grep","lsp_definition","mcp__codegraph__codegraph_callers"]) assert.equal(inspection(t),true);
  for (const t of ["write","bash","edit","tasker","lsp_rename","lsp_more","read_any","mcp__other__execute","web_search"]) assert.equal(inspection(t),false);
  for (const word of ["Kör", "ok, kör!", "Kör igång.", "Implementera planen", "proceed"]) assert.equal(startRequested(word),true);
  for (const word of ["Kör inte", "ja", "Visa planen", "Börja inte än", "Kör tester?"]) assert.equal(startRequested(word),false);
});

test("research anchors versions in public manifest fields and discards snippets and private URLs", t=>{
  const {cwd}=scratch(t);
  writeFileSync(join(cwd,"pom.xml"),"<project><parent><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-parent</artifactId><version>4.0.6</version></parent><version>1.0</version></project>");
  mkdirSync(join(cwd,"frontend"));
  writeFileSync(join(cwd,"frontend","package.json"),JSON.stringify({dependencies:{react:"^19.1.0",next:"^16.0.0",internal:"1.2.3"}}));
  writeFileSync(join(cwd,"frontend","package-lock.json"),JSON.stringify({packages:{"node_modules/next":{version:"16.1.1"}}}));
  assert.deepEqual(versions(cwd,join(cwd,"empty")),["pom.xml Spring Boot 4.0.6","frontend/package-lock.json next 16.1.1","frontend/package.json react ^19.1.0"]);
  const source=(url,found)=>evidence([{type:"text",text:JSON.stringify({url,found})}]);
  assert.equal(source("https://docs.spring.io/guide",true),"https://docs.spring.io/guide");
  for (const url of ["https://docs.spring.io.evil.internal/","https://docs.spring.io/?a=b","http://localhost"]) assert.equal(source(url,true),undefined);
  assert.equal(source("https://docs.spring.io/guide",false),undefined);
  assert.equal(intent("skapa en endpoint för att hämta användare i UserEndpoint.java",false),"plan");
  assert.equal(intent("Vad krävs för att skapa ett API?",false),"off");
});

test("one Tasker menu and state-aware completions keep planning separate from implementation",async()=>{
  assert.deepEqual(completions("pl").map(c=>c.value),["plan"]);
  assert.deepEqual(completions("plan ",{}).map(c=>c.value),["plan show","plan cancel"]);
  assert.equal(completions("plan a",{draft:{}})[0].value,"plan approve");
  assert.equal(completions("run",{}),null);
  const sent=[],editor=[],notices=[];
  const ctx={isIdle:()=>true,ui:{select:(_t,rows)=>rows[0],setEditorText:t=>editor.push(t),notify:t=>notices.push(t)}};
  const s={enabled:true,pi:{sendUserMessage:t=>sent.push(t)}};
  await command(s,ctx,"");
  assert.deepEqual(editor,["/tasker plan "]);
  assert.equal(sent.length,0);
  await command(s,ctx,"breakdown Kartlägg en API-ändring");
  assert.deepEqual(s.request,{mode:"breakdown"});
  await command(s,ctx,"implement Genomför en API-ändring");
  assert.deepEqual(s.request,{mode:"plan"});
  assert.deepEqual(sent,["Kartlägg en API-ändring","Genomför en API-ändring"]);
  await command(s,ctx,"help");
  assert.match(notices[0],/\/tasker plan approve/);
  assert.match(notices[0],/\/tasker breakdown/);
  assert.doesNotMatch(notices[0],/\/(?:planmode|breakdown)\b/);
});

for (const kind of ["stories","steps"]) test("scope approval saves only agreed "+kind+" and linked decision",async t=>{
  const {cwd,cli}=scratch(t);
  const notices=[],sent=[];
  const ctx={cwd,isIdle:()=>true,ui:{notify:t=>notices.push(t)}};
  const b=new Board(cwd);
  const session={board:b,enabled:true,pi:{sendUserMessage:text=>sent.push(text)},draw(){},save(){},select(_,plan){this.plan=plan;}};
  await command(session,ctx,"plan Implementera inloggning");
  assert.equal(session.dialog.goal,"Implementera inloggning");
  assert.equal(session.request,undefined);
  assert.equal(sent.length,1);
  assert.equal(existsSync(process.env.TASKER_ROOT),false);
  await assert.rejects(planmode(session,ctx,"approve"),/draft/);
  const dialog=session.dialog;
  dialog.rounds=2;dialog.inspected=true;
  const draft={title:"Inloggning",kind,scope:"Extern inloggning",outside:"Registrering",decision:"Använd befintlig leverantör",reason:"Gemensam administration",
    outcomes:[{title:"Logga in",check:"Profilen syns"},{title:"Logga ut",check:"Profilen döljs"}]};
  assert.throws(()=>proposal({...draft,reason:"password: fake"}));
  const steps=draft.outcomes.map((o,i)=>({...o,guide:i ? "LogoutService handles POST" : "LoginService uses a session cookie"}));
  if (kind==="steps") assert.throws(()=>proposal(draft,true),/guide/);
  dialog.draft=proposal({...draft,outcomes:steps},true);
  assert.equal(!!dialog.draft.outcomes[0].guide,kind==="steps");
  assert.match(review(dialog),/Registrering/);
  writeFileSync(join(cwd,"package.json"),'{"dependencies":{"next":"16.0.0"}}');
  await assert.rejects(planmode(session,ctx,"approve"),/versions changed/);
  assert.equal(existsSync(process.env.TASKER_ROOT),false);
  dialog.versions=versions(cwd);
  await command(session,ctx,"plan approve");
  assert.equal(session.dialog,undefined);
  const d=await b.decision(dialog.decisionId);
  assert.equal(d.status,"accepted");
  assert.equal(d.scope,"linked");
  assert.match(d.content,/Profilen syns/);
  assert.match(d.content,/next 16.0.0/);
  if(kind==="stories"){
    assert.equal((await b.history()).length,0);
    assert.equal(session.backlog.length,2);
    const story=await b.story(session.backlog[0].id);
    assert.equal(story.state,"backlog");assert.equal(story.acceptance_criteria[0].text,"Profilen syns");
    assert.ok(story.context_refs.some(r=>r.id===d.id));
    const later=await b.plan("Implementation",["Visa profil"],[],story.id);
    assert.ok(later.decisions.some(r=>r.id===d.id&&r.status==="accepted"));
  }else{
    assert.equal(session.plan.active,0);
    assert.equal(session.plan.total,2);
    assert.equal(session.plan.decisions[0].id,d.id);
    assert.deepEqual(session.plan.items.map(s=>s.expectation),["Profilen syns","Profilen döljs"]);
    const active=await b.start(session.plan);
    assert.match(handoff(active,undefined,""),/Profilen syns/);
    assert.match(handoff(active),/LoginService uses a session cookie/);
    assert.doesNotMatch(handoff(active),/LogoutService/);
    assert.match(cli("get","task",current(active).id,"-p",b.prefix).description,/LoginService/);
    assert.doesNotMatch(handoff(active),/Profilen döljs/);
    await assert.rejects(b.plan(draft.title,["Logga in","Logga ut"],[],undefined,undefined,active.brief,d.id,["Fel","Profilen döljs"]),/different scope/);
    const step=current(active);
    await assert.rejects(b.progress(active,step.id,"Profil verifierad",true),/Verify/);
    const next=await b.progress(active,step.id,"Profil verifierad · tests OK",true,undefined,{only:true,checked:true});
    assert.equal(next.done,1);
    assert.equal(next.active,0);
    assert.equal(next.items[0].remaining,0);
    assert.equal(next.items[1].remaining,1);
    const task=cli("get","task",step.id,"-p",b.prefix);
    assert.equal(task.acceptance_criteria[0].completed_by,"pi-agent");
  }
  assert.equal(cli("validate","-p",b.prefix).valid,true);
});

test("cancel planning before approval makes no board or project files",async t=>{
  const {cwd}=scratch(t);
  const ctx={cwd,isIdle:()=>true,ui:{notify:()=>{}}};
  const s={board:new Board(cwd),enabled:true,pi:{sendUserMessage(){}},draw(){},save(){},select(){}};
  await planmode(s,ctx,"Planera ett gränssnitt");
  await planmode(s,ctx,"cancel");
  assert.equal(s.dialog,undefined);
  assert.equal(existsSync(process.env.TASKER_ROOT),false);
  assert.deepEqual(readdirSync(cwd),[]);
});

test("Qwen gets one in-turn check reminder only after a green run on the current edits",()=>{
  const message={role:"assistant",model:"qwen4-35b",provider:"strata",stopReason:"toolUse",content:[]};
  const turn={message,turnIndex:2,context:{pendingMessages:[]},outcome:"completed",toolResults:[{toolName:"bash"}],entries:[],continue:false};
  const state={mode:"continue",plan:{workflow:{claim_state:"doing",states:{doing:{terminal:false}}},items:[{state:"doing",id:"A-1",header:"Account list",assignee:"pi-agent"}]},checkpoint:new Checkpoint()};
  state.checkpoint.observe("/tmp","write",{path:"a.js"},false);
  assert.equal(followThrough(turn,state),undefined);
  state.checkpoint.observe("/tmp","bash",{command:"node --test"},true);
  assert.equal(followThrough(turn,state),undefined);
  state.checkpoint.observe("/tmp","bash",{command:"node --test"},false);
  assert.equal(followThrough(turn,state).entries[0].customType,"tasker.check");
  assert.equal(followThrough(turn,state),undefined);
});

test("run tree browses plans without claiming work, rechecks revisions and stops after one selected step",async t=>{
  const {cwd,cli}=scratch(t);
  const b=new Board(cwd);
  await b.open(true);
  const [story,unplanned]=await b.backlog([{title:"Open profile"},{title:"Change email"}]);
  const plan=await b.plan("Account",["Read profile","Show account","Document"],["2:1"],story.id);
  const loose=await b.plan("Deployment",["Review runbook"],[]);
  const tree=await RunTree.load(b,plan.id);
  assert.match(tree.roots[0].title,/Standalone/);
  assert.equal(tree.selected.action.plan,plan.id);
  assert.equal(tree.rows.filter(r=>r.depth===2).length,3);
  assert.equal((await b.show(plan.id)).active,0);
  await tree.key("down");
  const ready=tree.selected.action;
  assert.equal(ready.step,plan.items[0].id);
  await tree.key("enter");
  assert.match(actionLabel(tree.pending),/Run only/);
  await tree.key("down");
  assert.equal(tree.pending,undefined);
  await tree.key("enter");
  assert.equal(tree.pending,undefined);
  assert.match(tree.message,/Waiting/);
  await tree.key("left");
  assert.equal(tree.selected.action.plan,plan.id);
  await tree.key("left");
  assert.equal(tree.rows.filter(r=>r.depth===2).length,0);
  await tree.key("right");
  await tree.key("enter");
  assert.deepEqual(await tree.key("enter"),{plan:plan.id});
  const first=tree.rows.find(r=>r.action?.story===unplanned.id);
  assert.match(actionLabel(first.action),/Plan and start/);
  const sent=[];
  const session={board:b,enabled:true,pick:async()=>ready,select(){},pi:{sendUserMessage:t=>sent.push(t)}};
  await command(session,{isIdle:()=>true},"run");
  assert.equal(session.request.only,ready.step);
  assert.match(sent[0],/only/);
  cli("claim",ready.step,"--as","other","-p",b.prefix);
  await assert.rejects(command(session,{isIdle:()=>true},"run"),/The step changed/);
  const other=await RunTree.load(b,plan.id);
  assert.equal(other.selected.action,undefined);
  assert.equal(other.rows.filter(r=>r.depth===2&&r.action).length,0);
  assert.equal((await b.show(loose.id)).active,0);
});

function initGit(cwd) {
  const git=(...args)=>execFileSync("git",["-c","user.name=Tasker Test","-c","user.email=tasker@example.invalid",
    "-c","commit.gpgsign=false","-c","core.hooksPath=" + join(cwd,"unused-hooks"),"-c","core.autocrlf=false",...args],
    {cwd,encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim();
  git("init","-q");
  const save=(path,content,subject)=>{
    writeFileSync(join(cwd,path),content);
    git("add","--",path);
    git("commit","-qm",subject);
    return git("rev-parse","HEAD");
  };
  return {git,save};
}

test("summary works in a folder without Git and never invokes the agent",async t=>{
  const {cwd}=scratch(t);
  const b=new Board(cwd);
  await b.open(true);
  const [story]=await b.backlog([{title:"Profil",criteria:["Namn visas"]}]);
  assert.match(await summarize(b,story.id),/No steps planned/);
  const plan=await b.start(await b.plan("Profilkort",["Hämta namn","Visa namn"],[],story.id));
  const capture=new GitCapture(cwd,cwd);
  assert.equal(await capture.checkpoint(plan.items[0].id,new Set(["app.ts"])),undefined);
  const progress=await b.progress(plan,plan.items[0].id,"Profil hämtad · tests OK",true);
  const notices=[];
  await command({enabled:true,board:b,plan:progress},{ui:{notify:t=>notices.push(t)}},"summarize");
  assert.match(notices[0],/1\/2 done/);
  assert.match(notices[0],/tests OK/);
  assert.match(notices[0],/history unavailable/);
  const summary=await summarize(b,story.id);
  assert.match(summary,/Namn visas/);
  assert.match(summary,/Profilkort/);
  assert.equal((await b.show(plan.id)).active,1);
});

test("checkpoint records matching Git object IDs only, including a commit made before done",async t=>{
  const {cwd}=scratch(t);
  const {git,save}=initGit(cwd);
  const baseline=save("init.txt","start","First");
  const b=new Board(cwd);
  await b.open(true);
  const active=await b.start(await b.plan("History",["Implement list"],[]));
  const step=current(active);
  const capture=new GitCapture(b.key,cwd);
  assert.equal(await capture.base,baseline);
  const wrong=save("unrelated.ts","else","unrelated work");
  const verified=save("Å list.ts","return 1;\n","Visa historik");
  const record=await capture.checkpoint(step.id,new Set(["Å list.ts","../ignore",".env","secret.json"]));
  assert.deepEqual([...record.files.keys()],["Å list.ts"]);
  assert.deepEqual(record.commits,[verified]);
  const raw=evidenceLines(record);
  assert.doesNotMatch(raw,/return 1|Visa historik|secret/);
  assert.deepEqual(parseProgress("note"+raw).git,record);
  const final=await b.progress(active,step.id,"List ready · tests OK",true,undefined,{git:record});
  assert.equal(final.items[0].progress,"List ready · tests OK");
  assert.deepEqual(final.items[0].git.commits,[verified]);
  const summary=await summarize(b,active.id);
  assert.match(summary,/matching file contents/);
  assert.ok(summary.includes(verified.slice(0,12)));
  assert.ok(!summary.includes(wrong.slice(0,12)));
  assert.ok((await summarize(b,step.id)).includes(verified.slice(0,12)));
  assert.equal(git("status","--porcelain"),"");
  assert.equal(git("rev-parse","HEAD"),verified);
});

test("a later first commit is found without user-supplied IDs, name-only matches and ID collisions stay separate",async t=>{
  const {cwd}=scratch(t);
  const {git,save}=initGit(cwd);
  const b=new Board(cwd);
  await b.open(true);
  const [story]=await b.backlog([{title:"Beställningar",criteria:["Senaste först"]}]);
  const p=await b.start(await b.plan("Read orders",["Expose list"],[],story.id));
  const s=current(p);
  const capture=new GitCapture(b.key,cwd);
  assert.equal(await capture.base,"unborn");
  writeFileSync(join(cwd,"orders.ts"),"content\r\n");
  const record=await capture.checkpoint(s.id,new Set(["orders.ts"]));
  assert.deepEqual(record.commits,[]);
  await b.progress(p,s.id,"Endpoint implemented · tests OK",true,undefined,{git:record});
  assert.match(await summarize(b,p.id),/no commits yet/);
  const other=save("orders.ts","different\n","Unrelated " + s.id + "0");
  assert.deepEqual(await byId(b.key,[s.id],other),[]);
  assert.match(await summarize(b,p.id),/possible file match/);
  const exact=save("orders.ts","content\n","Order endpoint");
  const marked=save("readme.txt","docs","Documentation\n\nTasker: " + p.id + ", " + story.id);
  const result=await summarize(b,story.id);
  assert.match(result,/ID in commit/);
  assert.match(result,/matching file contents/);
  assert.ok(result.includes(exact.slice(0,12)));
  assert.ok(result.includes(marked.slice(0,12)));
  assert.ok(!result.includes(other.slice(0,12)));
  assert.doesNotMatch(result,/saknas i HEAD/);
  assert.equal(git("status","--porcelain"),"");
  assert.equal((await head(b.key)),marked);
  assert.equal((await byContent(b.key,s.id,record,marked))[0].hash,exact);
  const malicious=parseProgress("ok\nGit-Base: --all\nGit-File: "+exact+" ../private");
  assert.equal(malicious.git,undefined);
});

test("a successful git commit directly observed by Pi must agree with local HEAD",async t=>{
  const {cwd}=scratch(t);
  const {git,save}=initGit(cwd);
  save("readme.txt","init","Initial");
  const capture=new GitCapture(cwd,cwd);
  await capture.base;
  writeFileSync(join(cwd,"created-elsewhere.txt"),"independent");
  git("add","--","created-elsewhere.txt");
  const output=git("commit","-m","Record external work");
  await capture.observe("git commit -m test",[{type:"text",text:"[main abcdef0123] fake"}]);
  await capture.observe("echo ignored",[{type:"text",text:output}]);
  assert.equal(capture.observed.size,0);
  await capture.observe("git commit -m test",[{type:"text",text:output}]);
  assert.equal(capture.observed.size,1);
  const result=await capture.checkpoint("ORD-3",new Set());
  assert.deepEqual(result.commits,[git("rev-parse","HEAD")]);
});

test("docs match the correct product and major, new minor needs a local API check, patches pass",t=>{
  const {cwd}=scratch(t);
  const repo=join(cwd,"repository");
  const path=join(repo,"org","springframework","boot","spring-boot-dependencies","4.0.6");
  mkdirSync(path,{recursive:true});
  writeFileSync(join(path,"spring-boot-dependencies-4.0.6.pom"),"<spring-security.version>7.0.5</spring-security.version>");
  const pom="<parent><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-parent</artifactId><version>4.0.6</version></parent>";
  writeFileSync(join(cwd,"pom.xml"),pom+"<java.version>25</java.version>");
  writeFileSync(join(cwd,"Cargo.toml"),'[package]\nname = "app"\nedition = "2024"\nrust-version = "1.82"\n');
  const hints=versions(cwd,repo);
  assert.ok(hints.includes("pom.xml Java 25"));
  assert.ok(hints.includes("Cargo.toml Rust minimum 1.82"));
  assert.ok(hints.includes("Cargo.toml Rust edition 2024"));
  assert.ok(hints.some(h=>h.includes("Spring Security 7.0.5")));
  const url="https://docs.spring.io/spring-security/reference/servlet/oauth2/login/core.html";
  assert.equal(compareVersion(url,"Spring Security 7.0.8",hints),undefined);
  assert.equal(compareVersion(url,"Spring Boot 4.0.6",hints),undefined);
  assert.match(compareVersion(url,"Spring Security 7.2.0",hints),/Newer minor/);
  assert.match(compareVersion(url.replace("reference/","reference/6.5/"),"Spring Security 7.2.0",hints),/Wrong major/);
  assert.equal(compareVersion(url,"Spring Security 7.2.0",[...hints,"module Spring Security 6.5.0"]),undefined);
  const next="https://nextjs.org/docs/app/getting-started/proxy";
  const versionsNext=["package-lock.json next 16.0.7"];
  assert.match(compareVersion(next,"nextjs.org 16.5.3 · Proxy",versionsNext),/Newer minor/);
  const helper=new DocumentVersions();
  const search=helper.inspect("web_search",JSON.stringify([{ref:"s1",url:next,title:"Next.js 15"}]),versionsNext);
  assert.match(search.text,/Wrong major/);
  assert.match(helper.inspect("web_read",JSON.stringify({found:true,url:next}),versionsNext).warning,/Wrong major/);
  writeFileSync(join(cwd,"pom.xml"),pom+"<spring-security.version>7.1.3</spring-security.version>");
  assert.ok(!versions(cwd,repo).some(h=>h.includes("7.0.5")));
});

test("planner routing isolates history, applies high on continuations and restores the selected model and level",async t=>{
  const {temp,cwd}=scratch(t);
  const local={provider:"strata",id:"qwen4-35b",reasoning:true};
  const expert={provider:"openai-codex",id:"expert",reasoning:true};
  const notes=[], branch=[];
  let router, virtual, level="low", signedIn=true;
  const ctx={
    isIdle:()=>true, model:local, hasUI:true, ui:{notify:m=>notes.push(m)},
    sessionManager:{getBranch:()=>branch},
    modelRegistry:{
      find:(p,id)=>[local,expert,virtual].find(m=>m?.provider===p && m.id===id),
      hasConfiguredAuth:()=>true, isUsingOAuth:()=>signedIn,
    }
  };
  const pi={
    getThinkingLevel:()=>level, setThinkingLevel:l=>{level=l;},
    registerVirtualModel:r=>{router=r;virtual={...r,api:"pi-virtual"};},
    unregisterVirtualModel:()=>{virtual=undefined;},
    appendEntry:(customType,data)=>branch.push({type:"custom",customType,data}),
    setModel:async m=>{ctx.model=m;branch.push({type:"model_change",provider:m.provider,modelId:m.id});return true;},
  };
  const planner=new Planner(pi,temp,()=>["low","medium","high"]);
  assert.equal(planner.choose(ctx,"plan"),undefined);
  planner.configure(ctx,"both openai-codex/expert high");
  assert.equal(planner.choose(ctx,"breakdown"),"openai-codex/expert:high");
  assert.equal(existsSync(join(cwd,"tasker-models.json")),false);
  assert.throws(()=>planner.configure(ctx,"both missing/bad high"));
  signedIn=false;
  assert.throws(()=>planner.choose(ctx,"plan"),/login openai-codex/);
  signedIn=true;
  await planner.start(ctx,planner.choose(ctx,"plan"),2);
  assert.equal(planner.forQwen,true);
  assert.equal(level,"high");
  assert.match(delegation("breakdown",planner.forQwen),/guide,check/);
  assert.equal(delegation("discuss",false),"");
  const history=[{role:"user",timestamp:1},{role:"assistant",timestamp:1},{role:"user",timestamp:2},{role:"toolResult",timestamp:3}];
  assert.deepEqual(planner.window(history),history.slice(2));
  assert.deepEqual(planner.window(history.slice(0,2)),[]);
  for(const reason of ["user","continuation","retry"]) assert.deepEqual(router.route({reason}),{model:expert,thinkingLevel:"high"});
  assert.deepEqual(router.route({reason:"direct"}),{model:local,thinkingLevel:"low"});
  const crash=[...branch];
  await planner.restore(ctx);
  assert.equal(ctx.model,local);assert.equal(level,"low");
  assert.equal(planner.window(history),history);
  assert.throws(()=>router.route({reason:"user"}));
  ctx.model=expert;level="high";
  await new Planner(pi,temp,()=>["low","medium","high"]).recover({...ctx,sessionManager:{getBranch:()=>crash}});
  assert.equal(ctx.model,local);assert.equal(level,"low");
  planner.configure(ctx,"breakdown reset");
  assert.equal(planner.choose(ctx,"breakdown"),undefined);
  assert.equal(planner.choose(ctx,"plan"),"openai-codex/expert:high");
  planner.configure(ctx,"reset");
  assert.equal(planner.choose(ctx,"plan"),undefined);
});

test("delegated reads stay in the project and direct credential paths are blocked",t=>{
  const {cwd,temp}=scratch(t);
  for (const file of ["README.md",".env","keys.pem"]) writeFileSync(join(cwd,file),"example");
  writeFileSync(join(temp,"neighbor"),"example");
  assert.equal(projectRead(cwd,cwd,{path:"README.md"}),true);
  for(const input of [{path:"../neighbor"},{path:join(temp,"neighbor")},{file:".env"},{filePath:"keys.pem"},{glob:"../*.md"}]){
    assert.equal(projectRead(cwd,cwd,input),false);
  }
});

test("only explicit commands use role overrides and --current keeps Pi's selection",async t=>{
  const {cwd}=scratch(t);
  const sent=[],selected=[];
  const ctx={cwd,isIdle:()=>true};
  const s={enabled:true,pi:{sendUserMessage:text=>sent.push(text)},planner:{choose:(_,kind)=>{selected.push(kind);return kind==="code"?"p/worker:low":"p/expert:high";}},
    draw(){},save(){},select(){}};
  await command(s,ctx,"breakdown Skriv test");
  assert.equal(s.request.override,"p/expert:high");
  await command(s,ctx,"breakdown --current Skriv test");
  assert.equal(s.request.override,undefined);
  await command(s,ctx,"implement Gör klart");
  assert.equal(s.request.override,"p/worker:low");
  await command(s,ctx,"implement --current Kör lokalt");
  assert.equal(s.request.override,undefined);
  await command(s,ctx,"plan --current Besluta");
  assert.equal(s.dialog.override,undefined);
  assert.deepEqual(sent,["Skriv test","Skriv test","Gör klart","Kör lokalt","Besluta"]);
  assert.deepEqual(selected,["breakdown","code"]);
});

test("complete shared brief survives a new session and guidance is limited to the active step",async t=>{
  const {cwd}=scratch(t);
  const b=new Board(cwd);await b.open(true);
  const brief="Shared requirement ".repeat(30)+"LAST_REQUIREMENT";
  const guides=["Verify data ".repeat(42)+"contract","OTHER_STEP"];
  const checks=["Observe ".repeat(27)+"status","Next check"];
  const args=["Search",["Prepare data","Return matching entries"],[],undefined,undefined,brief,undefined,checks,guides];
  const p=await b.plan(...args);
  assert.equal((await b.plan(...args)).id,p.id);
  await assert.rejects(b.plan(...args.slice(0,8),[guides[0]]),/guide/);
  await assert.rejects(b.plan(...args.slice(0,8),["password: example",guides[1]]),/secret/);
  const active=await b.start(p);
  const summary=handoff(active);
  for (const word of ["LAST_REQUIREMENT","contract","status"])assert.match(summary,new RegExp(word));
  assert.doesNotMatch(summary,/OTHER_STEP/);
  assert.ok(summary.length<=2020);
  assert.match(handoff({...active,items:active.items.map(s=>({...s,guide:null}))}),/LAST_REQUIREMENT/);
});

test("a resumed branch keeps planner dialogue but excludes planner tools and preserves unrelated tool pairs",async()=>{
  const planner=new Planner({},tmpdir(),()=>[]);
  const selection=provider=>({type:"model_change",provider,modelId:provider==="tasker"?"planning":"worker"});
  const user={role:"user",timestamp:1,content:"Original goal"};
  const doc={role:"assistant",timestamp:2,content:[{type:"text",text:"A question?"},{type:"toolCall",id:"same",name:"read"}]};
  const result={role:"toolResult",timestamp:3,toolCallId:"same",content:"file"};
  const answer={role:"user",timestamp:4,content:"Decision"};
  const local={...doc,timestamp:5};
  const localResult={...result,timestamp:6};
  const messages=[user,doc,result,answer,local,localResult];
  const entry=message=>({type:"message",message});
  const branch=[selection("tasker"),...[user,doc,result,answer].map(entry),selection("strata"),entry(local),entry(localResult)];
  await planner.recover({sessionManager:{getBranch:()=>branch}});
  const visible=planner.window(messages);
  assert.deepEqual(visible,[user,{...doc,content:[doc.content[0]]},answer,local,localResult]);
  assert.equal(messages[1].content.length,2);
  assert.equal(messages.length,6);
  await planner.recover({sessionManager:{getBranch:()=>[selection("strata"),...messages.map(entry)]}});
  assert.equal(planner.window(messages),messages);
});

test("independent coding role, worker-aware planning, context boundaries and effort-only overrides",async t=>{
  const {temp}=scratch(t);
  const local={provider:"strata",id:"qwen4-35b",reasoning:true};
  const expert={provider:"openai-codex",id:"expert",reasoning:true};
  const notes=[], branch=[];
  let router, virtual, level="low";
  const ctx={
    isIdle:()=>true, model:expert, hasUI:true, ui:{notify:m=>notes.push(m)},
    sessionManager:{getBranch:()=>branch},
    modelRegistry:{
      find:(p,id)=>[local,expert,virtual].find(m=>m?.provider===p && m.id===id),
      hasConfiguredAuth:()=>true, isUsingOAuth:()=>true,
    }
  };
  const pi={
    getThinkingLevel:()=>level, setThinkingLevel:l=>{level=l;},
    registerVirtualModel:r=>{router=r;virtual={...r,api:"pi-virtual"};},
    unregisterVirtualModel:()=>{virtual=undefined;},
    appendEntry:(customType,data)=>branch.push({type:"custom",customType,data}),
    setModel:async m=>{ctx.model=m;branch.push({type:"model_change",provider:m.provider,modelId:m.id});return true;},
  };
  const planner=new Planner(pi,temp,()=>["off","low","medium","high"]);
  assert.equal(planner.choose(ctx,"code"),undefined);
  planner.configure(ctx,"code strata/qwen4-35b medium");
  planner.configure(ctx,"both current high");
  assert.equal(planner.choose(ctx,"code"),"strata/qwen4-35b:medium");
  assert.throws(()=>planner.configure(ctx,"code current xhigh"),/medium/);
  assert.throws(()=>planner.configure(ctx,"code reset medium"));
  assert.match(notes.at(-1),/Coding · strata\/qwen4-35b:medium/);
  await planner.start(ctx,planner.choose(ctx,"plan"),3);
  assert.equal(planner.forQwen,true);
  assert.equal(planner.planning,true);
  await planner.restore(ctx);
  const history=[{role:"user",timestamp:1},{role:"user",timestamp:3}];
  await planner.start(ctx,planner.choose(ctx,"code"),3,"coding");
  assert.equal(router.id,"coding");
  assert.equal(planner.planning,false);
  assert.equal(planner.modelId,local.id);
  for(const reason of ["user","continuation","retry"]) assert.deepEqual(router.route({reason}),{model:local,thinkingLevel:"medium"});
  assert.deepEqual(router.route({reason:"direct"}),{model:expert,thinkingLevel:"low"});
  assert.deepEqual(planner.window(history),history.slice(1));
  const result={role:"toolResult",timestamp:5,toolCallId:"code"};
  branch.push({type:"message",message:result});
  await planner.restore(ctx);
  assert.equal(ctx.model,expert);
  assert.equal(level,"low");
  assert.deepEqual(planner.window([...history,result]),[...history,result]);
  planner.configure(ctx,"code current high");
  await planner.start(ctx,planner.choose(ctx,"code"),3,"coding");
  assert.deepEqual(planner.window(history),history);
  assert.equal(level,"high");
  await planner.restore(ctx);
  assert.equal(level,"low");
  planner.configure(ctx,"code reset");
  assert.equal(planner.choose(ctx,"code"),undefined);
  assert.equal(planner.choose(ctx,"breakdown"),"current:high");
  planner.prepare(ctx,false);
  assert.equal(planner.forQwen,false);
});
