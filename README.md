# FindSupervisors

Find PhD supervisors with public signs of active research and funding, then
write a personal sponsorship email. Built for $0/month with free tools.

## Run locally

```bash
npm install
npm run dev
```

Open http://127.0.0.1:3000.

No keys are required to start. To use all features, open `/settings` and add
free keys (OpenAlex, Gemini or Groq, Exa, Jina, Hunter, Mailboxlayer). You can
also copy `.env.example` to `.env.local` and set keys on the server.

Your profile, shortlist, drafts, tracker, and cache stay in this browser.
Use Settings → Data → Export to back them up.

See `PLAN.md` for the full design, limits, and sources.
