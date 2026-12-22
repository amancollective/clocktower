# Contributing to Clocktower

Thanks for helping. Clocktower is for agencies who post for their clients. It publishes in the client's name, so changes that keep it careful (nothing goes out without approval when approval is on, and nothing is published by surprise) are the easiest to accept.

## Before you start

- **Bugs:** open an issue with the "Something's broken" form. Say what you did, what you expected and what you saw.
- **Ideas:** open an issue with the "Idea" form before writing code, so we can agree on the shape first.
- **Small fixes** (typos, docs, a clear bug) can go straight to a pull request.

## Working on the code

You need [Node.js](https://nodejs.org) 22 or newer. There's nothing to install from npm: Clocktower uses only what comes with Node.

```bash
npm run dev     # the dashboard at http://localhost:8080
npm test        # approvals, publishing, import, reports and the public pages
npm run build   # after changing src/, copy it into the demo
```

How it fits together:

| Path | What it does |
| --- | --- |
| `server.mjs` | The HTTP routes: the dashboard, the approval and report pages, images and the schedule. |
| `src/core.js` | Clients, accounts, posts, approval, publishing at the time, import, reports and the dashboard's routes. |
| `src/publish.js` | Posting to Facebook Pages and Instagram through Meta's Graph API, and the limits of each platform. |
| `src/pages.js` | The approval page and the monthly report clients open from their links. Plain HTML that works without JavaScript. |
| `src/csv.js` | Reading the spreadsheets you import. |
| `src/sim.js` | A made-up agency with five clients, for the demo and the tests. |
| `site/app/` | The dashboard. Also the demo. |
| `test/` | Tests using Node's built-in test runner. |

## Guidelines

- **Approval means approval.** When a client needs to approve, a post that isn't approved by its time is held back, never published.
- **Honest about each platform.** Only Facebook and Instagram are published directly. Everything else is a reminder to post by hand, and the app says so.
- **Client links need no account.** Keep the approval and report pages simple, readable on a phone and working without JavaScript.
- **No dependencies.** Clocktower uses only Node.
- **Plain language.** Messages and docs are read by people who aren't developers. Say what to do, not what went wrong inside.
- Add or update tests with your change, and run `npm test` before opening a pull request.

## Pull requests

Keep each one to a single change, describe what someone would see before and after, and add a screenshot for anything visual.

By contributing, you agree that your contribution is licensed under the [GNU Affero General Public Licence, version 3](LICENSE).

## Be kind

Assume good intent, keep feedback about the work, and help newcomers. Harassment of any kind isn't welcome here.
