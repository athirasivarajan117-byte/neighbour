"""Starlette API and static frontend server for the Local Service Booking Platform."""

from __future__ import annotations

import json
import sqlite3
from contextlib import asynccontextmanager
from datetime import date, time as dt_time
from pathlib import Path
from typing import Any

from starlette.applications import Starlette
from starlette.exceptions import HTTPException
from starlette.middleware.cors import CORSMiddleware
from starlette.requests import Request
from starlette.responses import FileResponse, JSONResponse
from starlette.routing import Mount, Route
from starlette.staticfiles import StaticFiles

from app import db

STATIC_DIR = Path(__file__).resolve().parent / "static"


@asynccontextmanager
async def lifespan(app: Starlette):
    db.init_db()
    yield


async def read_json(request: Request) -> dict[str, Any]:
    try:
        data = await request.json()
    except (json.JSONDecodeError, ValueError):
        raise HTTPException(status_code=400, detail="Invalid JSON request body.")
    if not isinstance(data, dict):
        raise HTTPException(status_code=400, detail="JSON body must be an object.")
    return data


def get_actor(request: Request, conn: sqlite3.Connection, body: dict[str, Any] | None = None) -> sqlite3.Row:
    """Resolve the acting user from X-User-Id header (preferred) or body.user_id."""
    raw_id = request.headers.get("X-User-Id")
    if not raw_id and body and "user_id" in body:
        raw_id = str(body["user_id"])
    if not raw_id:
        raise HTTPException(status_code=401, detail="Missing X-User-Id header.")
    try:
        user_id = int(raw_id)
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid X-User-Id value.")
    user = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
    if user is None:
        raise HTTPException(status_code=404, detail="Acting user profile not found.")
    return user


def _enrich_user(conn: sqlite3.Connection, user: sqlite3.Row) -> dict[str, Any]:
    d = dict(user)
    d.pop("password_hash", None)
    if d["role"] in ("provider", "both"):
        stats = conn.execute(
            """
            SELECT
                COUNT(*) AS review_count,
                ROUND(COALESCE(AVG(rating), 0), 2) AS avg_rating
            FROM reviews
            WHERE provider_id = ?
            """,
            (d["id"],),
        ).fetchone()
        svc_count = conn.execute(
            "SELECT COUNT(*) FROM services WHERE provider_id = ? AND is_active = 1",
            (d["id"],),
        ).fetchone()[0]
        cats = conn.execute(
            "SELECT DISTINCT category FROM services WHERE provider_id = ? AND is_active = 1",
            (d["id"],),
        ).fetchall()
        d["review_count"] = stats["review_count"]
        d["avg_rating"] = stats["avg_rating"] if stats["review_count"] > 0 else None
        d["active_services_count"] = svc_count
        d["service_categories"] = [c["category"] for c in cats]
    d["booking_count"] = conn.execute(
        "SELECT COUNT(*) FROM bookings WHERE customer_id = ?",
        (d["id"],),
    ).fetchone()[0]
    return d


async def serve_index(request: Request) -> FileResponse:
    return FileResponse(STATIC_DIR / "index.html")


async def api_health(request: Request) -> JSONResponse:
    return JSONResponse({"status": "ok"})


async def api_meta(request: Request) -> JSONResponse:
    transitions = {
        role: {status: sorted(targets) for status, targets in mapping.items()}
        for role, mapping in db.VALID_TRANSITIONS.items()
    }
    return JSONResponse(
        {
            "categories": db.CATEGORIES,
            "locations": db.LOCATIONS,
            "valid_transitions": transitions,
        }
    )


async def list_users(request: Request) -> JSONResponse:
    qp = request.query_params
    role = qp.get("role", "").strip().lower()
    location = qp.get("location", "").strip()
    category = qp.get("category", "").strip()
    q = qp.get("q", "").strip().lower()

    clauses: list[str] = []
    params: list[Any] = []
    if role == "provider":
        clauses.append("u.role IN ('provider', 'both')")
    elif role == "customer":
        clauses.append("u.role IN ('customer', 'both')")

    if location and location.lower() != "all":
        clauses.append("LOWER(u.location) LIKE LOWER(?)")
        params.append(f"%{location}%")
    if category and category.lower() != "all":
        clauses.append(
            "EXISTS (SELECT 1 FROM services s WHERE s.provider_id = u.id AND s.is_active = 1 AND LOWER(s.category) = LOWER(?))"
        )
        params.append(category)
    if q:
        clauses.append(
            "(LOWER(u.name) LIKE ? OR LOWER(u.specialty) LIKE ? OR LOWER(u.bio) LIKE ? OR LOWER(u.location) LIKE ? "
            "OR EXISTS (SELECT 1 FROM services s WHERE s.provider_id = u.id AND s.is_active = 1 AND (LOWER(s.title) LIKE ? OR LOWER(s.category) LIKE ?)))"
        )
        like_q = f"%{q}%"
        params.extend([like_q] * 6)

    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    with db.get_conn() as conn:
        rows = conn.execute(f"SELECT * FROM users u {where_sql} ORDER BY u.id ASC", params).fetchall()
        users = [_enrich_user(conn, r) for r in rows]
    return JSONResponse({"users": users})


