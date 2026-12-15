"""SQLite database initialization, seeding, and data-access helpers."""

from __future__ import annotations

import hashlib
import hmac
import os
import secrets
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

DEFAULT_DB_PATH = Path(__file__).resolve().parent.parent / "data" / "local_services.db"
DEFAULT_DEMO_PASSWORD = "demo123"

CATEGORIES = [
    "Tutoring",
    "Electrical",
    "Plumbing",
    "Auto Mechanic",
    "Carpentry",
    "Appliance Repair",
    "Cleaning",
]

LOCATIONS = [
    "Downtown",
    "Northside",
    "West End",
    "Midtown",
    "Oakwood",
    "Harborview",
]

VALID_TRANSITIONS: dict[str, dict[str, set[str]]] = {
    "provider": {
        "pending": {"accepted", "rejected"},
        "accepted": {"accepted", "in_progress", "completed", "cancelled"},
        "in_progress": {"in_progress", "completed", "cancelled"},
    },
    "customer": {
        "pending": {"cancelled"},
        "accepted": {"cancelled"},
    },
}


def utc_now() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def hash_password(password: str, salt: str | None = None) -> str:
    salt_hex = salt or secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt_hex.encode("utf-8"), 100_000).hex()
    return f"{salt_hex}${digest}"


def verify_password(password: str, stored_hash: str) -> bool:
    if not stored_hash or "$" not in stored_hash:
        return False
    salt_hex, expected_digest = stored_hash.split("$", 1)
    actual = hash_password(password, salt_hex).split("$", 1)[1]
    return hmac.compare_digest(actual, expected_digest)


def get_db_path() -> Path:
    env_path = os.environ.get("LOCAL_SERVICES_DB")
    if env_path:
        return Path(env_path)
    return DEFAULT_DB_PATH


