"""
FoodResQ 2.0 Production FastAPI ASGI Entrypoint.
Use with `uvicorn backend.fastapi_app:app --host 0.0.0.0 --port 8000` when deploying
on Python cloud hosting with `pip install -r backend/requirements.txt`.
Shares the exact same `FoodResQServices` domain layer as `backend/main.py`.
"""

from __future__ import annotations

try:
    from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request
    from fastapi.middleware.cors import CORSMiddleware
    from fastapi.responses import PlainTextResponse
except ImportError as exc:
    raise RuntimeError(
        "FastAPI is not installed in this Python environment. "
        "Run `python3 backend/main.py` for zero-dependency mode or `pip install -r backend/requirements.txt` for ASGI mode."
    ) from exc

import os
from typing import Any, Dict, Optional

from backend.db import Database
from backend.services import FoodResQServices, ServiceError

db = Database()
services = FoodResQServices(db)

app = FastAPI(
    title="FoodResQ 2.0 API",
    version="2.0.0",
    description="Explainable AI-Driven Food Redistribution and Demand Forecasting System Using Hybrid Quantum-Classical Optimization",
)

allowed_origins = [o.strip() for o in os.environ.get("ALLOWED_ORIGINS", "http://localhost:3000").split(",") if o.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Idempotency-Key"],
)


def _handle(fn):
    try:
        return fn()
    except ServiceError as se:
        raise HTTPException(status_code=se.status, detail={"error": se.message, "code": se.code})


def current_user(authorization: Optional[str] = Header(default=None)) -> Dict[str, Any]:
    token = authorization[7:].strip() if authorization and authorization.lower().startswith("bearer ") else None
    user = services.authenticate_token(token)
    if not user:
        raise HTTPException(status_code=401, detail="Authentication required.")
    return user


@app.get("/health")
def health():
    return {"status": "healthy", "service": "foodresq-fastapi", "version": "2.0.0"}


@app.get("/ready")
def ready():
    with db.read() as conn:
        conn.execute("SELECT 1").fetchone()
    return {"status": "ready", "database": "connected"}


@app.get("/api/auth/status")
def auth_status():
    return services.get_auth_status()


@app.post("/api/auth/admin/initialize")
async def init_admin(request: Request):
    body = await request.json()
    return _handle(lambda: services.initialize_first_admin(body, request.client.host if request.client else ""))


@app.post("/api/auth/register")
async def register(request: Request):
    body = await request.json()
    return _handle(lambda: services.register_user(body, request.client.host if request.client else ""))


@app.post("/api/auth/login")
async def login(request: Request):
    body = await request.json()
    return _handle(lambda: services.login(body, request.client.host if request.client else ""))


@app.get("/api/dashboard/overview")
def overview(user: Dict[str, Any] = Depends(current_user)):
    return _handle(lambda: services.get_dashboard_overview(user))


@app.get("/api/reports/export.csv")
def export_csv(user: Dict[str, Any] = Depends(current_user)):
    csv_data = _handle(lambda: services.export_transactions_csv(user))
    return PlainTextResponse(csv_data, media_type="text/csv")
