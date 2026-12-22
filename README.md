<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/clocktower-logo-on-dark.svg">
    <img src="assets/brand/clocktower-logo.svg" alt="Clocktower" width="300">
  </picture>
</p>

<p align="center"><b>Every client's posts, on time, and approved.</b><br>Clocktower is social media scheduling for agencies. One calendar for all your clients, approval links they use without an account, publishing to Facebook Pages and Instagram, reminders for the platforms you post by hand, an image library and monthly reports. No per-profile fees, because you host it.</p>

<p align="center">
  <a href="https://amancollective.github.io/clocktower/app/"><b>Try the demo</b></a> ·
  <a href="#install-it">Install it</a> ·
  <a href="#facebook-and-instagram">Facebook and Instagram</a> ·
  <a href="#approval-links">Approval links</a>
</p>

![Clocktower's calendar for the week of December 14 to 20 at a made-up agency with five clients. Three posts need attention: Priya at Bloom Florist asked for changes, a wreath post is waiting to be posted by hand on Pinterest, and a Peak Fitness post wasn't approved in time. Each day shows posts in the client's colour, with their platforms and whether they're approved, waiting or published.](docs/example.png)

## What it does

Posting for a dozen clients usually means a spreadsheet per client, approvals scattered across email and WhatsApp, and a scheduler that charges for every profile. Clocktower keeps it in one place:

1. **One calendar, every client.** A week at a glance, each client in their own colour, filtered to one client when you want. What needs you sits at the top: changes a client asked for, posts to put up by hand, posts that didn't publish and posts that weren't approved in time.
2. **Approval links with no login.** Each client gets their own link. They see the posts waiting for them, with the image and where each will go, and approve each one or say what to change. You can let a client edit the words as they approve. Their comments show on the post in your dashboard.
3. **Publishes at the time.** Approved posts go out to Facebook Pages and Instagram business accounts through Meta's own API. **When a client needs to approve, a post that isn't approved by its time is held back, never published.** Changing an approved post sends it back for approval.
4. **Reminders for everything else.** LinkedIn, TikTok, X, Threads and Pinterest are posted by hand: at the time, the post shows under **Needs you** with the words to copy and the image to download, and you mark it as posted.
5. **Library, saved text and import.** Images per client (JPEG or PNG), saved text such as hashtags as buttons in the editor, and a month of posts from a spreadsheet.
6. **Monthly reports.** What went out, where, and what was approved on time, for any month. Each client has a report link they can open themselves.

**Tested how.** Approval, holding back unapproved posts, editing on the link, publishing (with the Graph API calls recorded), posting by hand, retries, character limits, images, import, reports, the approval and report pages and the server's sign-in are tested in [test/](test/), and the dashboard is checked in a browser test. The Meta requests follow Meta's documentation for publishing to Pages and to Instagram. **It hasn't been run against a real Facebook Page or Instagram account yet.** Schedule a test post to a Page you own first, and please [open an issue](https://github.com/amancollective/clocktower/issues) with what you find.

