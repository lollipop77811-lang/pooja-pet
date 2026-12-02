# POS Menu API Contract (Stage 2 → Stage 3)

Interactive OpenAPI/Swagger documentation for the menu module is served at **`GET /api/docs`** when `apps/api` is running.

Shared TypeScript response types live in `packages/shared-types` (`@restaurant-saas/shared-types`):
- `PosMenuResponse`
- `MenuVersionResponse`

---

## Endpoints

### 1. `GET /menu/pos?outletId=<uuid>&channel=<code>`

Returns the complete, non-archived menu snapshot for a single outlet and sales channel in one request.

- **Auth & Permissions**: Requires a valid JWT (OTP login or Cashier/Staff PIN login) with `order.create` or `menu.edit`.
- **Outlet Assignment**: Non-owner users must be assigned to `outletId` (checked via `user_outlet`); otherwise returns `403 Forbidden`. Cross-tenant `outletId` returns `404 Not Found`.
- **ETag / Conditional Request**:
  - Response includes `ETag: "menu-v<menuVersion>-<outletId>-<CHANNEL_CODE>"` and `Cache-Control: private, no-cache`.
  - Send `If-None-Match: <etag>` on subsequent fetches. If `menuVersion` has not changed, the API returns **`304 Not Modified`** with an empty body.

#### Example Response (`200 OK`)

```json
{
  "menuVersion": 14,
  "generatedAt": "2026-12-01T10:30:00.000Z",
  "categories": [
    { "id": "cat-uuid", "name": "Starters", "sortOrder": 0 }
  ],
  "items": [
    {
      "id": "item-uuid",
      "categoryId": "cat-uuid",
      "name": "Paneer Tikka",
      "description": "Chargrilled cottage cheese",
      "foodType": "VEG",
      "imageUrl": "http://localhost:9000/menu-images/tenant-uuid/menu/photo.webp",
      "sortOrder": 0,
      "isAvailable": true,
      "taxRateBp": 500,
      "variants": [
        { "id": "var-half-uuid", "name": "Half", "pricePaise": 22000 },
        { "id": "var-full-uuid", "name": "Full", "pricePaise": 38000 }
      ],
      "addonGroupIds": ["addon-group-uuid"]
    }
  ],
  "addonGroups": [
    {
      "id": "addon-group-uuid",
      "name": "Extra Dips",
      "minSelect": 0,
      "maxSelect": 2,
      "addons": [
        { "id": "addon-uuid", "name": "Mint Chutney", "pricePaise": 2000, "foodType": "VEG" }
      ]
    }
  ],
  "settings": {
    "pricesIncludeGst": false
  }
}
```

Notes:
- `variants[].pricePaise` is the **effective price** for the requested `channel` (the `channel_price` override if configured, otherwise `variant.price_paise`).
- All money is **integer paise** (`22000` = ₹220.00); all tax rates are **integer basis points** (`500` = 5%).
- Use `@restaurant-saas/pricing` (`splitTax`, `formatRupees`) on the POS for all GST calculations.
- Archived categories, items, variants, and add-ons are excluded.

---

### 2. `GET /menu/version?outletId=<uuid>`

Lightweight polling endpoint for cache invalidation.

- **Auth & Permissions**: Same as `GET /menu/pos` (`order.create` or `menu.edit`, assigned to `outletId`).

#### Example Response (`200 OK`)

```json
{
  "menuVersion": 14
}
```

---

## POS Caching & Refresh Strategy

1. **Initial Load**: On POS startup (or outlet/channel switch), call `GET /menu/pos?outletId=<id>&channel=<code>` and persist `{ menuVersion, etag, payload }` in local storage / IndexedDB.
2. **Background Polling**: Poll `GET /menu/version?outletId=<id>` periodically (e.g. every 30–60 seconds, or on window focus / after network reconnect).
3. **Conditional Refetch**:
   - If `response.menuVersion === cached.menuVersion`, do nothing.
   - If `response.menuVersion !== cached.menuVersion`, call `GET /menu/pos?outletId=<id>&channel=<code>` with `If-None-Match: <cached.etag>`.
   - On `200 OK`, replace the cached snapshot and ETag. On `304 Not Modified`, keep the cached snapshot.

---

## Archiving Items While an Order Is Open

Menu rows are **never hard-deleted** (`archived_at` is set instead).
- When a manager archives an item, variant, add-on, or category, `tenant.menuVersion` increments and the archived entity is immediately excluded from `GET /menu/pos` so cashiers cannot add it to new orders.
- **Any already-open order or KOT keeps its line-item snapshot** (item name, variant name, `pricePaise`, `taxRateBp`, add-on selections) stored on the order itself. Checkout, KOT printing, and past bills continue to work without breaking foreign keys or changing historical totals.
