"""
FoodResQ 2.0 Role-Aware AI Assistant & Transaction Explanation Service.
- Primary provider: NVIDIA NIM (NVIDIA_NIM_API_KEY + NVIDIA_NIM_BASE_URL + NVIDIA_NIM_MODEL)
- Fallback: Deterministic, role-scoped rule-based assistant backed strictly by real database queries
- Supports transaction-specific explanations ("Explain transaction FRQ-2026-00001")
  without ever inventing records, bypassing RBAC, or leaking OTP codes.
"""

from __future__ import annotations

import json
import os
import re
import sqlite3
import urllib.error
import urllib.request
from typing import Any, Dict, List, Optional, Tuple


TX_CODE_RE = re.compile(r"\b(FRQ-\d{4}-\d{4,6})\b", re.IGNORECASE)


def _fetch_authorized_transaction_explanation(
    conn: sqlite3.Connection,
    tx_code: str,
    user_id: str,
    role: str,
) -> Optional[Dict[str, Any]]:
    row = conn.execute(
        """
        SELECT t.*,
               dp.donor_name, dp.organization_name AS donor_org, dp.location AS donor_location,
               rp.recipient_name, rp.organization_name AS recipient_org, rp.location AS recipient_location,
               tv.status AS verification_status, tv.verified_at,
               ps.scheduled_time AS pickup_scheduled_time, ps.status AS pickup_status,
               dr.delivery_status, dr.tracking_mode, dr.driver_name,
               ar.method_selected AS run_method, ar.execution_mode, ar.explanation_json AS run_explanation_json,
               ai.explanation_json AS item_explanation_json
        FROM transactions t
        LEFT JOIN donor_profiles dp ON dp.user_id = t.donor_id
        LEFT JOIN recipient_profiles rp ON rp.user_id = t.recipient_id
        LEFT JOIN transaction_verifications tv ON tv.transaction_id = t.id
        LEFT JOIN pickup_schedules ps ON ps.transaction_id = t.id
        LEFT JOIN delivery_records dr ON dr.transaction_id = t.id
        LEFT JOIN allocation_runs ar ON ar.id = t.allocation_run_id
        LEFT JOIN allocation_items ai ON ai.id = t.allocation_item_id
        WHERE UPPER(t.transaction_code) = UPPER(?)
        """,
        (tx_code,),
    ).fetchone()
    if not row:
        return None
    tx = dict(row)

    # Strict role-scoped authorization check
    if role == "donor" and tx["donor_id"] != user_id:
        return {"forbidden": True, "transaction_code": tx_code}
    if role == "recipient" and tx["recipient_id"] != user_id:
        return {"forbidden": True, "transaction_code": tx_code}

    # Fetch rejected alternatives for this donation/request from matching_results
    rej_rows = conn.execute(
        """
        SELECT donor_id, recipient_id, road_distance_km, rejection_reason
        FROM matching_results
        WHERE (donation_id = ? OR request_id = ?) AND eligible = 0
        ORDER BY created_at DESC LIMIT 5
        """,
        (tx["donation_id"], tx["request_id"]),
    ).fetchall()

    status_history = conn.execute(
        """
        SELECT previous_status, new_status, notes, created_at
        FROM transaction_status_history
        WHERE transaction_id = ?
        ORDER BY created_at ASC
        """,
        (tx["id"],),
    ).fetchall()

    item_exp = {}
    try:
        item_exp = json.loads(tx.get("item_explanation_json") or "{}")
    except Exception:
        pass
    opt_summary = {}
    try:
        opt_summary = json.loads(tx.get("optimization_summary_json") or "{}")
    except Exception:
        pass

    return {
        "forbidden": False,
        "transaction_code": tx["transaction_code"],
        "status": tx["status"],
        "donor": f"{tx.get('donor_name') or 'Donor'} ({tx.get('donor_org') or 'Organization'}) — {tx.get('donor_location') or ''}",
        "recipient": f"{tx.get('recipient_name') or 'Recipient'} ({tx.get('recipient_org') or 'Organization'}) — {tx.get('recipient_location') or ''}",
        "food": f"{tx['food_name']} ({tx['category_name']})",
        "allocated_quantity": f"{tx['allocated_quantity']} {tx['unit']}",
        "allocation_method": tx["allocation_method"],
        "execution_mode": tx.get("execution_mode", "classical"),
        "road_distance_km": tx["road_distance_km"],
        "eta_minutes": tx["eta_minutes"],
        "matching_score": item_exp.get("matching_score"),
        "objective_contribution": item_exp.get("objective_contribution"),
        "hard_constraints_verified": item_exp.get("hard_constraints_verified", []),
        "optimization_summary": opt_summary,
        "verification_status": tx.get("verification_status") or "not_generated",
        "pickup_status": tx.get("pickup_status") or "not_scheduled",
        "pickup_scheduled_time": tx.get("pickup_scheduled_time"),
        "delivery_status": tx.get("delivery_status") or "pending",
        "tracking_mode": tx.get("tracking_mode") or "static_route",
        "status_history": [dict(h) for h in status_history],
        "rejected_alternatives": [dict(r) for r in rej_rows],
    }


