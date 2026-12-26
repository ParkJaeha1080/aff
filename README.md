# AI Hub — Free Multi-Model

Material You-style multi-model chat frontend + Node.js API backend.

## Project contents
- `frontend/`: GitHub Pages static frontend (chat history, search, Markdown/code rendering, themes, model selection, usage display, fallback).
- `backend/`: Node.js API server; provider keys stay on the server.

## Free-only model catalog
This starter supports a conservative free-only catalog for Google Gemini, Groq, OpenRouter free models, and local Ollama models. Other official APIs may have paid-only access or no public free model metadata, so they are not shown as free.

Free API access can still have quotas, rate limits, and changing model availability. Add your own provider API keys as backend environment variables; never put keys in frontend files or commit `.env`.

## Run backend
```bash
cd backend
cp .env.example .env
npm install
npm start
```
Set `CORS_ORIGINS` and `SITE_URL` to the exact GitHub Pages origin. Configure `GEMINI_API_KEY`, `GROQ_API_KEY`, and/or `OPENROUTER_API_KEY` in the backend host environment.

## Run frontend
Serve `frontend/` as a static site and set `API_BASE_URL` in `frontend/config.js` to the deployed backend URL. GitHub Pages workflow is in `.github/workflows/pages.yml`.

## Security before public launch
Add user authentication, per-user quotas, abuse protection, and monitoring before exposing a shared API server. Keep secrets only in backend environment variables.
