from __future__ import annotations

import hashlib
import json
import re
from typing import Any, Optional

import httpx
import numpy as np

from ..config import settings

EMBED_DIM = 256


def _extract_json_block(text: str) -> dict[str, Any]:
    text = text.strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text)
        text = re.sub(r"\s*```$", "", text)
    try:
        return json.loads(text)
    except Exception:
        match = re.search(r"\{[\s\S]*\}", text)
        if match:
            return json.loads(match.group(0))
        raise ValueError(f"Could not parse JSON from LLM output: {text[:300]}")


def local_embed(texts: list[str], dim: int = EMBED_DIM) -> list[list[float]]:
    """Deterministic local character+word n-gram hashing embedder for offline Hybrid RAG."""
    vectors: list[list[float]] = []
    for text in texts:
        vec = np.zeros(dim, dtype=np.float32)
        cleaned = re.sub(r"[^\w\sа-яА-ЯёЁ]", " ", text.lower())
        tokens = cleaned.split()
        features: list[str] = []
        for tok in tokens:
            features.append(f"w:{tok}")
            if len(tok) >= 3:
                for i in range(len(tok) - 2):
                    features.append(f"c:{tok[i:i+3]}")
        for feat in features:
            digest = hashlib.blake2b(feat.encode("utf-8"), digest_size=8).digest()
            idx = int.from_bytes(digest[:4], "little") % dim
            sign = 1.0 if (digest[4] & 1) == 0 else -1.0
            vec[idx] += sign
        norm = float(np.linalg.norm(vec))
        if norm > 1e-8:
            vec /= norm
        vectors.append(vec.tolist())
    return vectors


class LLMClient:
    def __init__(self) -> None:
        self.provider = settings.llm_provider.lower()
        self.api_key = settings.llm_api_key
        self.base_url = settings.llm_base_url.rstrip("/")
        self.model = settings.llm_model
        self.embedding_provider = settings.embedding_provider.lower()
        self.embedding_model = settings.embedding_model

    @property
    def effective_provider(self) -> str:
        if self.provider in ("openai", "gemini") and self.api_key:
            return self.provider
        return "mock"

    async def complete_text(self, system_prompt: str, user_prompt: str, temperature: float = 0.2) -> str:
        prov = self.effective_provider
        if prov == "openai":
            async with httpx.AsyncClient(timeout=45.0) as client:
                resp = await client.post(
                    f"{self.base_url}/chat/completions",
                    headers={"Authorization": f"Bearer {self.api_key}"},
                    json={
                        "model": self.model,
                        "temperature": temperature,
                        "messages": [
                            {"role": "system", "content": system_prompt},
                            {"role": "user", "content": user_prompt},
                        ],
                    },
                )
                resp.raise_for_status()
                return resp.json()["choices"][0]["message"]["content"]

        if prov == "gemini":
            model_name = self.model if "gemini" in self.model else "gemini-2.0-flash"
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent?key={self.api_key}"
            async with httpx.AsyncClient(timeout=45.0) as client:
                resp = await client.post(
                    url,
                    json={
                        "systemInstruction": {"parts": [{"text": system_prompt}]},
                        "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
                        "generationConfig": {"temperature": temperature},
                    },
                )
                resp.raise_for_status()
                candidates = resp.json().get("candidates", [])
                return candidates[0]["content"]["parts"][0]["text"]

        return ""

    async def complete_json(
        self,
        system_prompt: str,
        user_prompt: str,
        fallback_fn: Optional[Any] = None,
    ) -> dict[str, Any]:
        prov = self.effective_provider
        if prov == "mock":
            if fallback_fn is not None:
                return fallback_fn()
            return {}

        strict_system = (
            f"{system_prompt}\n\n"
            "CRITICAL: Return ONLY a valid JSON object without markdown fences or commentary."
        )
        try:
            raw = await self.complete_text(strict_system, user_prompt, temperature=0.1)
            return _extract_json_block(raw)
        except Exception:
            if fallback_fn is not None:
                return fallback_fn()
            raise

    async def embed(self, texts: list[str]) -> list[list[float]]:
        if not texts:
            return []
        if self.embedding_provider == "openai" and self.api_key:
            try:
                async with httpx.AsyncClient(timeout=30.0) as client:
                    resp = await client.post(
                        f"{self.base_url}/embeddings",
                        headers={"Authorization": f"Bearer {self.api_key}"},
                        json={"model": self.embedding_model, "input": texts},
                    )
                    resp.raise_for_status()
                    data = resp.json().get("data", [])
                    return [item["embedding"] for item in data]
            except Exception:
                pass
        return local_embed(texts)


llm_client = LLMClient()
