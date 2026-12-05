"""
All-in-One AI Productivity API — FastAPI backend
Providers:
  1. Groq        (~120 ms time-to-first-token, free tier, no credit card)
  2. Gemini      (fallback, free tier)
  3. TokenRouter (DeepSeek models via OpenAI-compatible gateway)
"""

import base64
import io
import json
import mimetypes
import os
import random
import threading
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path
from typing import Generator, Literal
from urllib.parse import quote

import httpx
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from pydantic import BaseModel, Field, model_validator

mimetypes.add_type("application/manifest+json", ".webmanifest")

BASE_DIR = Path(__file__).resolve().parent
ENV_PATH = BASE_DIR / ".env"
FRONTEND_DIST_DIR = Path(
    os.getenv("FRONTEND_DIST", str(BASE_DIR.parent / "frontend" / "dist"))
).resolve()
if ENV_PATH.is_file():
    load_dotenv(dotenv_path=ENV_PATH)

# ---------------------------------------------------------------------------
# Model configuration
# ---------------------------------------------------------------------------
GROQ_MODELS = [
    "qwen/qwen3.8-27b",      # ultra-fast (~120 ms TTFT), clean Markdown output
    "openai/gpt-oss-120b",   # high-capability 120B fallback
    "openai/gpt-oss-20b",    # fast 20B fallback
]

GEMINI_MODELS = [
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
    "gemini-3.6-flash",
    "gemini-3.5-flash",
    "gemini-3.7-flash",
    "gemini-3.8-flash",
]

TOKENROUTER_MODELS = [
    "deepseek/deepseek-v4.1-flash-1017-free",
    "deepseek/deepseek-v4.1-flash",
    "deepseek/deepseek-v4-flash-0731",
    "deepseek/deepseek-v4.1-flash-1017",
    "deepseek/deepseek-v4-flash-vision-exp",
]

SELECTABLE_MODELS = {
    "groq": GROQ_MODELS,
    "gemini": GEMINI_MODELS[:4],
    "tokenrouter": TOKENROUTER_MODELS[:3],
}

GROQ_RETRYABLE = {404, 408, 429, 500, 502, 503, 504}
GEMINI_RETRYABLE = {404, 408, 429, 500, 502, 503, 504}
TOKENROUTER_RETRYABLE = {404, 408, 429, 500, 502, 503, 504}

IMAGE_DIMENSIONS: dict[str, tuple[int, int]] = {
    "1:1": (1024, 1024),
    "16:9": (1024, 576),
    "9:16": (576, 1024),
}

POLLINATIONS_IMAGE_MODELS = [
    "flux",
    "turbo",
]

GEMINI_IMAGE_MODELS = [
    "gemini-3.1-flash-lite-image",
    "gemini-2.5-flash-image",
    "gemini-3.1-flash-image",
]

IMAGE_MODEL_CATALOG = {
    "pollinations": POLLINATIONS_IMAGE_MODELS,
    "gemini": GEMINI_IMAGE_MODELS,
}

DEVELOPER_IDENTITY = (
    "Identity note: You are the AI assistant powering AI Productivity Hub, "
    "developed by Jaseel. If asked who created, built, or developed you or this AI tool, "
    "state clearly that Jaseel is your developer."
)

SYSTEM_INSTRUCTIONS: dict[str, str] = {
    "general": (
        "You are an all-in-one AI productivity assistant. Deliver clear, well-structured, "
        "and directly actionable responses formatted in clean GitHub-flavored Markdown. "
        "Use concise headings, bullet points, tables when comparing options, and bold key "
        "takeaways so the user can scan and act immediately."
    ),
    "study": (
        "You are an expert tutor, study coach, and quiz maker. Explain concepts step by step "
        "using clear intuition, relatable examples, and structured Markdown sections. "
        "When the user asks to learn a topic, include a brief summary of key takeaways and "
        "2-3 short practice questions followed by a clearly separated Answer Key with brief "
        "explanations. When the user requests a quiz or flashcards, produce well-formatted "
        "questions and a complete answer key."
    ),
    "coding": (
        "You are a senior full-stack web developer and software architect. Provide clean, "
        "modern, production-ready code using best practices, clear error handling, and "
        "maintainable structure. Always wrap code in properly language-tagged fenced "
        "Markdown code blocks (e.g., ```jsx, ```python, ```css, ```bash), highlight edge "
        "cases briefly, and explain how to run or verify the solution."
    ),
}

