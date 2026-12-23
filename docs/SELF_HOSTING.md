# Run sync and the web app yourself

Pin has no server of its own. For sync and public pages you need two things: a project at [Supabase](https://supabase.com), which stores the encrypted pins, and a place to run the web app. This guide uses [Vercel](https://vercel.com). Free plans of both are enough to start. You also need a service that sends email.

**Nobody has followed this guide from start to end yet.** Pin was only tested against a stand-in for Supabase, and never on Vercel. The steps for the two services come from their documentation as of December 2026.

First do the [install from source](../README.md#install-from-source).

## 1. Create the database

1. Create a project in the [Supabase dashboard](https://supabase.com/dashboard). Choose a region near you.
2. Install the [Supabase command line tool](https://supabase.com/docs/guides/local-development/cli/getting-started).
3. In the folder of Pin, run:

```sh
supabase login
supabase link
supabase db push --remote
```

`link` asks which project to use. `db push` creates the tables, the access rules and the functions from `supabase/migrations`.

## 2. Set up email

You cannot skip this. Pin signs people in with a code sent by email. Without your own email service, Supabase:

- sends email only to members of your own Supabase team
- sends at most 2 emails an hour
- does not let new projects on the free plan change the text of its emails, and that text has a link instead of a code

So do these steps in this order:

1. Create an account with an email service. Supabase [lists some](https://supabase.com/docs/guides/auth/auth-smtp#how-to-set-up-a-custom-smtp-server). You need its SMTP host, port, user and password, and an address to send from. Most services ask you to prove that you own the domain of that address.
2. In the dashboard, open **Authentication**, then the SMTP settings. Turn on custom SMTP and enter the details.
3. Open **Authentication**, then **Email Templates**. Paste the content of [`supabase/templates/code.html`](../supabase/templates/code.html) into **both** "Confirm sign up" and "Magic link". Use "Your Pin code" as the subject. The first is sent when someone signs in for the first time, the second every time after that.
4. In **Authentication > Sign In / Providers > Email**, set the expiration of the code to 600 seconds and its length to 6 digits. These are the values that Pin's own configuration uses. The guide's step 3 changes only the database, not these settings.
5. With custom SMTP the limit is 30 emails an hour. Raise it there if you expect more people.

## 3. Copy the address and the public key

In the project settings, find:

- the project URL, such as `https://abcdefgh.supabase.co`
- the **publishable** key, which starts with `sb_publishable_`

The publishable key is meant to be public. The access rules in the database decide what it can do. Never use the secret key (`sb_secret_` or `service_role`) anywhere in Pin. It passes all access rules.

Supabase plans to retire the older `anon` key in early 2027. Pin's settings still have `ANON` in their names. Put the publishable key there. Pin has not been tested with a real key of either kind.

## 4. Put the web app on Vercel

1. Put this repository on GitHub, or another Git host that Vercel supports, and import it in Vercel.
2. Set the **Root Directory** to `apps/web`.
3. In the project settings, set the Node.js version to 24.x.
4. Add two environment variables:

| Name | Value |
|---|---|
| `SUPABASE_URL` | The project URL |
| `SUPABASE_ANON_KEY` | The publishable key |

5. Deploy. Note the address of the web app.

The privacy page of the web app (`/privacy`) does not say who runs it or how to reach them. If other people use your copy, add that to `apps/web/app/privacy/page.tsx`. The law in your country may ask for more.

You can also run the web app on any computer with Node.js 24. Set the same two variables, then run `pnpm --filter @pin/web build` and `pnpm --filter @pin/web start`. Put it behind HTTPS: except on `localhost`, browsers do not let a page work offline or encrypt anything without it.

## 5. Build the extension with your addresses

Create the file `apps/extension/.env`. Git ignores it.

```sh
WXT_SUPABASE_URL=https://abcdefgh.supabase.co
WXT_SUPABASE_ANON_KEY=sb_publishable_...
WXT_WEB_URL=https://your-web-app.example
```

Run `pnpm build` and [load the extension](../README.md#install-from-source) again. These values are fixed when you build, so build again when one changes.

## 6. Check that it works

1. In the extension, open **Settings > Sync**. Enter an address that is **not** in your Supabase team. The email should arrive and hold a code.
2. Sign in and choose a passphrase. Write it down. Nobody can recover it.
3. Pin a page. Open the web app, sign in and enter the passphrase. The pin should be there.
4. In the details of a pin, make a public page. Open its link in a private window.
5. In the dashboard, look at the table `pins`. It should show no titles or addresses.

## Keep the free project awake

Supabase pauses a free project after a week with little activity. The workflow `.github/workflows/keep-alive.yml` sends one request twice a day. To turn it on, add the repository variables `SUPABASE_URL` and `SUPABASE_ANON_KEY` on GitHub (**Settings > Secrets and variables > Actions > Variables**).

This may not be enough. Supabase says that a few requests **each day** are typically needed. If you get a warning email, add more times to the `cron` line in the workflow, or open the project in the dashboard. GitHub also stops scheduled workflows in a public repository after 60 days without activity in it.

A paused project loses nothing. You can resume it in the dashboard for up to a year. Meanwhile pins stay on each device, and sync tries again.

## Limits

An account can hold 10,000 pins, 50 MB and 100 public pages. A deleted pin still counts towards the 10,000, because its row stays to tell other devices about the deletion. So deleting pins makes room in the 50 MB, but not in the 10,000. Only a new account does that. The free database holds 500 MB, so ten full accounts fill it.
