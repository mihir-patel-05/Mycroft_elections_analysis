# Hugging Face models we could use

**Status:** research and a proposal, checked Dec 21, 2026. Nothing is installed or built. I read the model cards, licences and paper summaries. I haven't run any of these models.

## 1. The short version

- **Yes, there are useful political models.** The best fit is **Political DEBATE**. You give it a passage and a claim ("The author of this text believes taxes should be lower"), and it says whether the passage supports it.
- **X (Twitter) posts are the problem, not the model.** X's rules say developers may never derive or store a user's "political affiliation or beliefs" from its data. Scoring a named candidate's ideology from their posts is exactly that.
- **The same idea works on other text:** speeches, debate transcripts, campaign websites and the Congressional Record.
- **For anyone who served in Congress, voting records are better than any language model.** We already load an ideology score for members.
- **Show positions by issue, with quotes, before a single left-right number.** It is more accurate, and people can check it.

## 2. The models

| Model | What it does | Licence | Size | Verdict |
|---|---|---|---|---|
| [Political DEBATE large](https://huggingface.co/mlburnham/Political_DEBATE_large_v1.0) | Judges whether a passage supports a claim you write: stance, topic, event | MIT | 1.7 GB | **Try first** |
| [Manifestoberta 2026](https://huggingface.co/manifesto-project/manifestoberta-xlm-roberta-56policy-topics-sentence-2026-1-1) | Sorts a sentence into 56 policy topics. Trained on about 1.8 million labelled statements | OpenRAIL-M (has use limits) | 2.2 GB | **Try second.** It runs code from its own repository, so review that code and pin the version |
| [Twitter-RoBERTa sentiment](https://huggingface.co/cardiffnlp/twitter-roberta-base-sentiment-latest) | Positive, neutral or negative tone | CC BY 4.0 | 0.5 GB | Maybe, for tone. It says nothing about ideology |
| [PoliticalBiasBERT](https://huggingface.co/bucketresearch/politicalBiasBERT) | Left, centre or right | MIT | 0.4 GB | No. It learned from *news articles*, and its card gives no accuracy figures |
| [AllSides DeBERTa](https://huggingface.co/premsa/political-bias-prediction-allsides-DeBERTa) | Left, centre or right | Apache 2.0 | 0.7 GB | No. Its high score (F1 0.94) is on news articles like those it learned from |
| [political-leaning-politics](https://huggingface.co/matous-volf/political-leaning-politics) | Left, centre or right, from 12 mixed datasets | CC BY-NC 4.0 | 0.5 GB | No. Non-commercial, and we plan paid tiers |
| [POLITICS](https://huggingface.co/launch/POLITICS) | A base for training your own | CC BY-NC-SA 4.0 | 0.5 GB | No. Non-commercial, and it can't predict anything until it is trained |

**The left/right models are the tempting ones and the weakest fit.** The [paper](https://arxiv.org/abs/2507.13913) behind one of them found that existing models do poorly on kinds of text they weren't trained on. Its own examples show it: "Terminating a pregnancy is equivalent to committing homicide" came out 48% left, 51% right.

## 3. Your idea: an ideology score from tweets

### What X's rules say

[X's restricted uses](https://docs.x.com/developer-terms/restricted-use-cases) say never to "derive or infer, or store" a user's political affiliation or beliefs. The page makes no exception for public figures. It allows only combined analysis that keeps no names or IDs. X also [bans scraping, and training AI models on its data](https://docs.x.com/developer-guidelines). Breaking the rules can cost you the account.

Cost isn't the obstacle: reading a post is [listed at half a cent](https://docs.x.com/x-api/getting-started/pricing). If you still want X posts, ask X for written permission first. This is my reading of their rules, not legal advice.

### How well text scores work

- Across the whole Senate, [one study](https://arxiv.org/abs/2303.12057) that had a large language model compare senators matched voting-based scores very closely (a correlation of about 0.97).
- **Within a party it was much weaker:** about 0.84 for Democrats and 0.65 for Republicans. In a primary, everyone is in the same party, so that is the number that matters to us.

So a text score can tell a Democrat from a Republican, which we already know. It is much less reliable at ranking the candidates in one primary.

## 4. What I'd build instead

**A. Voting-based scores, where they exist.** Use [Voteview](https://voteview.com/data)'s scores for anyone who served in Congress. We already sync GovTrack's scores for members. For governors and first-time candidates, show "no voting record", never a guess.

**B. Positions by issue, with the quote.** For every declared candidate:

1. Collect text we may use: official speeches, campaign issue pages, debate transcripts, the Congressional Record. Check each source's terms.
2. Sort passages by topic (Manifestoberta).
3. Test each against a fixed list of claims, such as "supports raising the minimum wage" (Political DEBATE).
4. Show **supports**, **opposes**, **mixed** or **not enough text**, each with the quote, source and date.
5. **A person reviews it before it goes live.** That could be a queue in the admin dashboard, next to the list of declared candidates.

**C. A left-right score from text, only if it passes a test.** Score sitting members from their speeches and compare with their voting-based scores. Publish only if it ranks people *within* each party well, always with a range and a label.

## 5. How it fits the project

- **Not an input to the forecast.** We have no evidence yet that a text score improves it. It could be tested later like any other input, and used only if it helps in backtests.
- **It needs care with our own rules.** The constitution bans ideology-based recommendations and labels, requires the same treatment of every party, and says AI output about a named person is reviewed before it publishes. It also says AI never produces a displayed number. Option B shows quotes rather than scores, so it fits. **Option C would need you to change that rule first.**
- **Fairness test:** swap the party and candidate names in a passage. The answer shouldn't change. If it does, we don't use the model.
- **It can run on ordinary servers.** These models are small next to a chatbot and need no graphics card for a daily batch. Expect about 2 to 4 GB of memory while running *(my estimate, not measured)*, so run it as a scheduled job, never inside the API.

## 6. Other uses for the same models

- **Sort news by policy topic** for race pages and the weekly brief.
- **Track what candidates talk about** over time: the share on the economy, immigration or health.
- **Compare a candidate's speech topics** with those of past nominees.

## 7. First step, and what I need from you

**A small trial:** run Political DEBATE on about 200 hand-labelled passages, half from each party, and measure its accuracy and the name-swap test. If it fails, we've lost very little.

1. **Is positions-by-issue a good replacement for the tweet score?** I recommend it.
2. **Should it wait until after the forecast?** I recommend yes: it needs declared candidates and their text, and few exist yet.