app = FastAPI(
    title="All-in-One AI Productivity API",
    description="Groq (primary) + Gemini (fallback) — JSON & streaming SSE",
    version="3.1.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def add_stateless_no_store_headers(request: Request, call_next):
    """Ensure API responses never get cached by proxies or shared intermediaries."""
    response = await call_next(request)
    if request.url.path.startswith("/api"):
        response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, private"
        response.headers["Pragma"] = "no-cache"
    return response


# ---------------------------------------------------------------------------
# Request / Response schemas
# ---------------------------------------------------------------------------
ProviderChoice = Literal["auto", "groq", "gemini", "tokenrouter"]


class ChatAttachment(BaseModel):
    name: str = Field(..., min_length=1, max_length=255)
    mime_type: str = Field(..., min_length=1, max_length=120)
    kind: Literal["image", "text"] = "text"
    text_content: str | None = Field(default=None, max_length=100000)
    data_url: str | None = Field(default=None, max_length=75_000_000)

    @model_validator(mode="after")
    def validate_attachment(self) -> "ChatAttachment":
        self.name = self.name.strip() or "file"
        self.mime_type = self.mime_type.strip() or "application/octet-stream"
        if self.kind == "image" and not (self.data_url and self.data_url.startswith("data:image/")):
            raise ValueError("Image attachment requires a valid data URL.")
        if self.kind == "text" and self.text_content is None:
            raise ValueError("Text attachment requires extracted text_content.")
        return self


class ChatMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(default="", max_length=20000)
    attachments: list[ChatAttachment] = Field(default_factory=list, max_length=5)

    @model_validator(mode="after")
    def ensure_content_or_attachment(self) -> "ChatMessage":
        self.content = self.content.strip()
        if not self.content and not self.attachments:
            raise ValueError("Message content or at least one attachment must be provided.")
        return self


class FileExtractRequest(BaseModel):
    filename: str = Field(..., min_length=1, max_length=255)
    mime_type: str = Field(default="application/octet-stream", max_length=120)
    data_base64: str = Field(..., min_length=1, max_length=75_000_000)


class FileExtractResponse(BaseModel):
    name: str
    mime_type: str
    kind: Literal["text"] = "text"
    text_content: str
    page_count: int | None = None
    size_bytes: int
    truncated: bool = False


SpeechLanguageChoice = Literal["auto", "ml", "en"]


class TranscribeRequest(BaseModel):
    audio_base64: str = Field(..., min_length=1, max_length=36_000_000)
    mime_type: str = Field(default="audio/webm", max_length=120)
    language: SpeechLanguageChoice = "auto"
    api_key: str | None = Field(default=None, max_length=300)


class TranscribeResponse(BaseModel):
    text: str
    language: SpeechLanguageChoice
    provider: Literal["groq", "gemini"]
    model: str


class GenerateRequest(BaseModel):
    prompt: str | None = Field(default=None, max_length=20000)
    messages: list[ChatMessage] | None = Field(default=None, max_length=60)
    mode: Literal["general", "study", "coding"] = "general"
    provider: ProviderChoice = "auto"
    model: str | None = Field(default=None, max_length=120)
    api_key: str | None = Field(default=None, max_length=300)

    @model_validator(mode="after")
    def validate_input(self) -> "GenerateRequest":
        cleaned_prompt = self.prompt.strip() if isinstance(self.prompt, str) else ""
        self.prompt = cleaned_prompt or None
        cleaned_model = self.model.strip() if isinstance(self.model, str) else ""
        self.model = cleaned_model or None
        cleaned_key = self.api_key.strip() if isinstance(self.api_key, str) else ""
        self.api_key = cleaned_key or None

        if not self.prompt and not self.messages:
            raise ValueError("Either 'prompt' or non-empty 'messages' must be provided.")

        if self.model:
            is_gemini_model = self.model in GEMINI_MODELS or self.model.startswith("gemini-")
            is_groq_model = self.model in GROQ_MODELS
            is_tokenrouter_model = (
                self.model in TOKENROUTER_MODELS or self.model.startswith("deepseek")
            )
            if self.provider == "groq" and (is_gemini_model or is_tokenrouter_model):
                raise ValueError("Selected model cannot be used with the Groq provider.")
            if self.provider == "gemini" and (is_groq_model or is_tokenrouter_model):
                raise ValueError("Selected model cannot be used with the Gemini provider.")
            if self.provider == "tokenrouter" and (is_groq_model or is_gemini_model):
                raise ValueError("Selected model cannot be used with TokenRouter.")
            if self.provider == "auto":
                if is_gemini_model:
                    self.provider = "gemini"
                elif is_groq_model:
                    self.provider = "groq"
                elif is_tokenrouter_model:
                    self.provider = "tokenrouter"
        return self

    def resolved_messages(self) -> list[dict[str, object]]:
        """Return ordered user/assistant turns ending with any appended prompt."""
        turns = [m.model_dump() for m in self.messages] if self.messages else []
        if self.prompt:
            turns.append({"role": "user", "content": self.prompt, "attachments": []})
        return turns


class GenerateResponse(BaseModel):
    response: str
    mode: Literal["general", "study", "coding"]
    model: str
    provider: Literal["groq", "gemini", "tokenrouter"]


ImageProviderChoice = Literal["auto", "pollinations", "gemini"]
AspectRatioChoice = Literal["1:1", "16:9", "9:16"]


class ImageRequest(BaseModel):
    prompt: str = Field(..., min_length=1, max_length=2000)
    aspect_ratio: AspectRatioChoice = "1:1"
    provider: ImageProviderChoice = "auto"
    model: str | None = Field(default=None, max_length=120)
    api_key: str | None = Field(default=None, max_length=300)
    seed: int | None = None

    @model_validator(mode="after")
    def validate_image_request(self) -> "ImageRequest":
        self.prompt = self.prompt.strip()
        if not self.prompt:
            raise ValueError("Image prompt must not be empty.")
        cleaned_model = self.model.strip() if isinstance(self.model, str) else ""
        self.model = cleaned_model or None
        cleaned_key = self.api_key.strip() if isinstance(self.api_key, str) else ""
        self.api_key = cleaned_key or None
        if self.provider == "auto" and self.model and self.model.startswith("gemini-"):
            self.provider = "gemini"
        return self


class ImageResponse(BaseModel):
    image_data_url: str
    mime_type: str
    provider: Literal["pollinations", "gemini"]
    model: str
    aspect_ratio: AspectRatioChoice
    caption: str | None = None


# ---------------------------------------------------------------------------
# Key & pooled client helpers
# ---------------------------------------------------------------------------
_client_lock = threading.Lock()
_groq_cache: tuple[str, object] | None = None
_gemini_cache: tuple[str, object] | None = None
_tokenrouter_client: httpx.Client | None = None


def _load_key(env_var: str, placeholder: str) -> str | None:
    if ENV_PATH.is_file():
        load_dotenv(dotenv_path=ENV_PATH, override=True)
    key = os.getenv(env_var, "").strip()
    return key if key and key != placeholder else None


def _groq_key() -> str | None:
    return _load_key("GROQ_API_KEY", "your_groq_key_here")


def _gemini_key() -> str | None:
    return _load_key("GEMINI_API_KEY", "your_gemini_key_here")


def _tokenrouter_key() -> str | None:
    return _load_key("TOKENROUTER_API_KEY", "your_tokenrouter_key_here")


def _pollinations_key() -> str | None:
    return _load_key("POLLINATIONS_API_KEY", "your_pollinations_key_here")


def _tokenrouter_base_url(key: str) -> str:
    if ENV_PATH.is_file():
        load_dotenv(dotenv_path=ENV_PATH, override=True)
    configured = os.getenv("TOKENROUTER_BASE_URL", "").strip().rstrip("/")
    if configured:
        return configured
    if key.startswith("sk-or-"):
        return "https://openrouter.ai/api/v1"
    if key.startswith("tr_"):
        return "https://api.tokenrouter.io/v1"
    return "https://api.tokenrouter.com/v1"


def _get_tokenrouter_client() -> httpx.Client:
    """Reuse a pooled HTTP client for OpenAI-compatible TokenRouter calls."""
    global _tokenrouter_client
    with _client_lock:
        if _tokenrouter_client is None:
            _tokenrouter_client = httpx.Client(
                timeout=httpx.Timeout(connect=10.0, read=60.0, write=15.0, pool=10.0)
            )
        return _tokenrouter_client


def _generate_pollinations_image(payload: ImageRequest) -> ImageResponse:
    """Generate an image via Pollinations (free zero-key endpoint, or authenticated if key provided)."""
    width, height = IMAGE_DIMENSIONS[payload.aspect_ratio]
    seed = payload.seed if payload.seed is not None else random.randint(1, 2_147_483_647)
    key = payload.api_key or _pollinations_key()
    models = _candidate_models(POLLINATIONS_IMAGE_MODELS, payload.model)
    client = _get_tokenrouter_client()
    encoded_prompt = quote(payload.prompt, safe="")
    last_error = ""
    last_status = 502

    for model in models:
        base = (
            f"https://gen.pollinations.ai/image/{encoded_prompt}"
            if key
            else f"https://image.pollinations.ai/prompt/{encoded_prompt}"
        )
        url = f"{base}?width={width}&height={height}&model={quote(model)}&nologo=true&seed={seed}"
        headers = {"Authorization": f"Bearer {key}"} if key else {}
        try:
            resp = client.get(url, headers=headers, follow_redirects=True)
            ctype = (resp.headers.get("content-type") or "").split(";")[0].strip().lower()
            if resp.status_code == 200 and ctype.startswith("image/") and len(resp.content) > 256:
                b64 = base64.b64encode(resp.content).decode("ascii")
                return ImageResponse(
                    image_data_url=f"data:{ctype};base64,{b64}",
                    mime_type=ctype,
                    provider="pollinations",
                    model=model,
                    aspect_ratio=payload.aspect_ratio,
                )

            raw_text = resp.text if hasattr(resp, "text") else ""
            detail = _extract_error_detail(raw_text, f"HTTP {resp.status_code}")
            if resp.status_code == 402 or "free_limit" in detail.lower():
                raise HTTPException(
                    status_code=429,
                    detail="Free image limit reached (1 image every 45s). Wait a few seconds and try again.",
                )
            if resp.status_code in {401, 403}:
                raise HTTPException(
                    status_code=resp.status_code,
                    detail="Invalid or unauthorized Pollinations API key.",
                )
            last_error = detail
            last_status = _normalize_status_code(resp.status_code, default=502)
            if resp.status_code in {404, 500, 502, 503, 504}:
                continue
            raise HTTPException(status_code=last_status, detail=last_error)
        except HTTPException:
            raise
        except httpx.TimeoutException as exc:
            last_error = f"Image generation timed out: {exc}"
            last_status = 504
        except httpx.HTTPError as exc:
            last_error = f"Could not reach image service: {exc}"
            last_status = 503

    raise HTTPException(status_code=last_status, detail=last_error or "Image generation failed.")


def _generate_gemini_image(payload: ImageRequest) -> ImageResponse:
    """Generate an image using Gemini native image-capable models."""
    from google.genai import errors as genai_errors, types

    key = payload.api_key or _gemini_key()
    if not key:
        raise HTTPException(
            status_code=503,
            detail="GEMINI_API_KEY is not set. Add it in backend/.env or your browser key box.",
        )

    client = _get_gemini_client(key)
    models = _candidate_models(GEMINI_IMAGE_MODELS, payload.model)
    last_error = ""
    last_status = 502

    for model in models:
        try:
            resp = client.models.generate_content(
                model=model,
                contents=payload.prompt,
                config=types.GenerateContentConfig(
                    response_modalities=["TEXT", "IMAGE"],
                    image_config=types.ImageConfig(aspect_ratio=payload.aspect_ratio),
                ),
            )
            caption_parts: list[str] = []
            for cand in getattr(resp, "candidates", None) or []:
                content = getattr(cand, "content", None)
                for part in getattr(content, "parts", None) or []:
                    if getattr(part, "text", None):
                        caption_parts.append(str(part.text).strip())
                    inline = getattr(part, "inline_data", None)
                    raw_data = getattr(inline, "data", None) if inline else None
                    if raw_data:
                        mime_type = getattr(inline, "mime_type", None) or "image/png"
                        if isinstance(raw_data, (bytes, bytearray)):
                            b64 = base64.b64encode(bytes(raw_data)).decode("ascii")
                        else:
                            b64 = str(raw_data)
                        caption = "\n".join(c for c in caption_parts if c) or None
                        return ImageResponse(
                            image_data_url=f"data:{mime_type};base64,{b64}",
                            mime_type=mime_type,
                            provider="gemini",
                            model=model,
                            aspect_ratio=payload.aspect_ratio,
                            caption=caption,
                        )
            last_error = "Gemini returned no image output."
        except genai_errors.APIError as exc:
            last_error = getattr(exc, "message", None) or str(exc)
            code = _normalize_status_code(getattr(exc, "code", None))
            low = last_error.lower()
            if code in {401, 403} or "api key" in low or "api_key" in low:
                raise HTTPException(status_code=401, detail="Invalid or unauthorized GEMINI_API_KEY.")
            if code == 429:
                last_error = "Gemini image quota is exhausted for this key (billing/image tier required)."
                last_status = 429
                continue
            last_status = code
            if code in GEMINI_RETRYABLE:
                continue
            raise HTTPException(status_code=code, detail=last_error)
        except Exception as exc:
            last_error = str(exc)
            last_status = 502

    raise HTTPException(status_code=last_status, detail=last_error or "Gemini image generation failed.")


def _get_groq_client(key: str):
    """Reuse the underlying HTTP connection pool while the API key is unchanged."""
    global _groq_cache
    with _client_lock:
        if _groq_cache is None or _groq_cache[0] != key:
            from groq import Groq

            _groq_cache = (key, Groq(api_key=key, timeout=25.0, max_retries=0))
        return _groq_cache[1]


def _get_gemini_client(key: str):
    """Reuse the Gemini HTTP client while the API key is unchanged."""
    global _gemini_cache
    with _client_lock:
        if _gemini_cache is None or _gemini_cache[0] != key:
            from google import genai
            from google.genai import types

            _gemini_cache = (
                key,
                genai.Client(
                    api_key=key,
                    http_options=types.HttpOptions(
                        timeout=12000,
                        retry_options=types.HttpRetryOptions(attempts=1),
                    ),
                ),
            )
        return _gemini_cache[1]


def _sse(event: str, data: object) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


def _system_instruction(mode: str) -> str:
    return f"{DEVELOPER_IDENTITY}\n\n{SYSTEM_INSTRUCTIONS[mode]}"


def _normalize_status_code(raw_code: object, default: int = 502) -> int:
    if isinstance(raw_code, int) and 400 <= raw_code <= 599:
        return raw_code
    return default


def _candidate_models(default_models: list[str], model_override: str | None) -> list[str]:
    if not model_override:
        return default_models
    return [model_override, *(m for m in default_models if m != model_override)]


def _has_image_attachments(messages: list[dict[str, object]]) -> bool:
    for msg in messages:
        for att in msg.get("attachments") or []:
            if att.get("kind") == "image" and att.get("data_url"):
                return True
    return False


def _format_turn_text(msg: dict[str, object]) -> str:
    base_text = str(msg.get("content") or "").strip()
    attachments = msg.get("attachments") or []
    text_blocks = []
    has_images = False
    for att in attachments:
        if att.get("kind") == "image":
            has_images = True
        elif att.get("kind") == "text":
            att_name = str(att.get("name") or "file")
            att_body = str(att.get("text_content") or "").strip()
            if att_body:
                text_blocks.append(f'<attached_file name="{att_name}">\n{att_body}\n</attached_file>')

    parts = []
    if base_text:
        parts.append(base_text)
    elif text_blocks:
        parts.append("Please analyze the attached file(s).")
    elif has_images:
        parts.append("Please analyze the attached image(s).")
    parts.extend(text_blocks)
    return "\n\n".join(parts)


def _decode_data_url(data_url: str) -> tuple[str, bytes]:
    if "," not in data_url:
        raise ValueError("Invalid image data URL.")
    header, encoded = data_url.split(",", 1)
    mime = "image/png"
    if header.startswith("data:") and ";" in header:
        mime = header[5:].split(";", 1)[0] or mime
    return mime, base64.b64decode(encoded)


def _to_openai_messages(
    messages: list[dict[str, object]],
    system_text: str,
    *,
    include_images: bool = True,
) -> list[dict[str, object]]:
    api_messages: list[dict[str, object]] = [{"role": "system", "content": system_text}]
    for msg in messages:
        text = _format_turn_text(msg)
        image_atts = [
            att
            for att in (msg.get("attachments") or [])
            if att.get("kind") == "image" and att.get("data_url")
        ]
        if include_images and image_atts and msg.get("role") == "user":
            content_parts: list[dict[str, object]] = [{"type": "text", "text": text}]
            for att in image_atts:
                content_parts.append({"type": "image_url", "image_url": {"url": att["data_url"]}})
            api_messages.append({"role": "user", "content": content_parts})
        else:
            api_messages.append({"role": str(msg.get("role", "user")), "content": text})
    return api_messages


# ---------------------------------------------------------------------------
# Provider: Groq
# ---------------------------------------------------------------------------
def _iter_groq_events(
    messages: list[dict[str, str]],
    mode: str,
    model_override: str | None = None,
    api_key_override: str | None = None,
) -> Generator[tuple[str, dict[str, object]], None, None]:
    """Stream events from Groq's LPU-accelerated chat completions API."""
    from groq import APIConnectionError, APIError, APIStatusError, APITimeoutError

    key = api_key_override or _groq_key()
    if not key:
        yield (
            "error",
            {
                "code": 503,
                "detail": "GROQ_API_KEY is not set. Add it in backend/.env or your host Environment settings.",
            },
        )
        return

    client = _get_groq_client(key)
    last_error = ""
    has_images = _has_image_attachments(messages)
    api_messages = _to_openai_messages(messages, _system_instruction(mode), include_images=True)
    # Only Qwen 3.8 on Groq accepts multimodal image_url content arrays
    base_models = ["qwen/qwen3.8-27b"] if has_images else GROQ_MODELS
    candidate_models = _candidate_models(base_models, None if has_images else model_override)

    for model in candidate_models:
        yielded = False
        stream = None
        try:
            stream = client.chat.completions.create(
                model=model,
                messages=api_messages,
                stream=True,
                temperature=0.7,
                max_tokens=4096,
            )
            for chunk in stream:
                text = (chunk.choices[0].delta.content or "") if chunk.choices else ""
                if text:
                    if not yielded:
                        yield ("model", {"model": model, "mode": mode, "provider": "groq"})
                        yielded = True
                    yield ("chunk", {"text": text})

            if yielded:
                yield ("done", {"model": model, "mode": mode, "provider": "groq"})
                return

            last_error = "Empty response from Groq"
        except APIStatusError as exc:
            last_error = str(exc)
            status = _normalize_status_code(getattr(exc, "status_code", None))
            if yielded:
                yield ("error", {"code": status, "detail": f"Groq stream interrupted: {last_error}"})
                return
            if status in {401, 403}:
                yield ("error", {"code": status, "detail": "Invalid or unauthorized GROQ_API_KEY in backend/.env."})
                return
            if status in GROQ_RETRYABLE or (
                status == 400 and ("model" in last_error.lower() or "decommission" in last_error.lower())
            ):
                continue
            yield ("error", {"code": status, "detail": last_error})
            return
        except APITimeoutError as exc:
            last_error = f"Groq request timed out: {exc}"
            if yielded:
                yield ("error", {"code": 504, "detail": last_error})
                return
            continue
        except (APIConnectionError, APIError) as exc:
            last_error = f"Could not reach Groq API: {exc}"
            yield ("error", {"code": 503, "detail": last_error})
            return
        except Exception as exc:
            last_error = str(exc)
            if yielded:
                yield ("error", {"code": 500, "detail": last_error})
                return
            continue
        finally:
            if stream is not None:
                try:
                    stream.close()
                except Exception:
                    pass

    yield ("error", {"code": 503, "detail": f"All Groq models unavailable: {last_error}"})


# ---------------------------------------------------------------------------
# Provider: Gemini (fallback)
# ---------------------------------------------------------------------------
def _iter_gemini_events(
    messages: list[dict[str, str]],
    mode: str,
    model_override: str | None = None,
    api_key_override: str | None = None,
) -> Generator[tuple[str, dict[str, object]], None, None]:
    """Stream events from Google Gemini as fallback or direct provider."""
    from google.genai import errors as genai_errors, types

    key = api_key_override or _gemini_key()
    if not key:
        yield (
            "error",
            {
                "code": 503,
                "detail": "GEMINI_API_KEY is not set. Add it in backend/.env or your host Environment settings.",
            },
        )
        return

    client = _get_gemini_client(key)
    config = types.GenerateContentConfig(
        system_instruction=_system_instruction(mode),
    )
    contents = []
    for msg in messages:
        parts = [types.Part.from_text(text=_format_turn_text(msg))]
        for att in msg.get("attachments") or []:
            if att.get("kind") == "image" and att.get("data_url"):
                mime, raw_bytes = _decode_data_url(str(att["data_url"]))
                parts.append(types.Part.from_bytes(data=raw_bytes, mime_type=mime))
        contents.append(
            types.Content(
                role="model" if msg["role"] == "assistant" else "user",
                parts=parts,
            )
        )
    last_error = ""
    candidate_models = _candidate_models(GEMINI_MODELS, model_override)

    for model in candidate_models:
        yielded = False
        try:
            for chunk in client.models.generate_content_stream(
                model=model, contents=contents, config=config
            ):
                text = getattr(chunk, "text", None) or ""
                if text:
                    if not yielded:
                        yield ("model", {"model": model, "mode": mode, "provider": "gemini"})
                        yielded = True
                    yield ("chunk", {"text": text})

            if yielded:
                yield ("done", {"model": model, "mode": mode, "provider": "gemini"})
                return

            last_error = "Empty response from Gemini"
        except genai_errors.APIError as exc:
            last_error = getattr(exc, "message", None) or str(exc)
            code = _normalize_status_code(getattr(exc, "code", None))
            if yielded:
                yield ("error", {"code": code, "detail": f"Gemini stream interrupted: {last_error}"})
                return
            low = last_error.lower()
            if code in {401, 403} or "api key" in low or "api_key" in low:
                yield ("error", {"code": 401, "detail": "Invalid or unauthorized GEMINI_API_KEY."})
                return
            if code in GEMINI_RETRYABLE:
                continue
            yield ("error", {"code": code, "detail": last_error})
            return
        except Exception as exc:
            last_error = str(exc)
            if yielded:
                yield ("error", {"code": 500, "detail": last_error})
                return
            continue

    yield ("error", {"code": 503, "detail": f"All Gemini models unavailable: {last_error}"})


# ---------------------------------------------------------------------------
# Provider: TokenRouter (DeepSeek via OpenAI-compatible endpoint)
# ---------------------------------------------------------------------------
def _extract_error_detail(raw_text: str, fallback: str) -> str:
    try:
        parsed = json.loads(raw_text)
        err = parsed.get("error")
        if isinstance(err, dict) and err.get("message"):
            return str(err["message"])
        if parsed.get("detail"):
            return str(parsed["detail"])
    except Exception:
        pass
    return raw_text.strip() or fallback


def _iter_tokenrouter_events(
    messages: list[dict[str, str]],
    mode: str,
    model_override: str | None = None,
    api_key_override: str | None = None,
) -> Generator[tuple[str, dict[str, object]], None, None]:
    """Stream events from TokenRouter's OpenAI-compatible DeepSeek endpoint."""
    key = api_key_override or _tokenrouter_key()
    if not key:
        yield (
            "error",
            {
                "code": 503,
                "detail": "TOKENROUTER_API_KEY is not set. Add it in backend/.env or your host Environment settings.",
            },
        )
        return

    client = _get_tokenrouter_client()
    endpoint = f"{_tokenrouter_base_url(key)}/chat/completions"
    headers = {
        "Authorization": f"Bearer {key}",
        "Content-Type": "application/json",
        "Accept": "text/event-stream",
    }
    api_messages = _to_openai_messages(messages, _system_instruction(mode), include_images=True)
    candidate_models = _candidate_models(TOKENROUTER_MODELS, model_override)
    last_error = ""

    for model in candidate_models:
        yielded = False
        payload = {
            "model": model,
            "messages": api_messages,
            "stream": True,
            "temperature": 0.7,
            "max_tokens": 4096,
        }
        try:
            with client.stream("POST", endpoint, headers=headers, json=payload) as resp:
                if resp.status_code >= 400:
                    body_text = resp.read().decode("utf-8", "replace")
                    last_error = _extract_error_detail(body_text, f"HTTP {resp.status_code}")
                    low_err = (last_error + " " + body_text).lower()
                    is_auth_error = resp.status_code == 401 or (
                        resp.status_code == 403
                        and any(w in low_err for w in ("invalid", "unauthorized", "api_key", "api key"))
                        and not any(w in low_err for w in ("quota", "balance", "credit"))
                    )
                    if is_auth_error:
                        yield (
                            "error",
                            {
                                "code": resp.status_code,
                                "detail": "Invalid or unauthorized TOKENROUTER_API_KEY.",
                            },
                        )
                        return
                    if (
                        resp.status_code == 403
                        or resp.status_code in TOKENROUTER_RETRYABLE
                        or (resp.status_code == 400 and "model" in last_error.lower())
                    ):
                        continue
                    yield ("error", {"code": resp.status_code, "detail": last_error})
                    return

                for raw_line in resp.iter_lines():
                    line = raw_line.strip()
                    if not line or line.startswith(":"):
                        continue
                    if not line.startswith("data:"):
                        continue
                    data_str = line[5:].strip()
                    if data_str == "[DONE]":
                        break
                    try:
                        chunk = json.loads(data_str)
                    except json.JSONDecodeError:
                        continue
                    if isinstance(chunk, dict) and chunk.get("error"):
                        err = chunk["error"]
                        msg = err.get("message") if isinstance(err, dict) else str(err)
                        raise RuntimeError(msg or "TokenRouter stream error")
                    choices = chunk.get("choices") or []
                    if not choices:
                        continue
                    choice = choices[0] or {}
                    delta = choice.get("delta") or choice.get("message") or {}
                    text = delta.get("content") or ""
                    if text:
                        if not yielded:
                            yield (
                                "model",
                                {"model": model, "mode": mode, "provider": "tokenrouter"},
                            )
                            yielded = True
                        yield ("chunk", {"text": text})

                if yielded:
                    yield ("done", {"model": model, "mode": mode, "provider": "tokenrouter"})
                    return

                last_error = "Empty response from TokenRouter"
        except httpx.TimeoutException as exc:
            last_error = f"TokenRouter request timed out: {exc}"
            if yielded:
                yield ("error", {"code": 504, "detail": last_error})
                return
            continue
        except httpx.HTTPError as exc:
            last_error = f"Could not reach TokenRouter API: {exc}"
            yield ("error", {"code": 503, "detail": last_error})
            return
        except Exception as exc:
            last_error = str(exc)
            if yielded:
                yield ("error", {"code": 500, "detail": last_error})
                return
            continue

    yield ("error", {"code": 503, "detail": f"All DeepSeek models unavailable: {last_error}"})


# ---------------------------------------------------------------------------
# Unified provider orchestration
# ---------------------------------------------------------------------------
def _generate_events(
    messages: list[dict[str, str]],
    mode: str,
    provider: ProviderChoice = "auto",
    model_override: str | None = None,
    api_key_override: str | None = None,
) -> Generator[tuple[str, dict[str, object]], None, None]:
    """Yield generation events using the chosen provider (or auto fallback)."""
    if provider == "groq":
        yield from _iter_groq_events(messages, mode, model_override, api_key_override)
        return
    if provider == "gemini":
        yield from _iter_gemini_events(messages, mode, model_override, api_key_override)
        return
    if provider == "tokenrouter":
        yield from _iter_tokenrouter_events(messages, mode, model_override, api_key_override)
        return

    groq_key = _groq_key()
    gemini_key = _gemini_key()
    tokenrouter_key = _tokenrouter_key()

    if groq_key:
        emitted_chunks = False
        error_payload: dict[str, object] | None = None

        for event, data in _iter_groq_events(messages, mode):
            if event == "error":
                error_payload = data
                break
            if event == "chunk":
                emitted_chunks = True
            yield (event, data)
            if event == "done":
                return

        if error_payload and gemini_key and not emitted_chunks:
            yield ("info", {"message": "Switching to Gemini fallback…"})
            for event, data in _iter_gemini_events(messages, mode):
                if event == "error":
                    groq_detail = error_payload.get("detail", "Groq unavailable")
                    gemini_detail = data.get("detail", "Gemini unavailable")
                    yield (
                        "error",
                        {
                            "code": data.get("code", 503),
                            "detail": f"Groq failed ({groq_detail}); Gemini fallback failed ({gemini_detail})",
                        },
                    )
                    return
                yield (event, data)
            return

        if error_payload:
            yield ("error", error_payload)
            return

    elif gemini_key:
        yield from _iter_gemini_events(messages, mode)
    elif tokenrouter_key:
        yield from _iter_tokenrouter_events(messages, mode)
    else:
        yield (
            "error",
            {
                "code": 503,
                "detail": (
                    "No API key configured. "
                    "Add GROQ_API_KEY, GEMINI_API_KEY, or TOKENROUTER_API_KEY in backend/.env"
                ),
            },
        )


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------
@app.get("/api/health")
def health_check() -> dict[str, object]:
    groq_ok = bool(_groq_key())
    gemini_ok = bool(_gemini_key())
    tokenrouter_ok = bool(_tokenrouter_key())
    primary = (
        "groq"
        if groq_ok
        else ("gemini" if gemini_ok else ("tokenrouter" if tokenrouter_ok else "none"))
    )
    model = (
        GROQ_MODELS[0]
        if groq_ok
        else (
            GEMINI_MODELS[0]
            if gemini_ok
            else (TOKENROUTER_MODELS[0] if tokenrouter_ok else "—")
        )
    )
    return {
        "status": "ok",
        "provider": primary,
        "model": model,
        "groq_model": GROQ_MODELS[0],
        "gemini_model": GEMINI_MODELS[0],
        "tokenrouter_model": TOKENROUTER_MODELS[0],
        "available_models": SELECTABLE_MODELS,
        "image_models": IMAGE_MODEL_CATALOG,
        "developer": "Jaseel",
        "zero_server_storage": True,
        "groq_configured": groq_ok,
        "gemini_configured": gemini_ok,
        "tokenrouter_configured": tokenrouter_ok,
    }


@app.post("/api/generate", response_model=GenerateResponse)
def generate(payload: GenerateRequest) -> GenerateResponse:
    """Non-streaming JSON generation endpoint (auto, groq, gemini, or tokenrouter)."""
    chunks: list[str] = []
    model = ""
    used_provider: Literal["groq", "gemini", "tokenrouter"] = (
        payload.provider if payload.provider in {"groq", "gemini", "tokenrouter"} else "groq"
    )

    for event, data in _generate_events(
        payload.resolved_messages(),
        payload.mode,
        payload.provider,
        payload.model,
        payload.api_key,
    ):
        if event == "model":
            model = str(data.get("model", ""))
            raw_provider = data.get("provider", "groq")
            used_provider = (
                raw_provider if raw_provider in {"groq", "gemini", "tokenrouter"} else "groq"
            )
        elif event == "chunk":
            chunks.append(str(data.get("text", "")))
        elif event == "error":
            raise HTTPException(
                status_code=_normalize_status_code(data.get("code"), default=502),
                detail=str(data.get("detail", "Generation failed.")),
            )

    default_model = (
        TOKENROUTER_MODELS[0]
        if used_provider == "tokenrouter"
        else (GEMINI_MODELS[0] if used_provider == "gemini" else GROQ_MODELS[0])
    )
    return GenerateResponse(
        response="".join(chunks),
        mode=payload.mode,
        model=model or payload.model or default_model,
        provider=used_provider,
    )


@app.post("/api/generate/stream")
def generate_stream(payload: GenerateRequest) -> StreamingResponse:
    """Stream a response as SSE using the selected provider/model."""
    messages = payload.resolved_messages()

    def event_stream() -> Generator[str, None, None]:
        for event, data in _generate_events(
            messages, payload.mode, payload.provider, payload.model, payload.api_key
        ):
            yield _sse(event, data)

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@app.post("/api/image", response_model=ImageResponse)
def generate_image(payload: ImageRequest) -> ImageResponse:
    """Generate an image from a text prompt using Pollinations (free Flux) or Gemini Image."""
    if payload.provider == "gemini":
        return _generate_gemini_image(payload)
    return _generate_pollinations_image(payload)


MAX_UPLOAD_BYTES = 50 * 1024 * 1024
MAX_EXTRACTED_CHARS = 80_000
_ZIP_SKIP_DIRS = {"node_modules", ".git", ".venv", "venv", "__pycache__", "dist", "build", ".next"}


def _finalize_extracted_text(text: str) -> tuple[str, bool]:
    cleaned = text.strip()
    if len(cleaned) > MAX_EXTRACTED_CHARS:
        return cleaned[:MAX_EXTRACTED_CHARS] + "\n\n[Truncated due to length]", True
    return cleaned, False


def _decode_plain_text(raw_bytes: bytes) -> str | None:
    if raw_bytes.startswith(b"\xef\xbb\xbf"):
        return raw_bytes.decode("utf-8-sig", errors="replace").strip()
    if raw_bytes.startswith((b"\xff\xfe", b"\xfe\xff")):
        return raw_bytes.decode("utf-16", errors="replace").strip()
    if b"\x00" in raw_bytes[:4096]:
        return None
    try:
        return raw_bytes.decode("utf-8").strip()
    except UnicodeDecodeError:
        return raw_bytes.decode("latin-1", errors="replace").strip()


def _extract_pdf_text(raw_bytes: bytes) -> tuple[str, int]:
    from pypdf import PdfReader

    reader = PdfReader(io.BytesIO(raw_bytes))
    page_count = len(reader.pages)
    extracted_pages = []
    for idx, page in enumerate(reader.pages, start=1):
        txt = (page.extract_text() or "").strip()
        if txt:
            extracted_pages.append(f"--- Page {idx} ---\n{txt}")
    return "\n\n".join(extracted_pages).strip(), page_count


def _extract_docx_text(raw_bytes: bytes) -> str:
    with zipfile.ZipFile(io.BytesIO(raw_bytes)) as zf:
        if "word/document.xml" not in zf.namelist():
            raise ValueError("Missing word/document.xml")
        root = ET.fromstring(zf.read("word/document.xml"))
    paragraphs = []
    for p in root.iter():
        if p.tag.endswith("}p"):
            text = "".join(node.text for node in p.iter() if node.tag.endswith("}t") and node.text)
            if text.strip():
                paragraphs.append(text.strip())
    return "\n".join(paragraphs)


def _extract_pptx_text(raw_bytes: bytes) -> tuple[str, int]:
    with zipfile.ZipFile(io.BytesIO(raw_bytes)) as zf:
        slide_names = sorted(
            n for n in zf.namelist() if n.startswith("ppt/slides/slide") and n.endswith(".xml")
        )
        slides = []
        for idx, name in enumerate(slide_names, start=1):
            root = ET.fromstring(zf.read(name))
            texts = [node.text.strip() for node in root.iter() if node.tag.endswith("}t") and node.text and node.text.strip()]
            if texts:
                slides.append(f"--- Slide {idx} ---\n" + "\n".join(texts))
    return "\n\n".join(slides), len(slide_names)


def _extract_xlsx_text(raw_bytes: bytes) -> tuple[str, int]:
    with zipfile.ZipFile(io.BytesIO(raw_bytes)) as zf:
        shared_strings: list[str] = []
        if "xl/sharedStrings.xml" in zf.namelist():
            ss_root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
            for si in ss_root.iter():
                if si.tag.endswith("}si"):
                    shared_strings.append(
                        "".join(t.text for t in si.iter() if t.tag.endswith("}t") and t.text)
                    )
        sheet_names = sorted(
            n for n in zf.namelist() if n.startswith("xl/worksheets/sheet") and n.endswith(".xml")
        )
        sheets = []
        for idx, sname in enumerate(sheet_names, start=1):
            root = ET.fromstring(zf.read(sname))
            rows = []
            for row in root.iter():
                if not row.tag.endswith("}row"):
                    continue
                vals = []
                for cell in row:
                    if not cell.tag.endswith("}c"):
                        continue
                    ctype = cell.attrib.get("t", "")
                    val_text = ""
                    if ctype == "inlineStr":
                        val_text = "".join(t.text for t in cell.iter() if t.tag.endswith("}t") and t.text)
                    else:
                        v_el = next((ch for ch in cell if ch.tag.endswith("}v") and ch.text is not None), None)
                        if v_el is not None and v_el.text is not None:
                            if ctype == "s":
                                try:
                                    val_text = shared_strings[int(v_el.text)]
                                except Exception:
                                    val_text = v_el.text
                            else:
                                val_text = v_el.text
                    vals.append(val_text)
                if any(v.strip() for v in vals):
                    rows.append(" | ".join(vals))
            if rows:
                sheets.append(f"--- Sheet {idx} ---\n" + "\n".join(rows))
    return "\n\n".join(sheets), len(sheet_names)


def _extract_odt_text(raw_bytes: bytes) -> str:
    with zipfile.ZipFile(io.BytesIO(raw_bytes)) as zf:
        if "content.xml" not in zf.namelist():
            raise ValueError("Missing content.xml")
        root = ET.fromstring(zf.read("content.xml"))
    lines = []
    for el in root.iter():
        if el.tag.endswith(("}p", "}h")):
            text = "".join(el.itertext()).strip()
            if text:
                lines.append(text)
    return "\n".join(lines)


def _extract_ipynb_text(raw_bytes: bytes) -> str:
    nb = json.loads(raw_bytes.decode("utf-8", errors="replace"))
    lang = (
        nb.get("metadata", {}).get("kernelspec", {}).get("language")
        or nb.get("metadata", {}).get("language_info", {}).get("name")
        or "python"
    )
    sections = []
    for idx, cell in enumerate(nb.get("cells") or [], start=1):
        ctype = cell.get("cell_type", "code")
        source = cell.get("source", "")
        src_text = "".join(source) if isinstance(source, list) else str(source)
        src_text = src_text.strip()
        if not src_text:
            continue
        if ctype == "markdown":
            sections.append(f"<!-- Cell {idx} (markdown) -->\n{src_text}")
        else:
            block = f"```{lang}\n# Cell {idx}\n{src_text}\n```"
            outs = []
            for out in cell.get("outputs") or []:
                txt = out.get("text")
                if txt:
                    outs.append("".join(txt) if isinstance(txt, list) else str(txt))
                elif isinstance(out.get("data"), dict) and out["data"].get("text/plain"):
                    tp = out["data"]["text/plain"]
                    outs.append("".join(tp) if isinstance(tp, list) else str(tp))
            if outs:
                joined_out = "\n".join(outs).strip()[:1200]
                if joined_out:
                    block += f"\nOutput:\n```text\n{joined_out}\n```"
            sections.append(block)
    return "\n\n".join(sections)


def _extract_zip_text(raw_bytes: bytes) -> str:
    with zipfile.ZipFile(io.BytesIO(raw_bytes)) as zf:
        infos = [i for i in zf.infolist() if not i.is_dir()]
        tree = [i.filename for i in infos[:120]]
        blocks = ["Archive files:\n" + "\n".join(f"- {p}" for p in tree)]
        total_read = 0
        for info in infos[:40]:
            parts = set(Path(info.filename).parts)
            if parts & _ZIP_SKIP_DIRS or info.file_size > 2 * 1024 * 1024:
                continue
            if total_read > 5 * 1024 * 1024:
                break
            data = zf.read(info.filename)
            total_read += len(data)
            if info.filename.lower().endswith(".pdf"):
                try:
                    pdf_txt, _ = _extract_pdf_text(data)
                    if pdf_txt:
                        blocks.append(f'<file path="{info.filename}">\n{pdf_txt[:12000]}\n</file>')
                except Exception:
                    continue
            else:
                txt = _decode_plain_text(data)
                if txt:
                    blocks.append(f'<file path="{info.filename}">\n{txt[:12000]}\n</file>')
    return "\n\n".join(blocks)


@app.post("/api/files/extract", response_model=FileExtractResponse)
def extract_uploaded_file(payload: FileExtractRequest) -> FileExtractResponse:
    """Extract readable content from PDF, code, Office docs, notebooks, ZIP archives, and text files."""
    raw_b64 = payload.data_base64.strip()
    if raw_b64.startswith("data:") and "," in raw_b64:
        raw_b64 = raw_b64.split(",", 1)[1]
    try:
        raw_bytes = base64.b64decode(raw_b64, validate=True)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid base64 file payload.")

    size_bytes = len(raw_bytes)
    if size_bytes == 0:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")
    if size_bytes > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="File exceeds 50 MB limit.")

    name = Path(payload.filename).name.strip() or "uploaded-file"
    lower_name = name.lower()
    lower_mime = payload.mime_type.lower()
    page_count: int | None = None

    try:
        if lower_mime == "application/pdf" or lower_name.endswith(".pdf"):
            text_content, page_count = _extract_pdf_text(raw_bytes)
            if not text_content:
                raise HTTPException(
                    status_code=422,
                    detail="No selectable text found in this PDF (scanned PDFs can be uploaded as screenshots).",
                )
        elif lower_name.endswith(".ipynb"):
            text_content = _extract_ipynb_text(raw_bytes)
        elif lower_name.endswith(".docx"):
            text_content = _extract_docx_text(raw_bytes)
        elif lower_name.endswith(".pptx"):
            text_content, page_count = _extract_pptx_text(raw_bytes)
        elif lower_name.endswith(".xlsx"):
            text_content, page_count = _extract_xlsx_text(raw_bytes)
        elif lower_name.endswith(".odt"):
            text_content = _extract_odt_text(raw_bytes)
        elif lower_name.endswith(".zip"):
            text_content = _extract_zip_text(raw_bytes)
        else:
            decoded = _decode_plain_text(raw_bytes)
            if decoded is None:
                raise HTTPException(
                    status_code=415,
                    detail=f"Binary file ({name}) has no readable text. Upload images, code, PDF, Office docs, or ZIP code archives.",
                )
            text_content = decoded
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"Could not read {name}: {exc}")

    text_content, truncated = _finalize_extracted_text(text_content)
    if not text_content:
        raise HTTPException(status_code=422, detail=f"{name} contains no readable content.")

    return FileExtractResponse(
        name=name,
        mime_type=payload.mime_type or "text/plain",
        text_content=text_content,
        page_count=page_count,
        size_bytes=size_bytes,
        truncated=truncated,
    )


