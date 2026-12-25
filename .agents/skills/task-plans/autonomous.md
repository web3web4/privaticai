# Working the board on your own

Read this only when the user tells you to work or review the board without a person at it. The procedures it cites are in [SKILL.md](SKILL.md).

**Your name.** Use the name the user gave you (for example `worker-1`, `reviewer-1`) in every `--by`. If the user gave you none, add to your model name a suffix no other session will pick, and report it. Agents that run at once need different names, and so do a worker and a reviewer.

**Your session.** The script also records your harness's session id, when it has one. `next` then gives you back the card your session holds, and `--resume` finds a card by your name alone, so a restarted agent keeps its name. A reviewer runs in its own session: a subagent that shares its parent's session id counts as the parent, and gets none of its cards to review.

## Worker loop

1. Run `plans.mjs next --by "<name>" --claim --resume`. It gives you, first, a card you already hold in `doing/` and can continue (returned from review, or no longer blocked); otherwise the top ready card of `todo/`, moved to `doing/` and held by you. Exit 1 means nothing is ready: stop and report what it printed.
2. Work the card (Procedure 3). A card returned from review has a `### Review` and new unticked `Plan` items: start there. If the card is unclear, or its plan no longer matches the code, that is a question: block it rather than guess.
3. When you need a decision, block the card as Procedure 3 says, report the question, and return to step 1. Do not wait for the answer: `next` gives you the card again once the person clears `blocked`.
4. When the work is done, follow Procedure 4. It ends in `review/`. Return to step 1.

## Reviewer loop

Run `plans.mjs next review --by "<name>" --claim --resume`, follow Procedure 5, repeat. Exit 1 means nothing waits for you: stop and report what you accepted and returned.

## Limits

- Stop at the user's limit (a number of cards, or a time), or when `next` finds nothing.
- Hold one card in progress at a time; a blocked card does not count.
- Take only the cards `next` gives you.
- Do not stage or commit, even in a loop, unless `AGENTS.md` says otherwise.
- With one agent, its work waits in `review/` for a person or for an agent in another session.
