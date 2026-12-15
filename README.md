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

- **`users`**: `id`, `name`, `email` (UNIQUE), `role` (`customer` | `provider`), `phone`, `location`, `bio`, `specialty`, `experience_years`, `created_at`
- **`services`**: `id`, `provider_id` (FK → `users.id`), `title`, `category`, `description`, `price`, `price_unit`, `location`, `availability`, `is_active`, `created_at`
- **`bookings`**: `id`, `service_id` (FK → `services.id`), `customer_id` (FK → `users.id`), `provider_id` (FK → `users.id`), `scheduled_date`, `scheduled_time`, `address`, `notes`, `status`, `provider_note`, `created_at`, `updated_at`
- **`reviews`**: `id`, `booking_id` (UNIQUE FK → `bookings.id`), `service_id` (FK → `services.id`), `provider_id` (FK → `users.id`), `customer_id` (FK → `users.id`), `rating` (`1–5`), `comment`, `created_at`

---

## 4. REST API Endpoints

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Health check |
| `GET` | `/api/meta` | Supported categories, locations, and valid booking status transitions |
| `GET` / `POST` | `/api/users` | List profiles or create a new customer/provider profile |
| `GET` / `PATCH` | `/api/users/{user_id}` | View profile details/stats or update own profile (`X-User-Id`) |
| `GET` / `POST` | `/api/services` | Browse/search/filter services or publish a new provider listing |
| `GET` / `PATCH` / `DELETE` | `/api/services/{service_id}` | View service + reviews, or update/pause/delete own listing |
| `GET` / `POST` | `/api/bookings` | List role-scoped bookings or submit a new customer booking request |
| `PATCH` | `/api/bookings/{booking_id}/status` | Transition booking status (`accept`, `reject`, `in_progress`, `completed`, `cancelled`) |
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

---

## 6. Demo Walkthrough (End-to-End Flow)

1. **Browse & Filter**: Open `http://127.0.0.1:8000` as sample customer *Maya Lin*. Filter by category (e.g., *Electrical* or *Tutoring*) or neighborhood (e.g., *Downtown*).
2. **Submit Booking Request**: Click **Request Booking** on a listing, enter date/time/address/notes, and submit. The booking appears in **My Bookings** as `pending`.
3. **Provider Management**: Use the top-right **Profile Switcher** to switch to the corresponding provider (e.g., *Elena Vance*). Open **My Bookings**, click **Accept** (optionally adding a note), then **Start Job** → **Mark Completed**.
4. **Verify Persistence**: Refresh the browser or restart `uvicorn`; the updated status and provider note remain intact in SQLite.
5. **Rate & Review**: Switch back to *Maya Lin* and click **Leave Review** on the completed booking to update the service's average rating.

---

## 7. External Services, Data & AI Disclosure

- **External APIs / Paid Services**: None. All data and workflows run locally without external API keys, secrets, or real payment processing.
- **Data Privacy**: All seeded profiles, phone numbers (`555-xxxx`), emails (`@example.com`), and addresses are 100% synthetic sample data.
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