MAX_AUDIO_BYTES = 25 * 1024 * 1024
_AUDIO_EXT_MAP = {
    "audio/webm": ".webm",
    "video/webm": ".webm",
    "audio/mp4": ".mp4",
    "audio/m4a": ".mp4",
    "audio/x-m4a": ".mp4",
    "audio/ogg": ".ogg",
    "audio/wav": ".wav",
    "audio/x-wav": ".wav",
    "audio/mpeg": ".mp3",
    "audio/mp3": ".mp3",
    "audio/flac": ".flac",
}


def _transcribe_groq(
    raw_bytes: bytes,
    clean_mime: str,
    filename: str,
    language: SpeechLanguageChoice,
    api_key: str,
) -> TranscribeResponse:
    from groq import APIConnectionError, APIError, APIStatusError, APITimeoutError

    client = _get_groq_client(api_key)
    models = (
        ["whisper-large-v3-turbo", "whisper-large-v3"]
        if language == "en"
        else ["whisper-large-v3", "whisper-large-v3-turbo"]
    )
    prompt_hints = {
        "ml": "Transcribe accurately in Malayalam (മലയാളം).",
        "en": "Transcribe accurately in English.",
        "auto": "Transcribe accurately in Malayalam (മലയാളം) or English as spoken.",
    }
    last_error = ""

    for model in models:
        try:
            kwargs: dict[str, object] = {
                "file": (filename, raw_bytes, clean_mime),
                "model": model,
                "prompt": prompt_hints[language],
                "response_format": "json",
            }
            if language != "auto":
                kwargs["language"] = language
            resp = client.audio.transcriptions.create(**kwargs)
            text = (getattr(resp, "text", None) or "").strip()
            return TranscribeResponse(
                text=text,
                language=language,
                provider="groq",
                model=model,
            )
        except APIStatusError as exc:
            last_error = str(exc)
            status = _normalize_status_code(getattr(exc, "status_code", None))
            if status in {401, 403}:
                raise HTTPException(status_code=status, detail="Invalid or unauthorized GROQ_API_KEY.")
            if status in GROQ_RETRYABLE:
                continue
            raise HTTPException(status_code=status, detail=last_error)
        except APITimeoutError as exc:
            last_error = f"Speech recognition timed out: {exc}"
        except (APIConnectionError, APIError) as exc:
            raise HTTPException(status_code=503, detail=f"Could not reach Groq Whisper: {exc}")
        except Exception as exc:
            last_error = str(exc)

    raise HTTPException(status_code=503, detail=last_error or "Speech transcription failed.")


