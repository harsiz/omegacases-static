# OmegaCases

A case opening, trading and mining game that runs completely on Cloudflare. No server to rent, no code to write.
The free Cloudflare plan is enough for a small community.

## Put your own copy online (about 10 minutes)

### 1. Make two free accounts

1. A **GitHub** account: <https://github.com/signup>
2. A **Cloudflare** account: <https://dash.cloudflare.com/sign-up> (confirm the email they send you)

### 2. Press the button

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/harsiz/omegacases-static)

1. Sign in to Cloudflare if it asks.
2. Connect your GitHub account when asked. This makes **your own copy** of the site's code.
3. You can keep every name as it is. If it asks about a database (`DB`), choose to create a new one.
4. Press **Create and deploy**, then wait a few minutes until it says it finished.
5. Press **Visit**. That address (something like `omegacases.yourname.workers.dev`) is your site.

### 3. Claim the admin account, straight away

Open your site and press **Register**. **The very first account becomes the admin**, so do this before you share the link with anyone.

That's it. Your site is live.

---

## Running your site

Sign in with your admin account and open `/admin` (for example `https://your-site.workers.dev/admin`).

| Tab | What you can do |
| --- | --- |
| **Items** | See every item. Change its drop chance or price, or disable it so it stops dropping. |
| **Add Item** | Upload a picture and add a new item to the cases. |
| **Settings** | Buyer protection fee, case prices, maximum listing prices, the banner at the top, pause payments. |
| **Overview** | Player and money totals, withdrawal requests, the daily free case. |
| **Players** | Give money or cases, take items out of someone's inventory, reset a forgotten password, ban someone, make or remove admins. |
| **Site** | Everything else you may want to change, with no code: the site name, logo, colour and wording; whether new people can sign up; deposit, withdrawal and Plus prices and limits; which withdrawal methods exist and their amounts; the words hidden in chat; and a Discord alert link. Each setting saves on its own. |

The site starts with six example items. Press "remove from cases" on them once you have added your own.

**Support chat:** players write to you from the round button in the bottom-right corner. When you are signed in as admin, new
messages pop open there and you reply in place.

**Zites:** players earn Zites by mining, trade them for dollars on the exchange, or spend them on cases (the price per case is in
**Settings**).

**Buyer protection:** every marketplace purchase costs a little extra (5% to start, rounded up to the next cent). That
extra goes to the first admin account.

**How players get cases without payments:** everyone can claim a free case every day (change the number in **Overview**),
and you can hand out balance or cases yourself in **Players**.

---

## Optional: real payments and Discord alerts

Skip this to run the site just for fun. Running a site where people pay to open cases is gambling or a lottery in many countries:
check what the law says where you live before you turn payments on.

In the Cloudflare dashboard go to **Workers & Pages → your site → Settings → Variables and Secrets → Add**, and choose type **Secret**.

| Name | What it does |
| --- | --- |
| `TATUM_API_KEY` | Optional. Lets the site watch your wallet for deposits. You can also paste the key in **Admin → Settings** instead. |
| `DISCORD_WEBHOOK_URL` | Sends you a Discord message for deposits and withdrawal requests |

**Turning on crypto deposits (Bitcoin, Litecoin, Bitcoin Cash):**

1. Make a free account at <https://tatum.io>, create an API key, and paste it into **Admin → Settings → Crypto deposits → Tatum API key**. (Advanced: you can set it as the Cloudflare secret `TATUM_API_KEY` instead, which takes priority. A key pasted into the site is stored in your database and never shown again.)
2. Sign in to your site as admin, open **Admin → Settings → Crypto deposits**, paste **your own wallet address** for each coin, and press **Save addresses**.
3. Press **Test connection**. Each coin should say `OK`. If one says `FAILED`, the message shows what Tatum answered.
4. Send yourself a small test deposit before real players use it.

The money goes straight to your wallet. The site never holds your keys. Each deposit gets its own exact amount, and a player is
credited once that exact payment has 1 confirmation. If someone pays a different amount, nothing is credited automatically.
Their request shows in your Discord alerts and you can add the money yourself in **Players → Give money**.
Solana is not supported for deposits.

Withdrawals are **never sent automatically**. They wait in **Admin → Overview**. You pay the person yourself, then press
**Paid**, or **Reject** to give them their balance back.

---

## Using an AI assistant (MCP)

Your site includes an MCP server, so an assistant such as Claude can check your inventory, open cases, or help you run the site.

1. As admin, open **Admin → Settings → AI agent** (players: **Settings**) and press **Create key**.
2. Leave **Allow it to make changes** ticked only if the assistant should be able to give money, edit items or change settings. Without it, it can only look.
3. Press **Copy message** and paste it into your AI assistant (Claude Code, Google Antigravity, Grok Build, OpenCode...).
   It tells the assistant how to install the `omegacases` MCP server and use your key. The admin version also
   walks a non-coder through putting a fresh copy of the site on their own Cloudflare account and domain.
   For other apps, use the address `https://your-site/mcp` with the header `Authorization: Bearer <your key>`.
   Opening that address in a browser shows a short help page.

Keys can never withdraw money or change your password. An admin's key with actions allowed can give balance and ban players,
so keep it private. Delete a key in Settings at any time.

---

## Updating, and your own web address

- **Own domain:** dashboard → your site → **Settings → Domains & Routes → Add → Custom domain**.
- **Updates:** the button made a copy of the code in your GitHub account. Any change saved there is deployed automatically.

## If something goes wrong

| Problem | Fix |
| --- | --- |
| The page loads but nothing works | Open the dashboard → your site → **Deployments** and check the last build succeeded. If not, press **Retry**. |
| "Someone else is the admin" | Dashboard → **Storage & Databases → D1** → your database → **Console**, run `UPDATE users SET admin = 1 WHERE username = 'yourname';` |
| You forgot the admin password | In the same Console run `DELETE FROM users WHERE username = 'yourname';` then register that name again, and run the line above. This also deletes that account's items. |

---

## For developers

```bash
npm install
npm run dev      # builds, sets up a local database, serves http://localhost:8787
npm run check    # type check
npm test         # unit tests
npm run smoke    # end-to-end test against a local Worker (run npm run build first)
npm run deploy   # build, deploy, then apply database migrations
```

`src/` is the static React site, `worker/` is the API, realtime hub and MCP server, `shared/` is game maths used by both,
and `migrations/` is the database. GitHub Actions runs all the checks on every push.
