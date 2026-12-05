# All-in-One AI Productivity Web App

Developed by **Jaseel**.

A full-stack, installable **PWA** AI chat workbench powered by a **Python FastAPI** backend (**Groq** primary with automatic **Gemini** free-tier fallback and real-time SSE streaming) and a **React (Vite)** dark-mode desktop-style chat frontend.

## Features

- **Installable Desktop/Mobile App (PWA)**: Open in Chrome, Edge, or Safari and click **Install App** (or **Add to Home screen**) to run it in its own standalone window.
- **Unified Production Server**: FastAPI serves both `/api/*` and the built `frontend/dist` PWA from a single service (`Dockerfile` + `render.yaml` ready for free cloud hosting).
- **Multi-Turn Chat & Saved Conversations**: Remembers context across follow-up turns (`messages` history) and saves chats locally across refreshes.
- **Ultra-Fast Streaming Responses**: Uses Groq (`qwen/qwen3.8-27b`, with `openai/gpt-oss-120b` / `openai/gpt-oss-20b`), DeepSeek via TokenRouter (`deepseek/deepseek-v4.1-flash-1017-free`, `deepseek/deepseek-v4.1-flash`, `deepseek/deepseek-v4-flash-0731`), and Gemini models over Server-Sent Events (`/api/generate/stream`) plus a standard JSON endpoint (`/api/generate`).
- **4 Tailored AI Modes**: **General**, **Study**, **Coding**, and **Image** (AI image creation with `1:1`, `16:9`, and `9:16` aspect ratios, full-screen preview, and instant download).

## Deploy Online for Free (Render — Permanent HTTPS Link)

1. Push this project to a GitHub repository (`.gitignore` already excludes `.env`, `.venv/`, and `node_modules/`).
2. Go to [render.com](https://render.com) → **New +** → **Blueprint** (or **Web Service**) and connect your GitHub repo (`render.yaml` configures the free Docker service automatically).
3. When prompted for environment variables, add your `GROQ_API_KEY` (and optional `GEMINI_API_KEY` / `TOKENROUTER_API_KEY`).
4. Once deployed, open the permanent `https://...onrender.com` link on your phone or PC and install the app.

## Local Development

### 1. Backend (`/backend`)

1. Open `backend/.env` and set your free API key:

   ```env
   GROQ_API_KEY=your_groq_key_here
   GEMINI_API_KEY=your_gemini_key_here
   TOKENROUTER_API_KEY=your_tokenrouter_key_here
   ```

2. Start FastAPI:

   ```powershell
   cd backend
   .\.venv\Scripts\uvicorn.exe main:app --reload --host 127.0.0.1 --port 8000
   ```

### 2. Frontend (`/frontend`)

In a second terminal (or build `npm run build` and open `http://127.0.0.1:8000` directly):

```powershell
cd frontend
npm run dev
```

Open `http://localhost:5173` in Chrome or Edge, and click **Install App** to add it as a standalone app.
# AI-productivity-tool