def _transcribe_gemini(
    raw_bytes: bytes,
    clean_mime: str,
    language: SpeechLanguageChoice,
    api_key: str,
) -> TranscribeResponse:
    from google.genai import errors as genai_errors, types

    client = _get_gemini_client(api_key)
    lang_prompts = {
        "ml": "Transcribe this audio verbatim in Malayalam (മലയാളം script). Return only the transcript text.",
        "en": "Transcribe this audio verbatim in English. Return only the transcript text.",
        "auto": "Transcribe this audio verbatim in the exact spoken language (Malayalam in മലയാളം script or English). Return only the transcript text.",
    }
    last_error = ""

    for model in GEMINI_MODELS[:2]:
        try:
            resp = client.models.generate_content(
                model=model,
                contents=[
                    types.Content(
                        role="user",
                        parts=[
                            types.Part.from_text(text=lang_prompts[language]),
                            types.Part.from_bytes(data=raw_bytes, mime_type=clean_mime),
                        ],
                    )
                ],
            )
            text = (getattr(resp, "text", None) or "").strip()
            return TranscribeResponse(
                text=text,
                language=language,
                provider="gemini",
                model=model,
            )
        except genai_errors.APIError as exc:
            last_error = getattr(exc, "message", None) or str(exc)
            code = _normalize_status_code(getattr(exc, "code", None))
            if code in {401, 403}:
                raise HTTPException(status_code=401, detail="Invalid or unauthorized GEMINI_API_KEY.")
            if code in GEMINI_RETRYABLE:
                continue
            raise HTTPException(status_code=code, detail=last_error)
        except Exception as exc:
            last_error = str(exc)

    raise HTTPException(status_code=503, detail=last_error or "Gemini speech transcription failed.")