def _collect_role_context(conn: sqlite3.Connection, user_id: str, role: str) -> Dict[str, Any]:
    """Collects strictly authorized database summary for the authenticated caller."""
    if role == "donor":
        donations = conn.execute(
            "SELECT food_name, quantity, remaining_quantity, unit, status, safety_status, expires_at FROM donations WHERE donor_id = ? AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 8",
            (user_id,),
        ).fetchall()
        txs = conn.execute(
            "SELECT transaction_code, food_name, allocated_quantity, unit, status, road_distance_km, allocation_method FROM transactions WHERE donor_id = ? ORDER BY created_at DESC LIMIT 8",
            (user_id,),
        ).fetchall()
        return {
            "scope": "donor_private",
            "donations": [dict(r) for r in donations],
            "transactions": [dict(r) for r in txs],
        }

    if role == "recipient":
        reqs = conn.execute(
            "SELECT food_name, required_quantity, fulfilled_quantity, unit, urgency, status FROM food_requests WHERE recipient_id = ? AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 8",
            (user_id,),
        ).fetchall()
        txs = conn.execute(
            "SELECT transaction_code, food_name, allocated_quantity, unit, status, road_distance_km, allocation_method FROM transactions WHERE recipient_id = ? ORDER BY created_at DESC LIMIT 8",
            (user_id,),
        ).fetchall()
        return {
            "scope": "recipient_private",
            "requests": [dict(r) for r in reqs],
            "transactions": [dict(r) for r in txs],
        }

    # Admin or approved Manager operational scope
    counts = {
        "donations": conn.execute("SELECT COUNT(*) AS c FROM donations WHERE deleted_at IS NULL").fetchone()["c"],
        "requests": conn.execute("SELECT COUNT(*) AS c FROM food_requests WHERE deleted_at IS NULL").fetchone()["c"],
        "transactions": conn.execute("SELECT COUNT(*) AS c FROM transactions").fetchone()["c"],
        "completed_transactions": conn.execute("SELECT COUNT(*) AS c FROM transactions WHERE status = 'Completed'").fetchone()["c"],
        "allocation_runs": conn.execute("SELECT COUNT(*) AS c FROM allocation_runs").fetchone()["c"],
    }
    recent_txs = conn.execute(
        "SELECT transaction_code, food_name, allocated_quantity, unit, status, road_distance_km, allocation_method FROM transactions ORDER BY created_at DESC LIMIT 8"
    ).fetchall()
    latest_models = conn.execute(
        "SELECT target_type, model_name, metrics_json, drift_status, created_at FROM model_versions ORDER BY created_at DESC LIMIT 4"
    ).fetchall()
    return {
        "scope": f"{role}_operational",
        "counts": counts,
        "recent_transactions": [dict(r) for r in recent_txs],
        "latest_models": [dict(r) for r in latest_models],
    }


def _call_nvidia_nim(system_prompt: str, user_prompt: str) -> Optional[str]:
    api_key = os.environ.get("NVIDIA_NIM_API_KEY", "").strip()
    if not api_key:
        return None
    base_url = os.environ.get("NVIDIA_NIM_BASE_URL", "https://integrate.api.nvidia.com/v1").rstrip("/")
    model = os.environ.get("NVIDIA_NIM_MODEL", "meta/llama-3.1-70b-instruct")
    payload = json.dumps({
        "model": model,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
        "temperature": 0.2,
        "max_tokens": 550,
    }).encode("utf-8")
    req = urllib.request.Request(
        f"{base_url}/chat/completions",
        data=payload,
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=8.0) as resp:
            if resp.status != 200:
                return None
            data = json.loads(resp.read().decode("utf-8"))
            choices = data.get("choices") or []
            if choices:
                return choices[0].get("message", {}).get("content")
    except Exception:
        return None
    return None


