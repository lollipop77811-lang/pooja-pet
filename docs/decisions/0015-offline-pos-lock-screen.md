# 0015: Offline POS Lock-Screen PIN Verification

- **Status:** Accepted
- **Date:** 2026-12-09
- **Context:** POS terminals frequently lock due to idle timeout or cashier breaks while internet connectivity is temporarily unavailable. Staff must be able to unlock the terminal offline to continue billing without exposing raw PINs in browser storage.

## Decision
1. **Local PBKDF2 Verifier on Online Login:** When a staff member logs in online on a POS device, the browser computes a 256-bit salted PBKDF2-SHA256 hash (`100,000` iterations, random 16-byte salt) of their PIN via Web Crypto (`crypto.subtle`) and stores it in IndexedDB (`settings.offline_pin_verifiers`) alongside a cached snapshot of their `MeResponse` and `OutletSummary`.
2. **24-Hour TTL & Day-Close Eviction:** Each offline verifier is valid for 24 hours from the last online login on that device, and all offline verifiers on the device are cleared when a business day is closed.
3. **User Switching Trade-off:** A staff member who has not logged in online on that specific device in the last 24 hours cannot sign in while offline (`"Needs internet"`).

## Trade-offs & Consequences
- **Security vs. Availability:** Never storing plaintext PINs or long-lived JWTs in `localStorage` prevents offline credential extraction; limiting cached verifiers to 24 hours and clearing them at day close limits exposure if a staff member's access is revoked or a tablet is lost.
- **Limitation:** Shift handovers to a newly hired or newly assigned cashier while the outlet is completely offline require waiting for connectivity; operators are expected to have incoming shift staff sign in once while online or keep the active cashier unlocked/locked on their own profile.