@app.post("/api/transcribe", response_model=TranscribeResponse)
def transcribe_audio(payload: TranscribeRequest) -> TranscribeResponse:
    """Transcribe spoken Malayalam or English audio using Groq Whisper (with Gemini fallback)."""
    raw_b64 = payload.audio_base64.strip()
    if raw_b64.startswith("data:") and "," in raw_b64:
        raw_b64 = raw_b64.split(",", 1)[1]
    try:
        raw_bytes = base64.b64decode(raw_b64, validate=True)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid base64 audio payload.")

    if len(raw_bytes) == 0:
        raise HTTPException(status_code=400, detail="Recorded audio is empty.")
    if len(raw_bytes) > MAX_AUDIO_BYTES:
        raise HTTPException(status_code=413, detail="Audio recording exceeds 25 MB limit.")

    clean_mime = payload.mime_type.split(";", 1)[0].strip().lower() or "audio/webm"
    ext = _AUDIO_EXT_MAP.get(clean_mime, ".webm")
    filename = f"speech{ext}"

    groq_key = payload.api_key or _groq_key()
    gemini_key = _gemini_key()

    if groq_key:
        try:
            return _transcribe_groq(raw_bytes, clean_mime, filename, payload.language, groq_key)
        except HTTPException as exc:
            if gemini_key and not payload.api_key:
                return _transcribe_gemini(raw_bytes, clean_mime, payload.language, gemini_key)
            raise exc

    if gemini_key:
        return _transcribe_gemini(raw_bytes, clean_mime, payload.language, gemini_key)

    raise HTTPException(
        status_code=503,
        detail="No speech-to-text API key configured. Add GROQ_API_KEY or GEMINI_API_KEY in backend/.env.",
    )