async def get_user(request: Request) -> JSONResponse:
    user_id = int(request.path_params["user_id"])
    with db.get_conn() as conn:
        row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="User not found.")
        profile = _enrich_user(conn, row)
        if profile["role"] in ("provider", "both"):
            svcs = conn.execute(
                """
                SELECT s.*,
                    COALESCE((SELECT ROUND(AVG(r.rating), 2) FROM reviews r WHERE r.service_id = s.id), 0) AS avg_rating,
                    (SELECT COUNT(*) FROM reviews r WHERE r.service_id = s.id) AS review_count
                FROM services s
                WHERE s.provider_id = ?
                ORDER BY s.created_at DESC, s.id DESC
                """,
                (user_id,),
            ).fetchall()
            revs = conn.execute(
                """
                SELECT r.*, u.name AS customer_name, s.title AS service_title
                FROM reviews r
                JOIN users u ON u.id = r.customer_id
                JOIN services s ON s.id = r.service_id
                WHERE r.provider_id = ?
                ORDER BY r.id DESC
                """,
                (user_id,),
            ).fetchall()
            profile["services"] = [dict(s) for s in svcs]
            profile["reviews"] = [dict(r) for r in revs]
    return JSONResponse({"user": profile})


async def create_user(request: Request) -> JSONResponse:
    data = await read_json(request)
    name = str(data.get("name", "")).strip()
    email = str(data.get("email", "")).strip().lower()
    role = str(data.get("role", "")).strip().lower()
    phone = str(data.get("phone", "")).strip()
    location = str(data.get("location", "")).strip()
    bio = str(data.get("bio", "")).strip()
    specialty = str(data.get("specialty", "")).strip()
    password = str(data.get("password", "") or db.DEFAULT_DEMO_PASSWORD)

    try:
        experience_years = int(data.get("experience_years", 0) or 0)
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail="experience_years must be an integer.")

    if not name:
        raise HTTPException(status_code=400, detail="Name is required.")
    if not email or "@" not in email:
        raise HTTPException(status_code=400, detail="A valid email is required.")
    if role not in ("customer", "provider", "both"):
        raise HTTPException(status_code=400, detail="Role must be 'customer', 'provider', or 'both'.")
    if len(password) < 4:
        raise HTTPException(status_code=400, detail="Password must be at least 4 characters.")
    if experience_years < 0:
        raise HTTPException(status_code=400, detail="Experience years cannot be negative.")
    if role in ("provider", "both") and not specialty:
        specialty = "Local Service Specialist"

    now = db.utc_now()
    pw_hash = db.hash_password(password)
    with db.get_conn() as conn:
        try:
            cur = conn.execute(
                """
                INSERT INTO users (name, email, role, phone, location, bio, specialty, experience_years, password_hash, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (name, email, role, phone, location, bio, specialty, experience_years, pw_hash, now),
            )
        except sqlite3.IntegrityError:
            raise HTTPException(status_code=409, detail="A profile with this email already exists.")
        user = conn.execute("SELECT * FROM users WHERE id = ?", (cur.lastrowid,)).fetchone()
        return JSONResponse({"user": _enrich_user(conn, user)}, status_code=201)


async def login_user(request: Request) -> JSONResponse:
    data = await read_json(request)
    email = str(data.get("email", "")).strip().lower()
    password = str(data.get("password", ""))
    if not email or not password:
        raise HTTPException(status_code=400, detail="Email and password are required.")

    with db.get_conn() as conn:
        user = conn.execute("SELECT * FROM users WHERE LOWER(email) = ?", (email,)).fetchone()
        if user is None or not db.verify_password(password, user["password_hash"]):
            raise HTTPException(status_code=401, detail="Invalid email or password.")
        return JSONResponse({"user": _enrich_user(conn, user)})


async def update_user(request: Request) -> JSONResponse:
    user_id = int(request.path_params["user_id"])
    data = await read_json(request)
    with db.get_conn() as conn:
        actor = get_actor(request, conn, data)
        if actor["id"] != user_id:
            raise HTTPException(status_code=403, detail="You can only edit your own profile.")

        allowed = {"name", "phone", "location", "bio", "specialty", "experience_years", "role"}
        updates: dict[str, Any] = {}
        for field in allowed:
            if field in data:
                if field == "experience_years":
                    try:
                        val = int(data[field] or 0)
                    except (TypeError, ValueError):
                        raise HTTPException(status_code=400, detail="experience_years must be an integer.")
                    if val < 0:
                        raise HTTPException(status_code=400, detail="experience_years cannot be negative.")
                    updates[field] = val
                elif field == "role":
                    role_val = str(data[field]).strip().lower()
                    if role_val not in ("customer", "provider", "both"):
                        raise HTTPException(status_code=400, detail="Role must be 'customer', 'provider', or 'both'.")
                    updates[field] = role_val
                else:
                    val_str = str(data[field]).strip()
                    if field == "name" and not val_str:
                        raise HTTPException(status_code=400, detail="Name cannot be empty.")
                    updates[field] = val_str

        if updates:
            set_clause = ", ".join(f"{k} = ?" for k in updates)
            conn.execute(f"UPDATE users SET {set_clause} WHERE id = ?", (*updates.values(), user_id))

        row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        return JSONResponse({"user": _enrich_user(conn, row)})


async def list_services(request: Request) -> JSONResponse:
    qp = request.query_params
    category = qp.get("category", "").strip()
    location = qp.get("location", "").strip()
    query = qp.get("q", "").strip().lower()
    provider_id = qp.get("provider_id", "").strip()
    include_inactive = qp.get("include_inactive", "").lower() in ("1", "true", "yes")
    sort = qp.get("sort", "rating").strip()

    clauses: list[str] = []
    params: list[Any] = []

    if not include_inactive:
        clauses.append("s.is_active = 1")
    if category and category.lower() != "all":
        clauses.append("LOWER(s.category) = LOWER(?)")
        params.append(category)
    if location and location.lower() != "all":
        clauses.append("LOWER(s.location) LIKE LOWER(?)")
        params.append(f"%{location}%")
    if provider_id:
        try:
            clauses.append("s.provider_id = ?")
            params.append(int(provider_id))
        except ValueError:
            raise HTTPException(status_code=400, detail="Invalid provider_id.")
    if query:
        clauses.append(
            "(LOWER(s.title) LIKE ? OR LOWER(s.description) LIKE ? OR LOWER(s.category) LIKE ? "
            "OR LOWER(u.name) LIKE ? OR LOWER(u.specialty) LIKE ? OR LOWER(s.location) LIKE ?)"
        )
        like_q = f"%{query}%"
        params.extend([like_q] * 6)

    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    order_map = {
        "rating": "avg_rating DESC, review_count DESC, s.id DESC",
        "price_asc": "s.price ASC, s.id DESC",
        "price_desc": "s.price DESC, s.id DESC",
        "newest": "s.id DESC",
    }
    order_sql = order_map.get(sort, order_map["rating"])

    sql = f"""
        SELECT
            s.*,
            u.name AS provider_name,
            u.specialty AS provider_specialty,
            u.experience_years AS provider_experience_years,
            u.location AS provider_location,
            u.phone AS provider_phone,
            u.bio AS provider_bio,
            COALESCE((SELECT ROUND(AVG(r.rating), 2) FROM reviews r WHERE r.service_id = s.id), 0) AS avg_rating,
            (SELECT COUNT(*) FROM reviews r WHERE r.service_id = s.id) AS review_count,
            (SELECT COUNT(*) FROM bookings b WHERE b.service_id = s.id AND b.status = 'completed') AS completed_jobs
        FROM services s
        JOIN users u ON u.id = s.provider_id
        {where_sql}
        ORDER BY {order_sql}
    """
    with db.get_conn() as conn:
        rows = conn.execute(sql, params).fetchall()
        services = [dict(r) for r in rows]
    return JSONResponse({"services": services})


async def get_service(request: Request) -> JSONResponse:
    service_id = int(request.path_params["service_id"])
    with db.get_conn() as conn:
        row = conn.execute(
            """
            SELECT
                s.*,
                u.name AS provider_name,
                u.specialty AS provider_specialty,
                u.experience_years AS provider_experience_years,
                u.location AS provider_location,
                u.phone AS provider_phone,
                u.bio AS provider_bio,
                COALESCE((SELECT ROUND(AVG(r.rating), 2) FROM reviews r WHERE r.service_id = s.id), 0) AS avg_rating,
                (SELECT COUNT(*) FROM reviews r WHERE r.service_id = s.id) AS review_count
            FROM services s
            JOIN users u ON u.id = s.provider_id
            WHERE s.id = ?
            """,
            (service_id,),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Service listing not found.")
        revs = conn.execute(
            """
            SELECT r.*, u.name AS customer_name
            FROM reviews r
            JOIN users u ON u.id = r.customer_id
            WHERE r.service_id = ?
            ORDER BY r.id DESC
            """,
            (service_id,),
        ).fetchall()
        service = dict(row)
        service["reviews"] = [dict(r) for r in revs]
    return JSONResponse({"service": service})


async def create_service(request: Request) -> JSONResponse:
    data = await read_json(request)
    with db.get_conn() as conn:
        actor = get_actor(request, conn, data)
        if actor["role"] not in ("provider", "both"):
            raise HTTPException(status_code=403, detail="Enable Provider mode on your profile to create service listings.")

        title = str(data.get("title", "")).strip()
        category = str(data.get("category", "")).strip()
        description = str(data.get("description", "")).strip()
        location = str(data.get("location", "")).strip() or actor["location"]
        price_unit = str(data.get("price_unit", "hr")).strip() or "hr"
        availability = str(data.get("availability", "Mon-Sat, 9 AM - 6 PM")).strip() or "Mon-Sat, 9 AM - 6 PM"

        try:
            price = float(data.get("price"))
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="Valid numeric price is required.")

        if not title:
            raise HTTPException(status_code=400, detail="Service title is required.")
        if not category:
            raise HTTPException(status_code=400, detail="Category is required.")
        if not description:
            raise HTTPException(status_code=400, detail="Description is required.")
        if not location:
            raise HTTPException(status_code=400, detail="Location is required.")
        if price < 0:
            raise HTTPException(status_code=400, detail="Price cannot be negative.")
        if price_unit not in ("hr", "visit", "session", "flat"):
            raise HTTPException(status_code=400, detail="price_unit must be hr, visit, session, or flat.")

        now = db.utc_now()
        cur = conn.execute(
            """
            INSERT INTO services (provider_id, title, category, description, price, price_unit, location, availability, is_active, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
            """,
            (actor["id"], title, category, description, price, price_unit, location, availability, now),
        )
        row = conn.execute(
            """
            SELECT s.*, u.name AS provider_name, u.specialty AS provider_specialty,
                   u.experience_years AS provider_experience_years,
                   0 AS avg_rating, 0 AS review_count
            FROM services s
            JOIN users u ON u.id = s.provider_id
            WHERE s.id = ?
            """,
            (cur.lastrowid,),
        ).fetchone()
        return JSONResponse({"service": dict(row)}, status_code=201)


async def update_service(request: Request) -> JSONResponse:
    service_id = int(request.path_params["service_id"])
    data = await read_json(request)
    with db.get_conn() as conn:
        actor = get_actor(request, conn, data)
        existing = conn.execute("SELECT * FROM services WHERE id = ?", (service_id,)).fetchone()
        if existing is None:
            raise HTTPException(status_code=404, detail="Service listing not found.")
        if existing["provider_id"] != actor["id"]:
            raise HTTPException(status_code=403, detail="You can only update your own service listings.")

        updates: dict[str, Any] = {}
        for field in ("title", "category", "description", "location", "availability", "price_unit"):
            if field in data:
                val = str(data[field]).strip()
                if not val:
                    raise HTTPException(status_code=400, detail=f"{field} cannot be empty.")
                if field == "price_unit" and val not in ("hr", "visit", "session", "flat"):
                    raise HTTPException(status_code=400, detail="price_unit must be hr, visit, session, or flat.")
                updates[field] = val
        if "price" in data:
            try:
                price = float(data["price"])
            except (TypeError, ValueError):
                raise HTTPException(status_code=400, detail="Invalid price.")
            if price < 0:
                raise HTTPException(status_code=400, detail="Price cannot be negative.")
            updates["price"] = price
        if "is_active" in data:
            updates["is_active"] = 1 if bool(data["is_active"]) else 0

        if updates:
            set_clause = ", ".join(f"{k} = ?" for k in updates)
            conn.execute(f"UPDATE services SET {set_clause} WHERE id = ?", (*updates.values(), service_id))

        row = conn.execute("SELECT * FROM services WHERE id = ?", (service_id,)).fetchone()
        return JSONResponse({"service": dict(row)})


async def delete_service(request: Request) -> JSONResponse:
    service_id = int(request.path_params["service_id"])
    with db.get_conn() as conn:
        actor = get_actor(request, conn)
        existing = conn.execute("SELECT * FROM services WHERE id = ?", (service_id,)).fetchone()
        if existing is None:
            raise HTTPException(status_code=404, detail="Service listing not found.")
        if existing["provider_id"] != actor["id"]:
            raise HTTPException(status_code=403, detail="You can only delete your own service listings.")

        booking_count = conn.execute(
            "SELECT COUNT(*) FROM bookings WHERE service_id = ?", (service_id,)
        ).fetchone()[0]
        if booking_count > 0:
            raise HTTPException(
                status_code=409,
                detail="This listing has existing bookings. Pause it instead to preserve booking history.",
            )
        conn.execute("DELETE FROM services WHERE id = ?", (service_id,))
    return JSONResponse({"deleted": True, "service_id": service_id})


async def list_bookings(request: Request) -> JSONResponse:
    qp = request.query_params
    status = qp.get("status", "").strip().lower()
    as_role = qp.get("as_role", "").strip().lower()
    with db.get_conn() as conn:
        actor = get_actor(request, conn)
        clauses: list[str] = []
        params: list[Any] = []

        if as_role == "customer":
            clauses.append("b.customer_id = ?")
            params.append(actor["id"])
        elif as_role == "provider":
            clauses.append("b.provider_id = ?")
            params.append(actor["id"])
        elif actor["role"] == "provider":
            clauses.append("b.provider_id = ?")
            params.append(actor["id"])
        elif actor["role"] == "both":
            clauses.append("(b.customer_id = ? OR b.provider_id = ?)")
            params.extend([actor["id"], actor["id"]])
        else:
            clauses.append("b.customer_id = ?")
            params.append(actor["id"])

        if status and status != "all":
            clauses.append("b.status = ?")
            params.append(status)

        where_sql = f"WHERE {' AND '.join(clauses)}"
        rows = conn.execute(
            f"""
            SELECT
                b.*,
                s.title AS service_title,
                s.category AS service_category,
                s.price AS service_price,
                s.price_unit AS service_price_unit,
                s.location AS service_location,
                c.name AS customer_name,
                c.phone AS customer_phone,
                c.email AS customer_email,
                p.name AS provider_name,
                p.phone AS provider_phone,
                p.location AS provider_location,
                p.specialty AS provider_specialty,
                r.id AS review_id,
                r.rating AS review_rating,
                r.comment AS review_comment
            FROM bookings b
            JOIN services s ON s.id = b.service_id
            JOIN users c ON c.id = b.customer_id
            JOIN users p ON p.id = b.provider_id
            LEFT JOIN reviews r ON r.booking_id = b.id
            {where_sql}
            ORDER BY b.scheduled_date ASC, b.scheduled_time ASC, b.id DESC
            """,
            params,
        ).fetchall()
        bookings = []
        for row in rows:
            item = dict(row)
            booking_role = "provider" if item["provider_id"] == actor["id"] else "customer"
            item["my_role_in_booking"] = booking_role
            item["has_review"] = item["review_id"] is not None
            item["allowed_transitions"] = sorted(
                db.VALID_TRANSITIONS.get(booking_role, {}).get(item["status"], set())
            )
            bookings.append(item)
    return JSONResponse({"bookings": bookings})


async def create_booking(request: Request) -> JSONResponse:
    data = await read_json(request)
    with db.get_conn() as conn:
        actor = get_actor(request, conn, data)

        try:
            service_id = int(data.get("service_id"))
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="Valid service_id is required.")

        scheduled_date = str(data.get("scheduled_date", "")).strip()
        scheduled_time = str(data.get("scheduled_time", "")).strip()
        address = str(data.get("address", "")).strip()
        notes = str(data.get("notes", "")).strip()

        if not scheduled_date:
            raise HTTPException(status_code=400, detail="Preferred date is required.")
        if not scheduled_time:
            raise HTTPException(status_code=400, detail="Preferred time is required.")
        try:
            date.fromisoformat(scheduled_date)
        except ValueError:
            raise HTTPException(status_code=400, detail="Preferred date must be in YYYY-MM-DD format.")
        try:
            dt_time.fromisoformat(scheduled_time)
        except ValueError:
            raise HTTPException(status_code=400, detail="Preferred time must be in HH:MM format.")
        if not address:
            raise HTTPException(status_code=400, detail="Service address is required.")

        service = conn.execute("SELECT * FROM services WHERE id = ?", (service_id,)).fetchone()
        if service is None:
            raise HTTPException(status_code=404, detail="Service listing not found.")
        if not service["is_active"]:
            raise HTTPException(status_code=400, detail="This service listing is currently paused.")
        if service["provider_id"] == actor["id"]:
            raise HTTPException(status_code=400, detail="You cannot book your own service.")

        now = db.utc_now()
        cur = conn.execute(
            """
            INSERT INTO bookings (
                service_id, customer_id, provider_id, scheduled_date, scheduled_time,
                address, notes, status, provider_note, created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', '', ?, ?)
            """,
            (service_id, actor["id"], service["provider_id"], scheduled_date, scheduled_time, address, notes, now, now),
        )
        booking = conn.execute(
            """
            SELECT
                b.*,
                s.title AS service_title,
                s.category AS service_category,
                s.price AS service_price,
                s.price_unit AS service_price_unit,
                p.name AS provider_name,
                c.name AS customer_name
            FROM bookings b
            JOIN services s ON s.id = b.service_id
            JOIN users p ON p.id = b.provider_id
            JOIN users c ON c.id = b.customer_id
            WHERE b.id = ?
            """,
            (cur.lastrowid,),
        ).fetchone()
        result = dict(booking)
        result["has_review"] = False
        result["allowed_transitions"] = sorted(
            db.VALID_TRANSITIONS.get("customer", {}).get("pending", set())
        )
        return JSONResponse({"booking": result}, status_code=201)


async def update_booking_status(request: Request) -> JSONResponse:
    booking_id = int(request.path_params["booking_id"])
    data = await read_json(request)
    new_status = str(data.get("status", "")).strip().lower()
    provider_note = data.get("provider_note")
    slot_date = data.get("scheduled_date")
    slot_time = data.get("scheduled_time")

    if not new_status:
        raise HTTPException(status_code=400, detail="Target status is required.")

    with db.get_conn() as conn:
        actor = get_actor(request, conn, data)
        booking = conn.execute("SELECT * FROM bookings WHERE id = ?", (booking_id,)).fetchone()
        if booking is None:
            raise HTTPException(status_code=404, detail="Booking not found.")

        if booking["provider_id"] == actor["id"]:
            acting_role = "provider"
        elif booking["customer_id"] == actor["id"]:
            acting_role = "customer"
        else:
            raise HTTPException(status_code=403, detail="You can only manage your own bookings.")

        current_status = booking["status"]
        allowed = db.VALID_TRANSITIONS.get(acting_role, {}).get(current_status, set())
        if new_status not in allowed:
            raise HTTPException(
                status_code=400,
                detail=f"Cannot transition booking from '{current_status}' to '{new_status}' as {acting_role}.",
            )

        now = db.utc_now()
        next_date = booking["scheduled_date"]
        next_time = booking["scheduled_time"]
        if acting_role == "provider":
            if slot_date is not None and str(slot_date).strip():
                next_date = str(slot_date).strip()
                try:
                    date.fromisoformat(next_date)
                except ValueError:
                    raise HTTPException(status_code=400, detail="Assigned slot date must be in YYYY-MM-DD format.")
            if slot_time is not None and str(slot_time).strip():
                next_time = str(slot_time).strip()
                try:
                    dt_time.fromisoformat(next_time)
                except ValueError:
                    raise HTTPException(status_code=400, detail="Assigned slot time must be in HH:MM format.")

            note_val = str(provider_note).strip() if provider_note is not None else booking["provider_note"]
            next_stage = booking["tracking_stage"]
            next_eta = booking["eta_minutes"]
            next_track_at = booking["tracking_updated_at"]
            if new_status == "completed":
                next_stage = "completed"
                next_eta = 0
                next_track_at = now
            elif new_status == "in_progress" and next_stage in ("scheduled", "on_the_way", "nearby"):
                next_stage = "arrived"
                next_eta = 0
                next_track_at = now
            conn.execute(
                """
                UPDATE bookings
                SET status = ?, provider_note = ?, scheduled_date = ?, scheduled_time = ?,
                    tracking_stage = ?, eta_minutes = ?, tracking_updated_at = ?, updated_at = ?
                WHERE id = ?
                """,
                (new_status, note_val, next_date, next_time, next_stage, next_eta, next_track_at, now, booking_id),
            )
        else:
            conn.execute(
                "UPDATE bookings SET status = ?, updated_at = ? WHERE id = ?",
                (new_status, now, booking_id),
            )

        updated = conn.execute(
            """
            SELECT
                b.*,
                s.title AS service_title,
                s.category AS service_category,
                s.price AS service_price,
                s.price_unit AS service_price_unit,
                c.name AS customer_name,
                p.name AS provider_name,
                p.location AS provider_location
            FROM bookings b
            JOIN services s ON s.id = b.service_id
            JOIN users c ON c.id = b.customer_id
            JOIN users p ON p.id = b.provider_id
            WHERE b.id = ?
            """,
            (booking_id,),
        ).fetchone()
        result = dict(updated)
        result["my_role_in_booking"] = acting_role
        result["allowed_transitions"] = sorted(
            db.VALID_TRANSITIONS.get(acting_role, {}).get(result["status"], set())
        )
        return JSONResponse({"booking": result})


async def update_booking_tracking(request: Request) -> JSONResponse:
    booking_id = int(request.path_params["booking_id"])
    data = await read_json(request)
    stage = str(data.get("tracking_stage", "")).strip().lower()
    current_loc = str(data.get("provider_current_location", "")).strip()
    raw_eta = data.get("eta_minutes")

    if stage not in db.TRACKING_STAGES:
        raise HTTPException(
            status_code=400,
            detail=f"tracking_stage must be one of: {', '.join(db.TRACKING_STAGES)}.",
        )

    eta_minutes: int | None = None
    if raw_eta is not None and str(raw_eta).strip() != "":
        try:
            eta_minutes = int(raw_eta)
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="eta_minutes must be an integer.")
        if eta_minutes < 0:
            raise HTTPException(status_code=400, detail="eta_minutes cannot be negative.")
    if stage in ("arrived", "completed"):
        eta_minutes = 0

    with db.get_conn() as conn:
        actor = get_actor(request, conn, data)
        booking = conn.execute("SELECT * FROM bookings WHERE id = ?", (booking_id,)).fetchone()
        if booking is None:
            raise HTTPException(status_code=404, detail="Booking not found.")
        if booking["provider_id"] != actor["id"]:
            raise HTTPException(status_code=403, detail="Only the assigned provider can update arrival tracking.")
        if booking["status"] not in ("accepted", "in_progress"):
            raise HTTPException(
                status_code=400,
                detail="Location tracking is available once a booking is accepted or in progress.",
            )

        now = db.utc_now()
        loc_val = current_loc or booking["provider_current_location"] or actor["location"]
        conn.execute(
            """
            UPDATE bookings
            SET tracking_stage = ?, provider_current_location = ?, eta_minutes = ?,
                tracking_updated_at = ?, updated_at = ?
            WHERE id = ?
            """,
            (stage, loc_val, eta_minutes, now, now, booking_id),
        )
        updated = conn.execute(
            """
            SELECT
                b.*,
                s.title AS service_title,
                s.category AS service_category,
                s.price AS service_price,
                s.price_unit AS service_price_unit,
                c.name AS customer_name,
                p.name AS provider_name,
                p.location AS provider_location
            FROM bookings b
            JOIN services s ON s.id = b.service_id
            JOIN users c ON c.id = b.customer_id
            JOIN users p ON p.id = b.provider_id
            WHERE b.id = ?
            """,
            (booking_id,),
        ).fetchone()
        result = dict(updated)
        result["my_role_in_booking"] = "provider"
        result["allowed_transitions"] = sorted(
            db.VALID_TRANSITIONS.get("provider", {}).get(result["status"], set())
        )
        return JSONResponse({"booking": result})


async def list_reviews(request: Request) -> JSONResponse:
    qp = request.query_params
    service_id = qp.get("service_id")
    provider_id = qp.get("provider_id")
    clauses: list[str] = []
    params: list[Any] = []
    if service_id:
        clauses.append("r.service_id = ?")
        params.append(int(service_id))
    if provider_id:
        clauses.append("r.provider_id = ?")
        params.append(int(provider_id))
    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""

    with db.get_conn() as conn:
        rows = conn.execute(
            f"""
            SELECT r.*, u.name AS customer_name, s.title AS service_title
            FROM reviews r
            JOIN users u ON u.id = r.customer_id
            JOIN services s ON s.id = r.service_id
            {where_sql}
            ORDER BY r.id DESC
            """,
            params,
        ).fetchall()
    return JSONResponse({"reviews": [dict(r) for r in rows]})


async def create_review(request: Request) -> JSONResponse:
    data = await read_json(request)
    with db.get_conn() as conn:
        actor = get_actor(request, conn, data)

        try:
            booking_id = int(data.get("booking_id"))
            rating = int(data.get("rating"))
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="Valid booking_id and integer rating (1-5) are required.")

        comment = str(data.get("comment", "")).strip()
        if rating < 1 or rating > 5:
            raise HTTPException(status_code=400, detail="Rating must be between 1 and 5.")

        booking = conn.execute("SELECT * FROM bookings WHERE id = ?", (booking_id,)).fetchone()
        if booking is None:
            raise HTTPException(status_code=404, detail="Booking not found.")
        if booking["customer_id"] != actor["id"]:
            raise HTTPException(status_code=403, detail="You can only review your own bookings.")
        if booking["status"] != "completed":
            raise HTTPException(status_code=400, detail="You can only review completed bookings.")

        existing = conn.execute("SELECT id FROM reviews WHERE booking_id = ?", (booking_id,)).fetchone()
        if existing is not None:
            raise HTTPException(status_code=409, detail="A review has already been submitted for this booking.")

        now = db.utc_now()
        cur = conn.execute(
            """
            INSERT INTO reviews (booking_id, service_id, provider_id, customer_id, rating, comment, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (booking_id, booking["service_id"], booking["provider_id"], actor["id"], rating, comment, now),
        )
        rev = conn.execute(
            """
            SELECT r.*, u.name AS customer_name, s.title AS service_title
            FROM reviews r
            JOIN users u ON u.id = r.customer_id
            JOIN services s ON s.id = r.service_id
            WHERE r.id = ?
            """,
            (cur.lastrowid,),
        ).fetchone()
        return JSONResponse({"review": dict(rev)}, status_code=201)


async def http_exception_handler(request: Request, exc: HTTPException) -> JSONResponse:
    return JSONResponse({"detail": exc.detail}, status_code=exc.status_code)


async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    return JSONResponse({"detail": "An unexpected server error occurred."}, status_code=500)


routes = [
    Route("/", serve_index, methods=["GET"]),
    Route("/api/health", api_health, methods=["GET"]),
    Route("/api/meta", api_meta, methods=["GET"]),
    Route("/api/users", list_users, methods=["GET"]),
    Route("/api/users", create_user, methods=["POST"]),
    Route("/api/login", login_user, methods=["POST"]),
    Route("/api/users/{user_id:int}", get_user, methods=["GET"]),
    Route("/api/users/{user_id:int}", update_user, methods=["PATCH"]),
    Route("/api/services", list_services, methods=["GET"]),
    Route("/api/services", create_service, methods=["POST"]),
    Route("/api/services/{service_id:int}", get_service, methods=["GET"]),
    Route("/api/services/{service_id:int}", update_service, methods=["PATCH"]),
    Route("/api/services/{service_id:int}", delete_service, methods=["DELETE"]),
    Route("/api/bookings", list_bookings, methods=["GET"]),
    Route("/api/bookings", create_booking, methods=["POST"]),
    Route("/api/bookings/{booking_id:int}/status", update_booking_status, methods=["PATCH"]),
    Route("/api/bookings/{booking_id:int}/tracking", update_booking_tracking, methods=["PATCH"]),
    Route("/api/reviews", list_reviews, methods=["GET"]),
    Route("/api/reviews", create_review, methods=["POST"]),
    Mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static"),
]

app = Starlette(
    debug=False,
    routes=routes,
    lifespan=lifespan,
    exception_handlers={
        HTTPException: http_exception_handler,
        Exception: unhandled_exception_handler,
    },
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)
