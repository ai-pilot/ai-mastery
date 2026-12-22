# AI mastery

Interactive interview preparation for AI engineers, with examples from finance. The first module is Python.

- **Learn:** 60 questions from basic to advanced, each with a 30-second answer, deeper notes, runnable code, a common mistake and a follow-up
- **Cards:** flashcards with spaced repetition
- **Code:** 8 challenges with tests, and a playground
- **Mock:** a timed mock interview

Python runs in the browser through [Pyodide](https://pyodide.org). There is no build step and no backend.

## Run it locally

```
python -m http.server 8000
```

Open http://localhost:8000. An internet connection is needed for the fonts and Pyodide. Progress is saved in the browser.

## Files

| Path | Purpose |
|---|---|
| `index.html`, `styles.css`, `app.js` | The page |
| `runner.js` | Runs Python in a web worker |
| `content/*.md` | Questions and challenges |
| `content/python-outputs.json` | Saved output for each example, by question id |

## Add a question

Add a block to a file in `content/`:

```
%%% question-id | basic | Topic
%% q
The question
%% say
The 30-second answer
%% deep
- A deeper point
%% code
print("example")
%% trap
A common mistake
%% follow
A likely follow-up
%% answer
Its answer
```

Add an empty `%% local` line before `%% code` if the example cannot run in a browser. Keep existing ids unchanged, because saved progress uses them.

## Planned modules

AI agents, MCP servers, agent catalogue, monitoring, AI governance, and applications and deployment.