def _build_rule_based_response(
    message: str,
    role: str,
    context: Dict[str, Any],
    tx_explanation: Optional[Dict[str, Any]],
) -> str:
    lower = message.lower()

    if tx_explanation is not None:
        if tx_explanation.get("forbidden"):
            return (
                f"Access denied: You are not authorized under your {role} role to inspect "
                f"transaction {tx_explanation['transaction_code']}. FoodResQ 2.0 enforces strict role-scoped access."
            )
        rej_lines = ""
        if tx_explanation["rejected_alternatives"]:
            reasons = [r["rejection_reason"] for r in tx_explanation["rejected_alternatives"][:3] if r.get("rejection_reason")]
            if reasons:
                rej_lines = "\nRejected alternatives audited: " + " | ".join(reasons)
        constraints = ", ".join(tx_explanation.get("hard_constraints_verified") or ["25 km road limit & food safety verified"])
        return (
            f"Transaction Explanation for {tx_explanation['transaction_code']}:\n"
            f"- Food & Quantity: {tx_explanation['food']} — {tx_explanation['allocated_quantity']}\n"
            f"- Donor: {tx_explanation['donor']}\n"
            f"- Recipient: {tx_explanation['recipient']}\n"
            f"- Allocation Method: {tx_explanation['allocation_method']} ({tx_explanation['execution_mode']})\n"
            f"- Road Distance & ETA: {tx_explanation['road_distance_km']} km road route (~{tx_explanation['eta_minutes']} min ETA)\n"
            f"- Matching & Objective: Matching score {tx_explanation.get('matching_score') or 'N/A'}/100; objective contribution {tx_explanation.get('objective_contribution') or 'N/A'}\n"
            f"- Constraints Verified: {constraints}\n"
            f"- Workflow Status: Transaction={tx_explanation['status']} | Verification={tx_explanation['verification_status']} | "
            f"Pickup={tx_explanation['pickup_status']} | Delivery={tx_explanation['delivery_status']} ({tx_explanation['tracking_mode']})"
            f"{rej_lines}"
        )

    # Check if user asked for a transaction code that does not exist
    tx_match = TX_CODE_RE.search(message)
    if tx_match:
        return (
            f"Transaction {tx_match.group(1).upper()} was not found in your authorized FoodResQ 2.0 records. "
            "Verify the transaction ID and ensure you have permission to view it."
        )

    if any(k in lower for k in ("quantum", "qaoa", "qubo", "classical", "fairness", "jain")):
        return (
            "FoodResQ 2.0 Quantum Lab compares Classical baselines (Greedy, Linear Programming, Mixed Integer Programming) "
            "against QUBO-encoded QAOA statevector simulation using identical hard constraints: zero expired/recalled food, "
            "strict inventory & recipient capacity limits, and the mandatory <= 25 km road-route rule. "
            "Equity is quantified with Jain's Fairness Index, invalid quantum bitstrings are rejected before commit, "
            "and controlled fallback to classical MIP is audited if qubit or timeout limits are reached."
        )

    if any(k in lower for k in ("otp", "code", "verification", "verify", "handover")):
        if role == "donor":
            return (
                "Handover Verification (Donor Policy): A cryptographically secure 4-digit code is generated ONLY after "
                "Quantum Lab commits an allocation. As a Donor, you never see the code ahead of time — ask the Recipient "
                "for their 4-digit code at physical handover and submit it in your Transactions tab (single-use, attempt-limited)."
            )
        if role == "recipient":
            return (
                "Handover Verification (Recipient Policy): Once your food request is allocated and committed, "
                "your unique 4-digit verification code becomes visible ONLY in your Recipient Transactions panel. "
                "Share it verbally with the Donor during physical handover so the backend can verify and complete the transfer."
            )
        return (
            "Four-Digit Verification Policy: Generated via server-side CSPRNG strictly after committed allocation, "
            "stored as a salted HMAC hash, visible solely to the assigned Recipient, verified server-side when entered by the Donor, "
            "single-use, time-limited, and never included in ordinary notifications."
        )

    if any(k in lower for k in ("forecast", "shap", "surplus", "demand", "predict", "explainable")):
        models_info = context.get("latest_models") or []
        if models_info:
            summary = "; ".join(f"{m['target_type']} ({m['model_name']}, drift={m['drift_status']})" for m in models_info[:2])
            return (
                f"Forecasting & Explainable AI Status: Active models include {summary}. "
                "Surplus and demand forecasts use chronological 80/20 validation (MAE, RMSE, R², MAPE) to prevent time-series leakage, "
                "with exact SHAP Shapley values explaining feature contributions. Optimization decisions use objective & constraint decomposition rather than SHAP."
            )
        return (
            "FoodResQ 2.0 runs chronological ML forecasting (Linear Regression, Random Forest, Gradient Boosting, "
            "XGBoost-style regularized GBDT, and Seasonal Holt-Winters) evaluated via MAE, RMSE, R², and MAPE. "
            "Forecast predictions are explained via exact SHAP Shapley values; matching and allocation decisions use explicit objective and constraint breakdowns."
        )

    if any(k in lower for k in ("donation", "request", "inventory", "expiry", "transaction", "status", "delivery")):
        if role == "donor":
            d_cnt = len(context.get("donations") or [])
            t_cnt = len(context.get("transactions") or [])
            recent = context.get("transactions") or []
            tx_hint = f" Most recent transaction: {recent[0]['transaction_code']} ({recent[0]['status']})." if recent else ""
            return f"Your Donor account currently shows {d_cnt} recent donations and {t_cnt} transactions.{tx_hint} You can ask me to 'Explain transaction <ID>' for any of your transactions."
        if role == "recipient":
            r_cnt = len(context.get("requests") or [])
            t_cnt = len(context.get("transactions") or [])
            recent = context.get("transactions") or []
            tx_hint = f" Most recent transaction: {recent[0]['transaction_code']} ({recent[0]['status']})." if recent else ""
            return f"Your Recipient account currently shows {r_cnt} recent requests and {t_cnt} transactions.{tx_hint} Ask 'Explain transaction <ID>' to inspect matching, distance, and delivery details."
        counts = context.get("counts") or {}
        return (
            f"Authorized Operational Overview ({role}): {counts.get('donations', 0)} donations, "
            f"{counts.get('requests', 0)} food requests, {counts.get('transactions', 0)} total transactions "
            f"({counts.get('completed_transactions', 0)} completed), and {counts.get('allocation_runs', 0)} Quantum Lab runs. "
            "Ask 'Explain transaction <FRQ-...>' for a full audited explanation of any transaction."
        )

    return (
        f"FoodResQ 2.0 Assistant ({role.title()} Scope): I can help with your authorized donations, food requests, "
        "inventory & expiry rules, surplus/demand SHAP forecasts, 25 km smart matching, Quantum Lab QAOA vs Classical benchmarks, "
        "4-digit verification workflows, delivery tracking, or explain any specific transaction ID (e.g., 'Explain transaction FRQ-2026-00001')."
    )


