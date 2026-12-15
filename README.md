# NeighbourCraft — Local Service Booking Platform

**Selected Problem Statement:** `02. Local Service Booking Platform` (Beginner–Intermediate)  
**Repository URL:** https://github.com/athirasivarajan117-byte/neighbour

---

## 1. Solution Description & Key Features

People often struggle to discover trustworthy local tradespeople and coordinate appointment statuses reliably. **NeighbourCraft** is a connected, full-stack web application that bridges **Customers** and **Local Service Providers** (tutors, electricians, plumbers, auto mechanics, carpenters, and appliance repair specialists) with persistent end-to-end booking management.

### Key Features
- **Customer, Provider & Dual-Role Profiles**: Pre-seeded synthetic profiles and registration as Customer, Service Provider, or Both, with seamless **Customer Mode ↔ Provider Mode** switching so providers can also book other providers.
- **Create & Browse Service Listings**: Providers can publish, edit, pause/activate, and delete service listings; customers can browse rich listing cards and inspect provider bios, experience, phone contacts, and reviews.
- **Find a Provider & Multi-Filter Discovery**: Filter both services and the **Providers** directory by category, neighborhood/location, or keyword, and sort by rating, price, or newest.
- **Login-to-Book & Booking Requests**: Guests see **Login to Book** and are guided smoothly into the booking request form after signing in with email/password (`PBKDF2` hashed passwords).
- **Provider Customer Slotting & Persistent Status Tracking**: Providers can **Accept & Slot** or reschedule confirmed date/time slots for customers who booked them, and all booking statuses (`pending`, `accepted`, `rejected`, `in_progress`, `completed`, `cancelled`) are validated and persisted in SQLite across page reloads and server restarts.
- **Ratings & Verified Reviews**: Customers can rate (`1–5` stars) and review `completed` bookings; ratings dynamically update service and provider averages.

---

## 2. Architecture & Technology Stack

| Layer | Technology | Responsibility |
| --- | --- | --- |
| **Frontend** | HTML5, CSS3, Vanilla JavaScript (`app/static/`) | Responsive desktop & mobile SPA with profile switcher, search/filter UI, validated forms, modals, and toast feedback |
| **Backend** | Python 3.11, **Starlette**, **Uvicorn** (`app/main.py`) | REST JSON API, input validation, role-based ownership checks, booking transition state machine, and static serving |
| **Database** | **SQLite** via Python `sqlite3` (`app/db.py`) | Relational persistence (`users`, `services`, `bookings`, `reviews`) with foreign keys and automatic synthetic seeding |
| **Testing** | Python `unittest` + Starlette `TestClient` (`tests/test_api.py`) | Automated end-to-end API, authorization, and restart-persistence verification |

---

## 3. Database Schema & Persistence Details

SQLite database file location: `data/local_services.db` (overrideable via `LOCAL_SERVICES_DB` environment variable). Foreign keys are enforced via `PRAGMA foreign_keys = ON;`.

- **`users`**: `id`, `name`, `email` (UNIQUE), `role` (`customer` | `provider` | `both`), `phone`, `location`, `bio`, `specialty`, `experience_years`, `password_hash`, `created_at`
- **`services`**: `id`, `provider_id` (FK → `users.id`), `title`, `category`, `description`, `price` (₹), `price_unit`, `location`, `availability`, `is_active`, `created_at`
- **`bookings`**: `id`, `service_id` (FK → `services.id`), `customer_id` (FK → `users.id`), `provider_id` (FK → `users.id`), `scheduled_date`, `scheduled_time`, `address`, `notes`, `status`, `provider_note`, `tracking_stage`, `provider_current_location`, `eta_minutes`, `tracking_updated_at`, `created_at`, `updated_at`
- **`reviews`**: `id`, `booking_id` (UNIQUE FK → `bookings.id`), `service_id` (FK → `services.id`), `provider_id` (FK → `users.id`), `customer_id` (FK → `users.id`), `rating` (`1–5`), `comment`, `created_at`

---

