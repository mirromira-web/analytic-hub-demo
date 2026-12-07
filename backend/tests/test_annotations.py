from __future__ import annotations

import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from app.database import get_db, init_db
from app.main import app


@pytest.fixture()
def client(tmp_path):
    db_file = tmp_path / "annotations_test.db"
    eng = create_engine(f"sqlite:///{db_file.as_posix()}", connect_args={"check_same_thread": False})
    init_db(eng)
    TestingSessionLocal = sessionmaker(bind=eng, autoflush=False, autocommit=False, expire_on_commit=False)

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as tc:
        yield tc
    app.dependency_overrides.clear()


def _sample_payload(client_id: str, author_id: str, author_name: str, comment: str) -> dict:
    return {
        "client_id": client_id,
        "author_id": author_id,
        "author_name": author_name,
        "screen_key": "home",
        "screen_label": "Главная — Карточки",
        "region": "main",
        "region_label": "Основное окно",
        "target_label": "Кнопка «Открыть»",
        "rect": {"left": 100, "top": 200, "width": 120, "height": 40},
        "scroll_at_capture": 0,
        "comment": comment,
    }


def test_multi_user_annotations_crud_filter_sync_export(client: TestClient):
    # Create annotations from two distinct users
    r1 = client.post("/api/annotations", json=_sample_payload("ann_u1_1", "usr_anna", "Анна (SA)", "Увеличить шрифт"))
    assert r1.status_code == 200
    assert r1.json()["authorName"] == "Анна (SA)"

    r2 = client.post("/api/annotations", json=_sample_payload("ann_u2_1", "usr_ivan", "Иван (PM)", "Поменять цвет кнопки"))
    assert r2.status_code == 200
    assert r2.json()["authorId"] == "usr_ivan"

    r3 = client.post("/api/annotations", json=_sample_payload("ann_u1_2", "usr_anna", "Анна (SA)", "Добавить тултип"))
    assert r3.status_code == 200

    # List all returns 3 annotations + 2 authors summary
    all_res = client.get("/api/annotations")
    assert all_res.status_code == 200
    data = all_res.json()
    assert data["total"] == 3
    assert len(data["annotations"]) == 3
    assert len(data["authors"]) == 2
    counts = {a["authorId"]: a["count"] for a in data["authors"]}
    assert counts == {"usr_anna": 2, "usr_ivan": 1}

    # Filter by author_id returns only that user's comments, while keeping full authors list
    filtered_res = client.get("/api/annotations", params={"author_id": "usr_ivan"})
    assert filtered_res.status_code == 200
    fdata = filtered_res.json()
    assert fdata["total"] == 1
    assert fdata["annotations"][0]["authorName"] == "Иван (PM)"
    assert len(fdata["authors"]) == 2

    # Idempotent sync upsert without duplicates
    sync_res = client.post(
        "/api/annotations/sync",
        json={
            "items": [
                _sample_payload("ann_u1_1", "usr_anna", "Анна (SA)", "Увеличить шрифт до 14px"),
                _sample_payload("ann_u3_1", "usr_olga", "Ольга (QA)", "Проверить отступ"),
            ]
        },
    )
    assert sync_res.status_code == 200
    sdata = sync_res.json()
    assert sdata["total"] == 4
    assert len(sdata["authors"]) == 3
    updated_u1 = next(a for a in sdata["annotations"] if a["id"] == "ann_u1_1")
    assert updated_u1["comment"] == "Увеличить шрифт до 14px"

    # Export grouped by author
    exp_res = client.get("/api/annotations/export")
    assert exp_res.status_code == 200
    exp_data = exp_res.json()
    assert exp_data["total"] == 4
    assert exp_data["authors_count"] == 3
    assert "=== Анна (SA) (2 комм.) ===" in exp_data["text"]
    assert "=== Иван (PM) (1 комм.) ===" in exp_data["text"]
    assert "=== Ольга (QA) (1 комм.) ===" in exp_data["text"]

    # Delete only usr_anna's annotations; usr_ivan and usr_olga remain
    del_anna = client.delete("/api/annotations", params={"author_id": "usr_anna"})
    assert del_anna.status_code == 200
    assert del_anna.json()["deleted_count"] == 2

    after_res = client.get("/api/annotations")
    assert after_res.status_code == 200
    assert after_res.json()["total"] == 2
    remaining_ids = {a["authorId"] for a in after_res.json()["annotations"]}
    assert remaining_ids == {"usr_ivan", "usr_olga"}

    # Delete single annotation
    del_one = client.delete("/api/annotations/ann_u3_1")
    assert del_one.status_code == 200
    assert client.get("/api/annotations").json()["total"] == 1