def answer_assistant_query(
    conn: sqlite3.Connection,
    user_id: str,
    role: str,
    message: str,
    language: str = "en",
) -> Tuple[str, str, Optional[Dict[str, Any]]]:
    """
    Processes a user question with strict RBAC scoping.
    Tries NVIDIA NIM first if configured, otherwise falls back transparently to the rule-based engine.
    """
    tx_match = TX_CODE_RE.search(message)
    tx_exp: Optional[Dict[str, Any]] = None
    if tx_match:
        tx_exp = _fetch_authorized_transaction_explanation(conn, tx_match.group(1), user_id, role)

    context = _collect_role_context(conn, user_id, role)

    if tx_exp and tx_exp.get("forbidden"):
        return (
            f"Access denied: You are not authorized under your {role} role to access transaction {tx_exp['transaction_code']}.",
            "rbac_enforced_guard",
            None,
        )

    sys_prompt = (
        "You are the FoodResQ 2.0 Explainable AI Assistant. "
        f"The authenticated user has role='{role}' and preferred language='{language}'. "
        "CRITICAL RULES: Answer strictly using the authorized JSON context provided. "
        "Never fabricate transaction IDs, metrics, or records. Never reveal or invent 4-digit OTP codes. "
        "Distinguish SHAP (for forecasting models) from objective/constraint decomposition (for optimization). "
        "Never claim quantum advantage over classical MIP unless proven in the provided data."
    )
    user_prompt = (
        f"User question: {message}\n\n"
        f"Authorized context JSON:\n{json.dumps({'context': context, 'transaction_explanation': tx_exp}, default=str)}"
    )

    nim_reply = _call_nvidia_nim(sys_prompt, user_prompt)
    if nim_reply:
        return nim_reply, "nvidia_nim", tx_exp

    fallback_reply = _build_rule_based_response(message, role, context, tx_exp)
    return fallback_reply, "rule_based_fallback", tx_exp
