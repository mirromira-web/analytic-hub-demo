from __future__ import annotations

import email
import io
import json
import re
from email import policy
from typing import Any


def parse_uploaded_file(filename: str, raw_bytes: bytes) -> dict[str, Any]:
    lower = filename.lower()
    title = filename.rsplit(".", 1)[0]
    sender = ""
    participants: list[str] = []
    source_type = "document"
    text_out = ""

    if lower.endswith(".eml"):
        source_type = "email"
        msg = email.message_from_bytes(raw_bytes, policy=policy.default)
        title = str(msg.get("Subject") or title)
        sender = str(msg.get("From") or "")
        to_hdr = str(msg.get("To") or "")
        cc_hdr = str(msg.get("Cc") or "")
        participants = [p.strip() for p in re.split(r"[,;]", f"{sender},{to_hdr},{cc_hdr}") if p.strip()]
        if msg.is_multipart():
            parts = []
            for part in msg.walk():
                if part.get_content_type() == "text/plain":
                    parts.append(part.get_content())
            text_out = "\n".join(parts)
        else:
            text_out = str(msg.get_content())

    elif lower.endswith((".vtt", ".srt")):
        source_type = "transcript"
        decoded = raw_bytes.decode("utf-8", errors="replace")
        # Clean WebVTT/SRT index numbers while keeping timestamps and speaker lines
        lines = [ln.strip() for ln in decoded.splitlines() if ln.strip() and not ln.strip().isdigit()]
        text_out = "\n".join([ln for ln in lines if ln != "WEBVTT"])

    elif lower.endswith(".json"):
        source_type = "external_signal"
        decoded = raw_bytes.decode("utf-8", errors="replace")
        try:
            obj = json.loads(decoded)
            text_out = json.dumps(obj, ensure_ascii=False, indent=2)
        except Exception:
            text_out = decoded

    elif lower.endswith(".pdf"):
        from pypdf import PdfReader

        reader = PdfReader(io.BytesIO(raw_bytes))
        pages = [page.extract_text() or "" for page in reader.pages]
        text_out = "\n\n".join(pages)

    elif lower.endswith(".docx"):
        from docx import Document as DocxDocument

        doc = DocxDocument(io.BytesIO(raw_bytes))
        text_out = "\n".join([p.text for p in doc.paragraphs if p.text.strip()])

    else:
        decoded = raw_bytes.decode("utf-8", errors="replace")
        if "от:" in decoded.lower() or "from:" in decoded.lower() or "тема:" in decoded.lower():
            source_type = "email"
        elif re.search(r"^\[\d{2}:\d{2}|^[А-ЯA-Z][а-яa-zА-ЯA-Z\s]+:", decoded, re.MULTILINE):
            source_type = "transcript"
        text_out = decoded

    return {
        "source_type": source_type,
        "title": title,
        "sender": sender,
        "participants": participants,
        "raw_text": text_out.strip(),
    }
