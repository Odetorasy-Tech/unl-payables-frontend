# Uniterm Payables (frontend)

Next.js 16 (App Router). No login yet. Pages are added one at a time;
add each new page to `NAV` in `src/app/layout.tsx`.

## Pages

- `/advices` - Payment Advice Generator. Upload the payables schedule
  (.xlsx), tick what was paid, click **Create advices**. One PDF per vendor
  (and currency), all in one zip. Runs fully in the browser; the Excel file is
  not uploaded anywhere.

## Layout

```
src/app/layout.tsx              header + nav (shared by every page)
src/app/advices/page.tsx        /advices
src/components/AdviceGenerator  the advice tool (client component)
src/lib/parse.ts                reads the schedule (header names, not positions)
src/lib/advice.ts               advice PDF + zip
src/lib/words.ts                amount in words
src/lib/money.ts                number and date formats
public/logo.png                 company logo
```

## Run on your computer

```bash
npm install
npm run dev      # open http://localhost:3000
```

## Put it on Netlify

1. Push this folder to a GitHub repo.
2. On netlify.com: **Add new project** > **Import an existing project** > **GitHub** > pick the repo.
3. Leave the settings as they are (they come from `netlify.toml`) and click **Deploy**.
4. **Project configuration** > **Change project name** > type `uniterm-payables`.

Every push to the main branch deploys again on its own.
