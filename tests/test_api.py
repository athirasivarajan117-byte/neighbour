"""End-to-end API and SQLite persistence tests for NeighbourCraft."""

from __future__ import annotations

import os
import tempfile
import unittest
from pathlib import Path

from starlette.testclient import TestClient

from app import db
from app.main import app


class LocalServiceBookingTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmpdir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tmpdir.name) / "test_local_services.db"
        os.environ["LOCAL_SERVICES_DB"] = str(self.db_path)
        db.init_db(self.db_path, seed=True)
        self.client = TestClient(app)

    def tearDown(self) -> None:
        self.client.close()
        os.environ.pop("LOCAL_SERVICES_DB", None)
        self.tmpdir.cleanup()

    def test_seeded_data_and_service_filtering(self) -> None:
        users_resp = self.client.get("/api/users")
        self.assertEqual(users_resp.status_code, 200)
        users = users_resp.json()["users"]
        self.assertGreaterEqual(len(users), 7)

        # Filter by category
        plumbing = self.client.get("/api/services?category=Plumbing").json()["services"]
        self.assertGreaterEqual(len(plumbing), 2)
        self.assertTrue(all(s["category"] == "Plumbing" for s in plumbing))

        # Filter by location
        kochi = self.client.get("/api/services?location=Kochi").json()["services"]
        self.assertGreaterEqual(len(kochi), 2)
        self.assertTrue(all("Kochi" in s["location"] for s in kochi))

        # Keyword search
        calc = self.client.get("/api/services?q=Calculus").json()["services"]
        self.assertEqual(len(calc), 1)
        self.assertEqual(calc[0]["category"], "Tutoring")

    def test_profile_creation_and_update_permissions(self) -> None:
        cust = self.client.post(
            "/api/users",
            json={
                "name": "Nina Brooks",
                "email": "nina.brooks@example.com",
                "role": "customer",
                "phone": "+91 98470 33001",
                "location": "Kozhikode",
                "bio": "Looking for tutoring.",
            },
        )
        self.assertEqual(cust.status_code, 201)
        cust_id = cust.json()["user"]["id"]

        prov = self.client.post(
            "/api/users",
            json={
                "name": "Owen Reyes",
                "email": "owen.reyes@example.com",
                "role": "provider",
                "phone": "+91 98470 33002",
                "location": "Kozhikode",
                "specialty": "Solar & Electrical Tech",
                "experience_years": 5,
            },
        )
        self.assertEqual(prov.status_code, 201)
        prov_id = prov.json()["user"]["id"]

        # Own edit succeeds
        upd = self.client.patch(
            f"/api/users/{cust_id}",
            headers={"X-User-Id": str(cust_id)},
            json={"phone": "+91 98470 99999"},
        )
        self.assertEqual(upd.status_code, 200)
        self.assertEqual(upd.json()["user"]["phone"], "+91 98470 99999")

        # Cross-user edit fails
        forbidden = self.client.patch(
            f"/api/users/{prov_id}",
            headers={"X-User-Id": str(cust_id)},
            json={"phone": "000-0000"},
        )
        self.assertEqual(forbidden.status_code, 403)

    def test_login_and_password_security(self) -> None:
        # Seeded user can log in with default demo password
        demo_login = self.client.post(
            "/api/login",
            json={"email": "maya.lin@example.com", "password": db.DEFAULT_DEMO_PASSWORD},
        )
        self.assertEqual(demo_login.status_code, 200)
        self.assertEqual(demo_login.json()["user"]["email"], "maya.lin@example.com")
        self.assertNotIn("password_hash", demo_login.json()["user"])

        # Custom password registration + login
        reg = self.client.post(
            "/api/users",
            json={
                "name": "Sam Reed",
                "email": "sam.reed@example.com",
                "role": "customer",
                "password": "mysecret99",
                "location": "Kochi",
            },
        )
        self.assertEqual(reg.status_code, 201)
        self.assertNotIn("password_hash", reg.json()["user"])

        good_login = self.client.post(
            "/api/login",
            json={"email": "sam.reed@example.com", "password": "mysecret99"},
        )
        self.assertEqual(good_login.status_code, 200)
        self.assertEqual(good_login.json()["user"]["name"], "Sam Reed")

        bad_login = self.client.post(
            "/api/login",
            json={"email": "sam.reed@example.com", "password": "wrongpassword"},
        )
        self.assertEqual(bad_login.status_code, 401)

    def test_dual_role_booking_and_provider_slotting(self) -> None:
        # Provider can also book another provider's service and slot their own customers
        p1 = self.client.post(
            "/api/users",
            json={
                "name": "Ravi Electric",
                "email": "ravi.elec@example.com",
                "role": "provider",
                "location": "Kochi",
                "specialty": "Electrician",
            },
        ).json()["user"]["id"]

        p2 = self.client.post(
            "/api/users",
            json={
                "name": "Lina Tutor",
                "email": "lina.tutor@example.com",
                "role": "both",
                "location": "Kakkanad",
                "specialty": "Physics Tutor",
            },
        ).json()["user"]["id"]

        svc_lina = self.client.post(
            "/api/services",
            headers={"X-User-Id": str(p2)},
            json={
                "title": "Physics Exam Prep",
                "category": "Tutoring",
                "description": "1-on-1 physics coaching.",
                "price": 60,
                "location": "Kakkanad",
            },
        )
        self.assertEqual(svc_lina.status_code, 201)
        svc_id = svc_lina.json()["service"]["id"]

        # Provider p1 books Lina's tutoring service (acting in customer mode)
        book = self.client.post(
            "/api/bookings",
            headers={"X-User-Id": str(p1)},
            json={
                "service_id": svc_id,
                "scheduled_date": "2026-12-24",
                "scheduled_time": "10:00",
                "address": "12 Oak St, Downtown",
                "notes": "Need mechanics review",
            },
        )
        self.assertEqual(book.status_code, 201)
        bid = book.json()["booking"]["id"]

        # Cannot book own service
        self_book = self.client.post(
            "/api/bookings",
            headers={"X-User-Id": str(p2)},
            json={
                "service_id": svc_id,
                "scheduled_date": "2026-12-24",
                "scheduled_time": "11:00",
                "address": "12 Oak St",
            },
        )
        self.assertEqual(self_book.status_code, 400)

        # Lina accepts & assigns confirmed customer slot time (15:30)
        slot_resp = self.client.patch(
            f"/api/bookings/{bid}/status",
            headers={"X-User-Id": str(p2)},
            json={
                "status": "accepted",
                "scheduled_date": "2026-12-25",
                "scheduled_time": "15:30",
                "provider_note": "Slotted for 3:30 PM on Dec 25.",
            },
        )
        self.assertEqual(slot_resp.status_code, 200)
        self.assertEqual(slot_resp.json()["booking"]["scheduled_date"], "2026-12-25")
        self.assertEqual(slot_resp.json()["booking"]["scheduled_time"], "15:30")

        # Customer-mode bookings visible for p1 via as_role=customer
        p1_outgoing = self.client.get(
            "/api/bookings?as_role=customer",
            headers={"X-User-Id": str(p1)},
        ).json()["bookings"]
        self.assertEqual(len(p1_outgoing), 1)
        self.assertEqual(p1_outgoing[0]["scheduled_time"], "15:30")

        # Provider-filter endpoint finds Lina by category & location
        found_provs = self.client.get(
            "/api/users?role=provider&category=Tutoring&location=Kakkanad"
        ).json()["users"]
        self.assertTrue(any(u["id"] == p2 for u in found_provs))

        # Provider updates arrival & location tracking; customer sees updated location & ETA
        bad_track = self.client.patch(
            f"/api/bookings/{bid}/tracking",
            headers={"X-User-Id": str(p1)},
            json={"tracking_stage": "on_the_way", "provider_current_location": "Unauthorized", "eta_minutes": 10},
        )
        self.assertEqual(bad_track.status_code, 403)

        track = self.client.patch(
            f"/api/bookings/{bid}/tracking",
            headers={"X-User-Id": str(p2)},
            json={
                "tracking_stage": "on_the_way",
                "provider_current_location": "Near InfoPark Gate, Kakkanad",
                "eta_minutes": 12,
            },
        )
        self.assertEqual(track.status_code, 200)
        self.assertEqual(track.json()["booking"]["tracking_stage"], "on_the_way")
        self.assertEqual(track.json()["booking"]["eta_minutes"], 12)

        arrived = self.client.patch(
            f"/api/bookings/{bid}/tracking",
            headers={"X-User-Id": str(p2)},
            json={
                "tracking_stage": "arrived",
                "provider_current_location": "Arrived at 12 Oak St",
                "eta_minutes": 5,
            },
        )
        self.assertEqual(arrived.status_code, 200)
        self.assertEqual(arrived.json()["booking"]["tracking_stage"], "arrived")
        self.assertEqual(arrived.json()["booking"]["eta_minutes"], 0)

        p1_check = self.client.get(
            "/api/bookings?as_role=customer",
            headers={"X-User-Id": str(p1)},
        ).json()["bookings"]
        self.assertEqual(p1_check[0]["provider_current_location"], "Arrived at 12 Oak St")

    def test_full_booking_lifecycle_persistence_and_review(self) -> None:
        # 1. Create a provider and a customer
        prov_id = self.client.post(
            "/api/users",
            json={
                "name": "Tessa Park",
                "email": "tessa.park@example.com",
                "role": "provider",
                "location": "Kakkanad",
                "specialty": "Spanish Tutor",
                "experience_years": 4,
            },
        ).json()["user"]["id"]

        cust_id = self.client.post(
            "/api/users",
            json={
                "name": "Leo Grant",
                "email": "leo.grant@example.com",
                "role": "customer",
                "location": "Kakkanad",
            },
        ).json()["user"]["id"]

        # 2. Provider creates a service listing
        svc_resp = self.client.post(
            "/api/services",
            headers={"X-User-Id": str(prov_id)},
            json={
                "title": "Conversational Spanish Coaching",
                "category": "Tutoring",
                "description": "60-minute interactive speaking session.",
                "price": 50,
                "price_unit": "session",
                "location": "Kakkanad",
                "availability": "Mon-Fri, 4 PM - 8 PM",
            },
        )
        self.assertEqual(svc_resp.status_code, 201)
        service_id = svc_resp.json()["service"]["id"]

        # Customer cannot create a service listing
        bad_svc = self.client.post(
            "/api/services",
            headers={"X-User-Id": str(cust_id)},
            json={
                "title": "Unauthorized",
                "category": "Tutoring",
                "description": "Test",
                "price": 10,
                "location": "Kakkanad",
            },
        )
        self.assertEqual(bad_svc.status_code, 403)

        # 3. Customer submits booking request
        book_resp = self.client.post(
            "/api/bookings",
            headers={"X-User-Id": str(cust_id)},
            json={
                "service_id": service_id,
                "scheduled_date": "2026-12-20",
                "scheduled_time": "17:00",
                "address": "200 Oak St, Midtown",
                "notes": "Preparing for travel in January.",
            },
        )
        self.assertEqual(book_resp.status_code, 201)
        booking_id = book_resp.json()["booking"]["id"]
        self.assertEqual(book_resp.json()["booking"]["status"], "pending")

        # Cannot review before completion
        early_rev = self.client.post(
            "/api/reviews",
            headers={"X-User-Id": str(cust_id)},
            json={"booking_id": booking_id, "rating": 5, "comment": "Too early"},
        )
        self.assertEqual(early_rev.status_code, 400)

        # 4. Provider accepts -> starts -> completes booking
        acc = self.client.patch(
            f"/api/bookings/{booking_id}/status",
            headers={"X-User-Id": str(prov_id)},
            json={"status": "accepted", "provider_note": "See you at 5 PM!"},
        )
        self.assertEqual(acc.status_code, 200)
        self.assertEqual(acc.json()["booking"]["status"], "accepted")

        # Invalid backward transition (accepted -> pending) rejected
        bad_trans = self.client.patch(
            f"/api/bookings/{booking_id}/status",
            headers={"X-User-Id": str(prov_id)},
            json={"status": "pending"},
        )
        self.assertEqual(bad_trans.status_code, 400)

        comp = self.client.patch(
            f"/api/bookings/{booking_id}/status",
            headers={"X-User-Id": str(prov_id)},
            json={"status": "completed", "provider_note": "Great first session!"},
        )
        self.assertEqual(comp.status_code, 200)
        self.assertEqual(comp.json()["booking"]["status"], "completed")

        # 5. Verify persistence across a fresh TestClient instance
        with TestClient(app) as fresh_client:
            fetched = fresh_client.get(
                "/api/bookings",
                headers={"X-User-Id": str(cust_id)},
            ).json()["bookings"]
            match = [b for b in fetched if b["id"] == booking_id]
            self.assertEqual(len(match), 1)
            self.assertEqual(match[0]["status"], "completed")
            self.assertEqual(match[0]["provider_note"], "Great first session!")

        # 6. Customer submits rating & review
        rev = self.client.post(
            "/api/reviews",
            headers={"X-User-Id": str(cust_id)},
            json={"booking_id": booking_id, "rating": 5, "comment": "Very patient and helpful!"},
        )
        self.assertEqual(rev.status_code, 201)

        # Duplicate review rejected
        dup_rev = self.client.post(
            "/api/reviews",
            headers={"X-User-Id": str(cust_id)},
            json={"booking_id": booking_id, "rating": 4, "comment": "Duplicate"},
        )
        self.assertEqual(dup_rev.status_code, 409)

        # Service rating updated
        svc_detail = self.client.get(f"/api/services/{service_id}").json()["service"]
        self.assertEqual(svc_detail["review_count"], 1)
        self.assertEqual(svc_detail["avg_rating"], 5.0)

    def test_provider_reject_and_customer_cancel(self) -> None:
        services = self.client.get("/api/services").json()["services"]
        target_svc = services[0]
        users = self.client.get("/api/users?role=customer").json()["users"]
        cust_id = users[0]["id"]

        b1 = self.client.post(
            "/api/bookings",
            headers={"X-User-Id": str(cust_id)},
            json={
                "service_id": target_svc["id"],
                "scheduled_date": "2026-12-22",
                "scheduled_time": "09:00",
                "address": "101 River Rd",
            },
        ).json()["booking"]

        rej = self.client.patch(
            f"/api/bookings/{b1['id']}/status",
            headers={"X-User-Id": str(target_svc["provider_id"])},
            json={"status": "rejected", "provider_note": "Fully booked that morning."},
        )
        self.assertEqual(rej.status_code, 200)
        self.assertEqual(rej.json()["booking"]["status"], "rejected")

        b2 = self.client.post(
            "/api/bookings",
            headers={"X-User-Id": str(cust_id)},
            json={
                "service_id": target_svc["id"],
                "scheduled_date": "2026-12-23",
                "scheduled_time": "11:00",
                "address": "101 River Rd",
            },
        ).json()["booking"]

        can = self.client.patch(
            f"/api/bookings/{b2['id']}/status",
            headers={"X-User-Id": str(cust_id)},
            json={"status": "cancelled"},
        )
        self.assertEqual(can.status_code, 200)
        self.assertEqual(can.json()["booking"]["status"], "cancelled")

        # Invalid date format rejected cleanly with 400
        bad_date = self.client.post(
            "/api/bookings",
            headers={"X-User-Id": str(cust_id)},
            json={
                "service_id": target_svc["id"],
                "scheduled_date": "not-a-date",
                "scheduled_time": "11:00",
                "address": "101 River Rd",
            },
        )
        self.assertEqual(bad_date.status_code, 400)


if __name__ == "__main__":
    unittest.main()