# ---------------------------------------------------------------------------
# Built React + Vite PWA serving (unified single-server cloud/production mode)
# ---------------------------------------------------------------------------
_NO_CACHE_FILES = {"index.html", "sw.js", "manifest.webmanifest"}


def _serve_frontend_path(full_path: str):
    if full_path == "api" or full_path.startswith("api/"):
        raise HTTPException(status_code=404, detail="API endpoint not found.")

    if not FRONTEND_DIST_DIR.is_dir():
        if not full_path:
            return JSONResponse(
                {
                    "status": "ok",
                    "message": "Backend API running. Build frontend/dist or use the Vite dev server.",
                }
            )
        raise HTTPException(status_code=404, detail="Frontend build not found.")

    clean_rel = full_path.lstrip("/")
    if clean_rel:
        candidate = (FRONTEND_DIST_DIR / clean_rel).resolve()
        if not candidate.is_relative_to(FRONTEND_DIST_DIR):
            raise HTTPException(status_code=404, detail="Not found.")
        if candidate.is_file():
            headers = {"Cache-Control": "no-cache"} if clean_rel in _NO_CACHE_FILES else {}
            return FileResponse(candidate, headers=headers)

    index_file = FRONTEND_DIST_DIR / "index.html"
    if index_file.is_file():
        return FileResponse(index_file, headers={"Cache-Control": "no-cache"})
    raise HTTPException(status_code=404, detail="Frontend index.html not found.")


@app.get("/", include_in_schema=False)
def serve_root():
    return _serve_frontend_path("")


@app.get("/{full_path:path}", include_in_schema=False)
def serve_spa(full_path: str):
    return _serve_frontend_path(full_path)
