# Qwen4 in Pi with Tasker

**Keep the conversation while it is useful. Use a saved plan when you need a fresh session.** In this experiment, Qwen completed the assignment with either tool configuration when Pi retained or summarized the chat. After a full reset, restoring the requirements through Tasker made a difference.

These are measurements from Tasker **0.1.2** and earlier development builds, taken before the English interface update. Pi 1.10.0 used a local Qwen4 35B A3B model via Strata with high thinking effort. The original task prompts were in Swedish. The results describe one workstation and a small set of tasks.

## Following a changing assignment across six turns

The assignment covered a lending library, queue, summary API, CSV report, documentation and tests. The third message changed the loan limit from three to two and renamed the overdue flag while keeping the original counter name. The next message asked the agent to continue without restating the specification.

Qwen could write code and run its own tests. A separate evaluator ran against copies of the files after each turn in offline Node 22 containers. The 27 final checks covered 25 behaviors, one documentation check and the presence of new tests. The documentation check looked for required terms and an example. The agent's own test suite ran separately.

| Session after the change | Pi without Tasker | Pi with Tasker | Steps marked complete |
| --- | --- | --- | --- |
| Original conversation | 27/27 in 295.7 s | 27/27 in 380.1 s | 3/4 |
| Forced compaction | 27/27 in 151.8 s | 27/27 in 178.6 s | 4/4 |
| New session | 15/27 in 301.0 s | 27/27 in 345.8 s | 4/4 |

Times include all six turns and any session transition in the release run. The same final scores occurred in two earlier development rounds. Repeating one assignment does not establish a general success rate. Compaction was triggered deliberately with 1,600 recent tokens retained. The timing differences do not establish that compaction makes the model faster.

**The reset comparison measures recovery.** Both sides kept the code. The baseline received a continuation request in an empty session. Tasker also restored the saved goal and relevant decisions. The baseline missed the summary, API, report and documentation checks even though its own tests passed. A comparison against manually pasting the prior messages was not run.

## How much detail should the planner save?

In a separate experiment, Astra planned four steps and Qwen implemented them in a new session. The short and detailed plans shared the same goal, titles, order and checks. The short version omitted implementation details that could not be inferred from the initial code.

| Input to the coding model | Independent checks, two runs | Coding time |
| --- | --- | --- |
| Full request directly | 27/27 and 27/27 | 99.3 and 93.5 s |
| Saved plan without step descriptions | 3/27 and 2/27 | 319.2 and 430.4 s |
| Saved plan with step descriptions | 27/27 and 27/27 | 158.8 and 126.2 s |

Both shortened plans were marked complete. Preserve constraints, observable results and edge cases that the next session cannot recover from the code. Verify the whole request independently of the checklist.

## Selected SWE-bench Multilingual cases

These are individual cases from [SWE-bench Multilingual](https://huggingface.co/datasets/SWE-bench/SWE-bench_Multilingual), scored with a local harness. Each row reports newly passing issue tests. This is not an official leaderboard score. The baseline retained normal development tools. Tasker and documentation search were varied independently. Tool availability did not guarantee use.

| Case | Baseline | Tasker | Search | Tasker and search |
| --- | --- | --- | --- | --- |
| Gson 2158 | 6/6 | 0/6 | 4/6 | 6/6 |
| Gson 2311 | 0/1 | 0/1 | 0/1 | 0/1 |
| Axios 5316 | 0/1 | Not run | 1/1 | Stopped before scoring |

The solver saw the starting code and original tests. Reference patches, subsequent repository history and held-out tests were excluded from its checkout. Search was restricted to Oracle Java documentation or Node.js and MDN. The solver could compile, run focused tests and revise its edits. Each case had a 30-minute ceiling and loop protection. The evaluator applied held-out tests separately. All scored variants passed the selected regression checks.

- **Gson 2158** took 497.4 seconds at baseline and 355.7 seconds with both features. The Tasker-only run never called Tasker and the loop guard stopped it before an edit.
- **Gson 2311** passed in a later baseline retry. The paired retry with both features was not completed. The Java comparisons used a development build.
- **Axios 5316** passed 7/10 additional checks at baseline and 10/10 with search. Search took 517.3 seconds versus 123.4 seconds. The model searched twice and opened no results. A single success cannot establish that search caused the improvement.

For daily work, prioritize recoverable requirements and independent tests. Use the [installation guide](pi-installation.md) to configure planning and coding separately.