## 4. REST API Endpoints

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Health check |
| `GET` | `/api/meta` | Supported categories, locations, and valid booking status transitions |
| `POST` | `/api/login` | Authenticate user with email & password |
| `GET` / `POST` | `/api/users` | List or filter providers (`?role=provider&category=...`), or register a new profile |
| `GET` / `PATCH` | `/api/users/{user_id}` | View profile details/stats or update own profile / enable dual-role (`X-User-Id`) |
| `GET` / `POST` | `/api/services` | Browse/search/filter services or publish a new provider listing |
| `GET` / `PATCH` / `DELETE` | `/api/services/{service_id}` | View service + reviews, or update/pause/delete own listing |
| `GET` / `POST` | `/api/bookings` | List role-scoped bookings (`?as_role=customer\|provider`) or submit a booking request |
| `PATCH` | `/api/bookings/{booking_id}/status` | Accept & slot customer, change slot, reject, start, complete, or cancel |
| `PATCH` | `/api/bookings/{booking_id}/tracking` | Update provider arrival stage (`scheduled`, `on_the_way`, `nearby`, `arrived`), checkpoint, and ETA |
| `GET` / `POST` | `/api/reviews` | List reviews or submit a rating & review for a completed booking |

---

## 5. Setup, Dependencies & Run Instructions

### Prerequisites
- Python 3.10+ (tested on Python 3.11.9)

### Install Dependencies
```bash
pip install -r requirements.txt
```
*(Uses `starlette`, `uvicorn`, and `httpx` for testing; no external database server or API keys required.)*

### Run the Application
```bash
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```
Open **http://127.0.0.1:8000** in your browser. On first launch, `data/local_services.db` is created and populated with synthetic sample providers, customers, services, bookings, and reviews.

### Run Automated Tests
```bash
python -m unittest discover -s tests -v
```

### Deploy for a Public Website Link (Render — Free Tier)
A `render.yaml` blueprint is included in the repository:
1. Go to https://render.com and sign in with GitHub.
2. Click **New + → Blueprint** (or **Web Service**) and connect `athirasivarajan117-byte/neighbour`.
3. Render automatically builds (`pip install -r requirements.txt`) and runs `uvicorn app.main:app --host 0.0.0.0 --port $PORT`, giving you a public link such as `https://neighbourcraft.onrender.com`.

---

## 6. Demo Walkthrough (End-to-End Flow)

1. **Browse & Filter Across Kerala**: Open `http://127.0.0.1:8000` (Guest mode). Filter by category (e.g., *Electrical* or *Tutoring*) or Kerala location (*Kochi*, *Kakkanad*, *Edappally*, *Thiruvananthapuram*, *Kozhikode*, *Thrissur*), or open **Providers → Find a Provider**.
2. **Login to Book**: Click **Login to Book** on a service card, click **Use Demo Customer** (`maya.lin@example.com` / `demo123`), and submit. The **Request Booking** form opens automatically.
3. **Dual-Role Mode & Customer Slotting**: Log in as a provider (e.g., *Elena Vance*, `elena.vance@example.com` / `demo123`). Use the **Customer Mode / Provider Mode** toggle to book other providers or switch to **Provider Mode → Customer Slots** to **Accept & Slot** customers, update **Arrival Location / ETA**, and mark jobs `completed`.
4. **Verify Persistence**: Refresh the browser or restart `uvicorn`; bookings, slotted times, arrival checkpoints, and reviews remain intact in SQLite.
5. **Rate & Review**: Switch back to *Maya Lin* and click **Leave Review** on a `completed` booking to update the service's average rating.

---

## 7. External Services, Data & AI Disclosure

- **External APIs / Paid Services**: None. All data and workflows run locally without external API keys, secrets, or real payment processing.
- **Data Privacy**: All seeded profiles, synthetic `+91 98470 xxxxx` phone numbers, `@example.com` emails, and Kerala sample addresses are 100% synthetic sample data.
- **AI Tool Disclosure**: Built with assistance from Antigravity (AI coding assistant) for initial scaffolding, API/database structure, frontend UI, and test suite generation. All team members should review `app/db.py`, `app/main.py`, `app/static/app.js`, and `tests/test_api.py` before presentation.

---

## 8. Team Members & Contributions

> Update this table with your 2–4 registered team members before submitting:

| Team Member | Role / Area | Key Contributions |
| --- | --- | --- |
| `<Member 1 Name>` | Frontend & UI/UX | Responsive layout, service discovery filters, booking & review modals |
| `<Member 2 Name>` | Backend API | Starlette REST endpoints, validation, booking state-transition rules |
| `<Member 3 Name>` | Database & Testing | SQLite schema, sample seed data, end-to-end persistence tests |
| `<Member 4 Name>` *(optional)* | Documentation & Demo | README, demo script, presentation & Q&A preparation |
