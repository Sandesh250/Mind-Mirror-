# Deploying MindMirror to Render

End-to-end: push to GitHub, connect to Render, share the permanent URL.
Takes about 5–7 minutes of clicking.

## 0. Prerequisites

- A GitHub account
- A Render account (free — [render.com/register](https://render.com/register))
- Your Anthropic API key (`ANTHROPIC_API_KEY`) — the one in your local `.env`.
  Without it the app still deploys and the LLM agent runs in simulation mode.

The repo already has the two files Render needs: `Dockerfile` and
`render.yaml`. You won't touch them.

## 1. Push the project to GitHub

From the **repo root** (`BMSCE_Hackathon/`, not `mindmirror/`):

```bash
cd C:\Users\dheer\OneDrive\Desktop\BMSCE_Hackathon

git init
git add .
git commit -m "MindMirror · initial import"

# Create an empty repo at github.com/<you>/mindmirror (public or private), then:
git branch -M main
git remote add origin https://github.com/<you>/mindmirror.git
git push -u origin main
```

> **Important:** your `.env` file is already listed in `.gitignore` — your
> API key is not pushed. If you're paranoid, double-check with `git status`
> before the first commit that `.env` is not staged.

## 2. Deploy on Render

1. Go to [render.com/dashboard](https://dashboard.render.com) → **New +** →
   **Blueprint**.
2. Click **Connect GitHub** and authorize Render to see the new repo.
3. Pick your `mindmirror` repo.
4. Render reads `render.yaml`, finds the `mindmirror` service, and shows a
   summary. Click **Apply**.
5. On the first build Render will prompt for any secret-marked env vars.
   Paste your `ANTHROPIC_API_KEY` value when it asks. That's the only secret.
6. Click **Create resources**. Render starts the build — it will build the
   Docker image, install Python and Node deps, build the React bundle, and
   launch uvicorn.

First build takes **3–5 minutes**. You can watch the logs stream live in
the Render dashboard.

## 3. Done — share the URL

Once the service is live (green dot, "Deploy live"), your teammates can
open:

```
https://mindmirror-<random-suffix>.onrender.com
```

- `/` — marketing landing
- `/app` — live analyzer
- `/api/health` — quick health probe

## Notes

- **Render free tier** spins down after 15 minutes of idle traffic. The
  first request after that takes ~30 seconds to cold-boot. Upgrading to the
  $7/mo Starter tier keeps it warm.
- Every new commit on `main` re-deploys automatically (that's what
  `autoDeploy: true` in `render.yaml` does).
- To rotate the API key: **Dashboard → your service → Environment → edit
  `ANTHROPIC_API_KEY`**. Render will redeploy.
- To run it locally the same way it runs on Render:
  ```bash
  docker build -t mindmirror .
  docker run -e ANTHROPIC_API_KEY -p 8000:8000 mindmirror   # passes the key from your shell
  # → http://localhost:8000
  ```
