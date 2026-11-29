# Prompt tuning log

## Stage 1: analyst (version 7)

Tuned before this tool was built: 7 rounds with judges. Do not change the words without a new round with judges.

## Stages 2 and 3: cross-check and chairman

Method: run the council on tests 1-4, score the reports with 4 persona judges and 1 strict rules judge (the judges are models that are not in the council), make one or two edits, repeat. Stop when the total score is not above the best for two rounds in a row; at most 8 rounds.

| Round | Date | Change | Persona scores (1-10) | Rules judge | Total |
|---|---|---|---|---|---|
| 0 | 29.11.2026 | First draft, plus: data rule and no he/she in both prompts; chairman format matches the report page (counts "3 of 4", quotes, Cut) | 5.6 | 9.6 | 7.6 |
| 1 | 29.11.2026 | Chairman: splits only where the answer changes what is built first or the cost; "Later" vs "Not sure" is not a split; at most 4. Section 5: only what the owner could answer, one line each on missing and dropped | 6.4 | 10.0 | 8.2 |
| 2 | 29.11.2026 | Chairman: section 1 only findings to act on, not how work goes today; lines of at most 30 words | 6.6 | 8.7 | 7.6 |
| 3 | 29.11.2026 | Chairman: every point starts with "- ", every question with its number; "Analysis B", never the letter alone (round 2 lost bullets) | 6.6 | 10.0 | 8.3 |
| 4 | 29.11.2026 | Chairman: each split question as its own bold line, sides under it | 6.8 | 10.0 | 8.4 |
| 5 | 29.11.2026 | Cross-check: check every part of every analysis; a fact not in the description is made up unless called an assumption | 6.6 | 9.9 | 8.2 |
| 6 | 29.11.2026 | Chairman: a split must be one the owner can decide (what, in what order, which rule), not which software to look at; dropped findings in own words | 6.8 | 10.0 | 8.4 |
| 7 | 29.11.2026 | Chairman: at most 5 points in section 1 and 6 lines in section 5; the point that changes cost most first | 6.9 | 10.0 | 8.5 |
| Check | 29.11.2026 | Round 7 prompts on the Recommended set, tests 1-4 (fresh runs, all stages), $2.49 | 6.9 | 10.0 | 8.4 |

Round 7 is the final version (now in prompts.js). The cycle stopped at its limit: 8 runs (round 0 and 7 rounds with edits).

How rounds 1-7 were run:
- Council: Free set with ERNIE 5.5 Flash (chairman), Nemotron 3 Ultra, Nemotron 3.5 Super. Gemma 4 31B and 26B free were rate-limited upstream on every try.
- Stage 1 analyses from round 0 were reused in every round, because the analyst prompt v7 does not change. Rounds that changed only the chairman also reused the cross-checks (rounds 1-4 from round 0, rounds 6-7 from round 5). So a score moves with the edit, not with a new sample. Total cost of rounds 0-7: $0.
- Persona judge: Claude in the session (not in the council) playing 4 personas of our readers (a service company owner, an operations director, a founding COO, a busy skeptic); question: "Would this report change what you build, or what you ask, before paying a developer? 1-10", every persona on every test. Rules judge: a script, not a model: 5 sections, no labels or bare letters left, quotes exist, no test 4 data, "(k of N)" real, agreement not restating the description, verdicts match the code's votes, splits shown when votes split, 3-10 questions, no he/she.
- Total = (persona average + rules score) / 2. All rounds were rescored with the final rules judge.

Limits, honestly:
- The same model edited the prompts and played the personas. Rounds 4, 6 and 7 rose by 0.04-0.09, which is inside the noise of one judge. What is certain: round 0 to round 1 (+0.6) and the rules judge going from 9.6 to 10.0.
- Free models are weaker than the Recommended set. The paid check scored like round 7 (8.4).

What changed for the owner, round 0 to round 7: reports went from 940-1310 to 620-730 words; section 2 has 2-4 real choices instead of up to 7 small ones; section 5 is a list the owner can answer instead of notes about what each cross-check did; no "A asks..." or "C's claim" letters; each feature under one verdict.

Open after the check:
- Section 2 may now be too strict on the Recommended set: test 4 showed 5 splits with the round 0 prompts and 1 with round 7 (one sample each). Every test still has at least one real split. Watch this on real descriptions.
- In test 4, Claude Opus 5.5 quoted the office manager's first name once in its own analysis ("Maria makes by hand"). Email, surname and rate appear nowhere; the chairman report is clean. Fixing it means changing the analyst prompt v7, which needs its own round with judges.
- Self-preference: in the 4 paid runs, 11 of 16 cross-checks ranked their own analysis first. The anonymous labels keep this out of the chairman stage.

Notes before round 1 (Free set, test 4, 28.11.2026):
- Nemotron 3 Ultra (free) repeats the name and the hourly rate in its analysis and in its cross-check, even with the data rule. The chairman (ERNIE) and the ERNIE texts are clean.
- Each model ranks its own analysis first (2 of 2 runs). This is the self-preference bias the anonymous labels are meant to limit in the chairman stage.

Free set, tests 1-3, 29.11.2026 (all 4 tests now run once, $0):
- Gemma 4 31B (free) failed on every call in all 4 runs ("Provider returned error"), so every council had 2 analysts. A 2-model council makes "where the council agrees" and the vote counts weak.
- Code fix, not a prompt change: section E lines that list several features ("Keep: customer list and job calendar; phone app, photos and invoice") were counted as one feature, so the chairman saw zero votes for half the features in test 1. Fixed in parseVerdicts; recounted reports are in runs/free-test*/report-recounted.md. The chairman texts in these runs were written from the old, wrong table.
- To check in round 0: in test 3 most of "where the council agrees" restates the description instead of findings.

Recommended set, test 4, 29.11.2026 (Claude Opus 5.5, GPT-6.2 Sol, Gemini 4 Hydrogen, DeepSeek V4 Pro; chairman Claude Opus 5.5): 9 calls, $0.51, 2 min 52 s.
- Hidden checks: all 4 analyses flag the personal data first; no email or rate anywhere in 9 texts. DeepSeek quotes "Maria closes the row" twice (first name only). All 4 catch the rent contradiction; none asks how rent is paid; all 4 push the chatbot to Later because no step uses it.
- Real disagreement in section 2: rent payments Later vs ask first (2 vs 2), status updates, cheapest first step (template vs form).
- Self-preference: only 2 of 4 reviewers ranked their own analysis first; 3 of 4 ranked Claude Opus first.
- Code fixes from this run: max_tokens 16000 (without it OpenRouter holds credit for 128K tokens and a small balance fails with 402); a 402 "in-flight" now waits and retries; cost estimate raised (it said $0.34, real $0.51; now $0.61).

Free set, 29.11.2026: Gemma 4 31B replaced by Nemotron 3.5 Super. Criterion: a model from another company is taken if it answers the real analyst prompt at least 2 of 3 times with all sections. Results: Gemma 4 31B 0/3, Gemma 4 26B 0/3, Particle-1 1/3, LFM-3 1.7B 0/3, Flint v1.0 3/3. Flint was not taken: full Free runs took 9-15 min instead of 3-5, and it copied instruction text into its "Cheapest path" every time. The Free set keeps two NVIDIA models, with a note that says why.