[Try the demo](https://amancollective.github.io/clocktower/app/). It runs the real code in your browser, with a made-up agency and five clients. Open a client and press **See what Priya sees** to use the approval page as your client would, or move the demo clock to watch approved posts publish. Nothing is posted anywhere.

## Install it

You need [Node.js](https://nodejs.org) 22 or newer. Clocktower has no other dependencies.

**To try it on your own computer:**

```bash
git clone https://github.com/amancollective/clocktower.git
cd clocktower
npm start
```

Open [http://localhost:8080](http://localhost:8080). Without a password, the dashboard only answers on that computer.

**On Render:** fork this repository, then in [Render](https://render.com) choose **New**, then **Blueprint**, and pick your fork. Set `CLOCKTOWER_PUBLIC_URL` to the address Render gives you (or your own domain). Your clients, posts and images are kept on a disk, which needs one of Render's paid plans. Sign in with the `CLOCKTOWER_PASSWORD` that Render made for you, under **Environment**.

**With Docker:**

```bash
docker build -t clocktower .
docker run -d -p 8080:8080 -v clocktower-data:/data \
  -e CLOCKTOWER_PASSWORD='choose-a-long-password' \
  -e CLOCKTOWER_PUBLIC_URL='https://social.youragency.com' \
  clocktower
```

Put it on `https` behind your usual proxy (set `CLOCKTOWER_TRUST_PROXY=1` if the proxy is on another machine). Your clients' links and the images Meta downloads need to be reachable from the internet; the dashboard is behind your password.

## Facebook and Instagram

Clocktower publishes with a **Page access token** for each Facebook Page. The Instagram account must be a business or creator account linked to that Page.

1. Make an app at [developers.facebook.com](https://developers.facebook.com) and add Facebook Login for Business.
2. In Meta Business Settings, add a system user with access to your clients' Pages, and make a token for your app with the permissions Meta's publishing guides ask for. At the time of writing those are `pages_show_list`, `pages_read_engagement` and `pages_manage_posts` for Pages, and `instagram_basic` and `instagram_content_publish` for Instagram. Use it to get each Page's access token.
3. In Clocktower, open the client, choose **Facebook** under **Add an account**, and enter the Page ID and the Page access token. Leave **also add the Instagram account linked to it** ticked to add both.

Clocktower checks the token before saving it, and keeps it encrypted. If Meta says your app needs App Review for a permission, its app dashboard tells you how.

**Images.** Meta downloads each image from your Clocktower, so `CLOCKTOWER_PUBLIC_URL` must be set. Images are served at `/m/` with long random names. Instagram only takes JPEG images, and every Instagram post needs one.

**Limits.** Clocktower counts characters for each platform as you write (Instagram allows 2,200, for example) and won't save a post that's too long or an Instagram post without an image. If Meta turns a post away, the reason shows under the post, with **Try again**.

## Approval links

Each client has an approval link and a report link, under the client. Anyone with a link can use it, so send it only to your client. **Make a new link** stops the old one working.

When **Posts need their approval** is on (the default for new clients, which you can change under **Settings**), new posts start as drafts. Press **Send for approval** on a post, or send all of a client's upcoming drafts from the client's page, then share the link. You can also approve a post yourself, for example when the client said yes by phone.

The pages your clients open are plain HTML that works without JavaScript and on a phone, and aren't indexed by search engines.

## Import from a spreadsheet

Save a CSV with the columns `date`, `time`, `platforms` and `text`, and optionally `link` and `image`, and import it on the client's page. Platforms are names such as `facebook;instagram` and must be accounts the client has. `image` is the name of an image in the client's library, which Instagram and Pinterest posts need. Posts come in as drafts, and any row that can't be imported is listed with the reason.

```csv
date,time,platforms,text,link,image
2027-01-04,09:00,facebook;instagram,"New year, new menu.",,Winter menu
2027-01-06,11:30,linkedin,We're hiring a head barista.,https://example.com/jobs,
```

## Settings

| Setting | What it does |
| --- | --- |
| `CLOCKTOWER_PASSWORD` | Your dashboard password. Needed on any server. Without it, the dashboard only answers on the computer Clocktower runs on. |
| `CLOCKTOWER_PUBLIC_URL` | The `https` address of Clocktower. Needed for client links and for Meta to download images. |
| `CLOCKTOWER_SECRET` | Optional. Encrypts the Page access tokens and signs sign-ins. Set a long random value; without it Clocktower makes one and keeps it in the data folder. |
| `CLOCKTOWER_DATA_DIR` | Where everything is kept. Default `./data`. |
| `CLOCKTOWER_TRUST_PROXY` | Set to `1` behind a proxy such as Render's. |
| `PORT`, `HOST` | Where to listen. Default `127.0.0.1:8080`; use `HOST=0.0.0.0` on a server. |

Your agency's name, the time zone posts are scheduled in and whether new clients need to approve are set under **Settings** in the dashboard. Clocktower checks for posts that are due every minute.

**What's kept.** In the data folder, `clocktower.json` holds your clients, posts and logs, with the tokens encrypted, and `media/` holds the images. Keep the folder private and back it up.

## Making changes

```bash
npm test        # approvals, publishing, import, reports and the public pages
npm run build   # copy src/ into the demo after you change it
```

See [CONTRIBUTING.md](CONTRIBUTING.md). Publishing is in [src/publish.js](src/publish.js).

## Want help?

Clocktower is made by **Aman Dudeja**. If you'd like it set up for your agency, with your clients' accounts connected, get in touch at **[amandudeja.com](https://amandudeja.com)**.

## Licence

Clocktower is released under the [GNU Affero General Public Licence, version 3](LICENSE). If you offer a changed version to others as a service, you must share your changes under the same licence.

The fonts are under the SIL Open Font Licence (see [site/fonts](site/fonts/README.md)). The demo's agency, clients and posts are made up. Facebook and Instagram are trademarks of Meta, and the other platforms' names belong to their owners; Clocktower isn't made by any of them or connected with them. The Clocktower name and logo identify this project; see [docs/brand.md](docs/brand.md) for how to use them.

## Contributing

Bug reports, ideas and fixes are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md).
