import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { Board, current, finished, line } from "../tasker.ts";
import { excerpt, focusedMessages, followThrough, handoff, intent, normalizeInput, requestedStory, storyBrief, toolFor } from "../context.ts";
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