@contextmanager
def get_conn(db_path: Path | None = None) -> Iterator[sqlite3.Connection]:
    path = db_path or get_db_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db(db_path: Path | None = None, seed: bool = True) -> None:
    """Create database tables if missing and optionally populate sample data."""
    with get_conn(db_path) as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                email TEXT UNIQUE NOT NULL,
                role TEXT NOT NULL CHECK(role IN ('customer', 'provider', 'both')),
                phone TEXT NOT NULL DEFAULT '',
                location TEXT NOT NULL DEFAULT '',
                bio TEXT NOT NULL DEFAULT '',
                specialty TEXT NOT NULL DEFAULT '',
                experience_years INTEGER NOT NULL DEFAULT 0,
                password_hash TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS services (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                provider_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                title TEXT NOT NULL,
                category TEXT NOT NULL,
                description TEXT NOT NULL,
                price REAL NOT NULL CHECK(price >= 0),
                price_unit TEXT NOT NULL DEFAULT 'hr',
                location TEXT NOT NULL,
                availability TEXT NOT NULL DEFAULT 'Mon-Sat, 9 AM - 6 PM',
                is_active INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS bookings (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                service_id INTEGER NOT NULL REFERENCES services(id) ON DELETE CASCADE,
                customer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                provider_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                scheduled_date TEXT NOT NULL,
                scheduled_time TEXT NOT NULL,
                address TEXT NOT NULL,
                notes TEXT NOT NULL DEFAULT '',
                status TEXT NOT NULL DEFAULT 'pending'
                    CHECK(status IN ('pending', 'accepted', 'rejected', 'in_progress', 'completed', 'cancelled')),
                provider_note TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS reviews (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                booking_id INTEGER UNIQUE NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
                service_id INTEGER NOT NULL REFERENCES services(id) ON DELETE CASCADE,
                provider_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                customer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
                comment TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL
            );
            """
        )

        # Ensure older DB files gain password_hash column cleanly
        cols = {r["name"] for r in conn.execute("PRAGMA table_info(users)").fetchall()}
        if "password_hash" not in cols:
            conn.execute("ALTER TABLE users ADD COLUMN password_hash TEXT NOT NULL DEFAULT ''")

        # Upgrade CHECK constraint on users.role to allow 'both' if created with old schema
        tbl_sql_row = conn.execute(
            "SELECT sql FROM sqlite_master WHERE type='table' AND name='users'"
        ).fetchone()
        if tbl_sql_row and "'both'" not in (tbl_sql_row["sql"] or ""):
            conn.execute("PRAGMA foreign_keys = OFF;")
            conn.executescript(
                """
                CREATE TABLE users_new (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL,
                    email TEXT UNIQUE NOT NULL,
                    role TEXT NOT NULL CHECK(role IN ('customer', 'provider', 'both')),
                    phone TEXT NOT NULL DEFAULT '',
                    location TEXT NOT NULL DEFAULT '',
                    bio TEXT NOT NULL DEFAULT '',
                    specialty TEXT NOT NULL DEFAULT '',
                    experience_years INTEGER NOT NULL DEFAULT 0,
                    password_hash TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL
                );
                INSERT INTO users_new (id, name, email, role, phone, location, bio, specialty, experience_years, password_hash, created_at)
                SELECT id, name, email, role, phone, location, bio, specialty, experience_years, password_hash, created_at FROM users;
                DROP TABLE users;
                ALTER TABLE users_new RENAME TO users;
                """
            )
            conn.execute("PRAGMA foreign_keys = ON;")

        if seed:
            count = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]
            if count == 0:
                _seed_sample_data(conn)

        # Backfill any seeded/legacy users missing a password hash with the demo password
        demo_hash = hash_password(DEFAULT_DEMO_PASSWORD)
        conn.execute("UPDATE users SET password_hash = ? WHERE password_hash = ''", (demo_hash,))


def _seed_sample_data(conn: sqlite3.Connection) -> None:
    now = utc_now()
    users = [
        # Customers
        ("Maya Lin", "maya.lin@example.com", "customer", "555-0101", "Downtown",
         "Homeowner looking for reliable maintenance and tutoring services.", "", 0, now),
        ("Arjun Patel", "arjun.patel@example.com", "customer", "555-0102", "Northside",
         "Busy parent and commuter needing quick auto and home repair help.", "", 0, now),
        # Providers
        ("Elena Vance", "elena.vance@example.com", "provider", "555-0201", "Downtown",
         "Licensed master electrician specializing in residential diagnostics, panel upgrades, and smart-home wiring.",
         "Master Electrician", 9, now),
        ("Marcus Cole", "marcus.cole@example.com", "provider", "555-0202", "Northside",
         "Certified residential plumber focused on leak detection, pipe repair, and water heater service.",
         "Licensed Plumber", 11, now),
        ("Dr. Priya Nair", "priya.nair@example.com", "provider", "555-0203", "Midtown",
         "STEM educator offering 1-on-1 tutoring in Calculus, Physics, and AP Computer Science.",
         "Academic Tutor", 7, now),
        ("Samir Khan", "samir.khan@example.com", "provider", "555-0204", "West End",
         "ASE-certified mobile mechanic providing diagnostics, brake service, and battery replacement at your driveway.",
         "Auto Mechanic", 8, now),
        ("Clara Morales", "clara.morales@example.com", "provider", "555-0205", "Oakwood",
         "Custom carpenter and handyperson for cabinetry, shelving, door alignment, and appliance installation.",
         "Carpenter & Handyperson", 6, now),
    ]
    conn.executemany(
        """
        INSERT INTO users (name, email, role, phone, location, bio, specialty, experience_years, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        users,
    )

    # Map emails to IDs
    rows = conn.execute("SELECT id, email FROM users").fetchall()
    uid = {r["email"]: r["id"] for r in rows}

    services = [
        (uid["elena.vance@example.com"], "Home Electrical Troubleshooting & Outlet Repair", "Electrical",
         "Circuit breaker diagnostics, GFCI outlet installation, ceiling fan mounting, and safety inspections.",
         75.0, "hr", "Downtown", "Mon-Sat, 8 AM - 6 PM", 1, now),
        (uid["elena.vance@example.com"], "EV Charger & Smart Panel Installation", "Electrical",
         "Level-2 home EV charger installation and load calculation check with full code compliance.",
         220.0, "visit", "Midtown", "Tue-Sat, 9 AM - 5 PM", 1, now),
        (uid["marcus.cole@example.com"], "Emergency Leak Repair & Drain Clearing", "Plumbing",
         "Fast repair for leaking faucets, burst pipes, clogged sinks, and toilet valve replacements.",
         80.0, "hr", "Northside", "Daily, 7 AM - 8 PM", 1, now),
        (uid["marcus.cole@example.com"], "Water Heater Tune-Up & Thermostat Fix", "Plumbing",
         "Tank flushing, anode rod inspection, and pilot/thermostat repair for gas and electric heaters.",
         110.0, "visit", "Oakwood", "Mon-Fri, 8 AM - 5 PM", 1, now),
        (uid["priya.nair@example.com"], "High School & College Math / Physics Tutoring", "Tutoring",
         "Personalized 60-minute sessions covering Algebra, Calculus, Mechanics, and exam preparation.",
         55.0, "session", "Midtown", "Mon-Sat, 3 PM - 8 PM", 1, now),
        (uid["priya.nair@example.com"], "Python & Data Structures Coding Mentorship", "Tutoring",
         "Hands-on programming coaching for beginners and CS students, in-person or local library.",
         65.0, "session", "Downtown", "Tue-Sun, 10 AM - 7 PM", 1, now),
        (uid["samir.khan@example.com"], "Mobile Brake Pad & Rotor Inspection", "Auto Mechanic",
         "On-site brake pad replacement, rotor check, and brake fluid top-up right at your home or office.",
         95.0, "visit", "West End", "Mon-Sat, 8 AM - 6 PM", 1, now),
        (uid["samir.khan@example.com"], "Check-Engine Diagnostics & Battery Service", "Auto Mechanic",
         "OBD-II full system scan, alternator testing, and battery replacement without towing.",
         60.0, "visit", "Northside", "Mon-Sun, 9 AM - 7 PM", 1, now),
        (uid["clara.morales@example.com"], "Custom Shelving, Doors & Furniture Assembly", "Carpentry",
         "Precision wall-mounted shelving, sticky door adjustments, trim repair, and flat-pack assembly.",
         65.0, "hr", "Oakwood", "Mon-Fri, 9 AM - 5 PM", 1, now),
        (uid["clara.morales@example.com"], "Kitchen & Laundry Appliance Hookup", "Appliance Repair",
         "Washer/dryer leveling, dishwasher hookups, and minor thermostat or belt diagnostics.",
         70.0, "visit", "Harborview", "Tue-Sat, 9 AM - 6 PM", 1, now),
    ]
    conn.executemany(
        """
        INSERT INTO services (provider_id, title, category, description, price, price_unit, location, availability, is_active, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        services,
    )

    svc_rows = conn.execute("SELECT id, title, provider_id FROM services").fetchall()
    svc_by_title = {r["title"]: (r["id"], r["provider_id"]) for r in svc_rows}

    maya = uid["maya.lin@example.com"]
    arjun = uid["arjun.patel@example.com"]

    s1_id, s1_p = svc_by_title["Home Electrical Troubleshooting & Outlet Repair"]
    s2_id, s2_p = svc_by_title["Emergency Leak Repair & Drain Clearing"]
    s3_id, s3_p = svc_by_title["High School & College Math / Physics Tutoring"]
    s4_id, s4_p = svc_by_title["Check-Engine Diagnostics & Battery Service"]

    bookings = [
        (s1_id, maya, s1_p, "2026-12-10", "10:00", "412 Maple Ave, Downtown",
         "Two bedroom outlets stopped working after tripping the breaker.",
         "completed", "Replaced worn GFCI outlet and verified circuit load.", now, now),
        (s3_id, maya, s3_p, "2026-12-18", "16:30", "412 Maple Ave, Downtown",
         "AP Calculus limits and derivatives review before finals.",
         "pending", "", now, now),
        (s2_id, arjun, s2_p, "2026-12-16", "14:00", "89 Pine Rd, Northside",
         "Kitchen sink P-trap has a slow drip underneath.",
         "accepted", "Confirmed for 2 PM. Bringing replacement compression washers.", now, now),
        (s4_id, arjun, s4_p, "2026-12-08", "11:00", "89 Pine Rd, Northside",
         "Check-engine light came on yesterday morning.",
         "completed", "Cleared P0455 code and replaced loose gas cap seal.", now, now),
    ]
    conn.executemany(
        """
        INSERT INTO bookings (service_id, customer_id, provider_id, scheduled_date, scheduled_time, address, notes, status, provider_note, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        bookings,
    )

    completed_bookings = conn.execute(
        "SELECT id, service_id, provider_id, customer_id FROM bookings WHERE status = 'completed' ORDER BY id"
    ).fetchall()
    if len(completed_bookings) >= 2:
        b1, b2 = completed_bookings[0], completed_bookings[1]
        reviews = [
            (b1["id"], b1["service_id"], b1["provider_id"], b1["customer_id"], 5,
             "Elena arrived on time, diagnosed the GFCI fault in minutes, and explained everything clearly.", now),
            (b2["id"], b2["service_id"], b2["provider_id"], b2["customer_id"], 5,
             "Samir saved me a trip to the shop! Honest pricing and quick OBD scan right in my driveway.", now),
        ]
        conn.executemany(
            """
            INSERT INTO reviews (booking_id, service_id, provider_id, customer_id, rating, comment, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            reviews,
        )


def row_to_dict(row: sqlite3.Row | None) -> dict[str, Any] | None:
    if row is None:
        return None
    return dict(row)
