# Runbook: Offline POS Device Not Syncing

1. **Check device status bar:** On the POS, tap the top-bar status pill (`Offline since ...` / `Needs attention (n)`).
2. **If `Needs attention (n)`:**
   - Read the exact server rejection reason in the **Offline Sync Panel**.
   - **Invoice sequence gap (`INVOICE_GAP`):** Check Dashboard -> `/app/sync` -> **Offline Sync Review Queue** to confirm whether an offline bill was skipped or duplicated, then click **Retry** (or **Dismiss** after recording resolution).
   - **Command older than 48 hours:** Server rejects commands > 48h old. Enter those bills manually as a correction/adjustment in the Dashboard with a manager note.
3. **If `Offline since ...` while internet works:**
   - Verify `https://api.<domain>/health` loads in Chrome on the terminal.
   - Check Dashboard -> `/app/sync` to confirm the device is **Active** (not **Revoked**).
   - **Rule 64:** Never clear browser data, log out, or unregister the device while queued commands remain.
