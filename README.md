# Business Analyst Council by Exore

Several AI models look at your project description like a business analyst. They check each other's work without knowing who wrote what, and a chairman model writes one report: where they agree, where they do not, what to build first, and what to ask before you pay a developer.

![Part of a council report: each model's Keep / Later / Not sure vote for every wanted feature](docs/report-votes.jpeg)

Inspired by Andrej Karpathy's [LLM Council](https://github.com/karpathy/llm-council).

**Full guide with screenshots:** [exore.pro/ai-business-analyst-council](https://exore.pro/ai-business-analyst-council/)

## Quick start

1. **Get an OpenRouter key.** Create one at [openrouter.ai/settings/keys](https://openrouter.ai/settings/keys). Read "Keep your key safe" below first.
2. **Download this repository.** Click **Code**, then **Download ZIP**, and unzip it.
3. **Open `index.html`.** Double-click it. The page opens in your browser. Describe your project, paste the key, choose **Free** or **Recommended**, and click **Run the council**.

There is nothing to install and no server of ours. Your browser talks straight to OpenRouter with your key. The fonts are in this repository, and there are no analytics or third-party scripts.

If double-clicking does not work in your browser, start a small local server in the unzipped folder (needs Python 3) and open http://localhost:8000:

```bash
python3 -m http.server 8000 --bind 127.0.0.1
```

## Free or Recommended

- **Free:** 3 free models. Costs nothing, but free models are often busy, and a model that does not answer is skipped. Some free models may use your text to improve their products; the setup screen says which ones.
- **Recommended:** 4 paid models from 4 different companies. One run usually costs $0.30 to $1 (our test runs cost $0.58 to $0.74) and takes 2 to 5 minutes. The page shows an estimate before you start.

You can use 3 to 6 models. With 4 models there are 9 AI calls: 4 analyses, 4 cross-checks and 1 chairman. If a model does not answer after 2 tries, the council goes on without it and the report says so.

## Keep your key safe

- Create a **separate key** just for the council.
- Give it a **credit limit of $5** and a **short expiry date**. Never choose "No limit".
- **Delete the key** when you are done.
- The key stays only in this browser tab and is gone when you close the tab. It is sent only to OpenRouter and is never in the report or the downloaded file.

## Your data

**Describe the steps, not the data.** No client names, prices, salaries or personal data. If you need an example, make one up.

Your text goes to OpenRouter and to the company behind every model in your council. Some free models may use it for training.

Model answers are shown as plain text with simple formatting. Any HTML or script in an answer is shown as text and never runs.

## How it works

1. **Each model on its own.** Every model gets the same analyst prompt and your description.
2. **They check each other.** Every model gets all the analyses as "Analysis A, B, C...", in its own random order and with no model names. It marks findings AGREE, DISAGREE or NOT SURE and ranks the analyses.
3. **Chairman.** The chairman gets everything with new random labels, because models recognise and favour their own text (Panickssery et al., NeurIPS 2024). The code counts the Keep / Later / Not sure votes and puts the model names back.

The prompts are in [`prompts/prompts.js`](prompts/prompts.js), and [`prompts/LOG.md`](prompts/LOG.md) records how they were tuned. You can change the instructions on the **Prompts** screen. Changed prompts are saved in this browser only, **Reset to default** brings back ours, and a report made with a changed prompt says "Custom prompt used". The model sets are in [`config.js`](config.js).

For developers: `tools/council-cli.js` runs the same code from the command line (Node 20+). Put `OPENROUTER_API_KEY=...` in a `.env` file (it is git-ignored) and run `node tools/council-cli.js --set free --test 4`. The four made-up test descriptions are in `tests/`.

## License and support

The code was written with an AI assistant (Claude). Provided as is, with no support. Tested with the models in `config.js` on 29 November 2026, in Chrome on a Mac. Models on OpenRouter change: if one is gone, pick another on the setup screen.

License: [MIT](LICENSE). Fonts: Inter and Urbanist, SIL Open Font License.

Made by [Exore](https://exore.pro).
