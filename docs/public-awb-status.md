# Public AWB status

`GET /api/public/awb-status?awb=<awb>` on cargo.omgexp.com.

No login. Reads an AWB that already belongs to a quotation. It does not call airline sites (that on-demand scrape is the separate staff route `POST /api/track-awb`, and it is not used here). It does not send email.

Data is the same rows the ops tools write: `quotations.tracking_status`, `tracking_checked_at`, `awb_origin`, `awb_destination`, `booking_air_freight.flight_no`, pallet actual weight, and `tracking_history`. `update_awb_tracking` is the only writer.

## Request

`awb` is required. Accepted forms: `217-11300004`, `217-1130 0004`, `21711300004`.

Validation: 3-digit airline prefix + 8-digit serial. The last digit must equal the first 7 serial digits modulo 7. The prefix is not part of the check.

## Responses

`awb` in every success and not-found body is `PPP-SSSSSSSS` (no space), for example `217-11300004`.

### 200

```json
{
  "found": true,
  "awb": "217-11300004",
  "status": "departed",
  "status_label": "In transit",
  "origin": { "code": "BKK", "name": null },
  "destination": { "code": "ZRH", "name": null },
  "final_destination": { "code": "PRG", "name": null },
  "flight": "TG970",
  "pieces": 77,
  "pieces_text": "72 cartons / 5 pallets",
  "weight_kg": 1000,
  "shipper_name": "HYPERSEEDS CO.,LTD",
  "consignee_name": "Medicroots GmbH",
  "omg_ref": "OMG12030",
  "milestones": [
    { "key": "booked", "label": "Booked", "done": true, "time": "2026-12-14T02:00:00.000Z", "location_code": "BKK", "location_name": null },
    { "key": "received", "label": "Received", "done": false, "time": null, "location_code": "BKK", "location_name": null },
    { "key": "departed", "label": "Departed", "done": true, "time": "2026-12-14T18:00:00.000Z", "location_code": "BKK", "location_name": null },
    { "key": "arrived", "label": "Arrived", "done": false, "time": null, "location_code": "ZRH", "location_name": null },
    { "key": "delivered", "label": "Delivered", "done": false, "time": null, "location_code": "ZRH", "location_name": null }
  ],
  "history": [
    { "time": "2026-12-15T01:00:00.000Z", "event_label": "In transit", "location_code": null, "location_name": null, "flight": null },
    { "time": "2026-12-14T18:00:00.000Z", "event_label": "Departed", "location_code": null, "location_name": null, "flight": null },
    { "time": "2026-12-14T02:00:00.000Z", "event_label": "Booked", "location_code": null, "location_name": null, "flight": null }
  ],
  "last_synced_at": "2026-12-15T01:00:00.000Z"
}
```

`status` is `booked`, `departed`, `arrived`, or `delivered`. `received` is only a milestone key.

`origin`, `destination`, and `final_destination` are `{ "code": string|null, "name": string|null }`. `final_destination` is `null` when there is no distinct onward airport.

`flight`, `pieces`, `pieces_text`, `weight_kg`, `shipper_name`, `consignee_name`, `omg_ref`, milestone `time`, and `last_synced_at` are `null` when that fact is not stored.

`omg_ref` is the quotation number, `OMG` plus digits. Stored numbers are 5 digits (`OMG12030`), not padded to 6.

`history` is newest first, at most 40 events.

### 404

Valid AWB, no quotation uses it. A new booking shows up after the next ops check, which can take up to 24 hours.

```json
{
  "found": false,
  "awb": "217-11300004",
  "message": "No shipment found for this AWB yet. New bookings can take up to 24 hours to appear after the next status sync."
}
```

### 400

```json
{
  "error": "invalid_awb",
  "message": "AWB check digit is invalid. The last digit must equal the first 7 serial digits modulo 7."
}
```

### 429

About 30 requests per minute per IP (override with `PUBLIC_AWB_RATE_LIMIT_PER_MIN`). The counter is in memory on each server instance and resets on a cold start.

```json
{
  "error": "rate_limited",
  "message": "Too many tracking requests. Try again in a minute."
}
```

`Retry-After` is set, in seconds.

### 503

Database unavailable.

```json
{ "error": "unavailable", "message": "Tracking is temporarily unavailable." }
```

200 and 404 responses are cached for 60 seconds (`Cache-Control: public, s-maxage=60`).

## How fields are filled

| Field | Source |
| --- | --- |
| `status` | `quotations.tracking_status`, mapped below |
| `last_synced_at` | `quotations.tracking_checked_at` (set by every `update_awb_tracking` call) |
| `origin.code` | `awb_origin`, else booking origin, else the first code in a `BKK-ZRH-PRG` routing |
| `destination.code` | `awb_destination` (airline AWB destination), else the booking IATA |
| `final_destination` | Booking IATA, or the last code of a 3+ hop routing, when it differs from `awb_destination`. Example: AWB ends at ZRH and the booking continues to PRG |
| `flight` | `booking_air_freight.flight_no` when it looks like `TG970` |
| `pieces` / `pieces_text` | Stored piece description such as `72 cartons / 5 pallets`, else pallet count (`5 pallets`) |
| `weight_kg` | Actual kg from pallets, else `total_actual_weight`, else booking net weight. Chargeable weight is never returned |
| `shipper_name` | `booking_details.shipper` when staff saved one, else `customer_name`, else `company_name`. `TBC` / `N/A` is skipped |
| `consignee_name` | `consignee_name`, else `booking_details.consignee` when that value is a name. A pasted address or email is not used |
| `omg_ref` | `quotation_no` when it matches `OMG` plus 4–8 digits |
| `milestones[].time` | Earliest `tracking_history.checked_at` for that status. Delivered uses `delivered_at` when that is earlier |
| `milestones[].location_*` | Origin for booked / received / departed. Airline destination for arrived / delivered. Not a scan location |
| `history` | `tracking_history` status and time only |

Place `name` is a short place label stored on the booking (for example `Switzerland`). A bare IATA code has `name: null`. There is no airport directory.

Internal status map:

| Stored | Public `status` | `status_label` |
| --- | --- | --- |
| `not_tracked` | `booked` (milestone done, time usually null) | Booked |
| `booked` | `booked` | Booked |
| `departed` | `departed` | Departed |
| `in_transit` | `departed` | In transit |
| `arrived` | `arrived` | Arrived |
| `delivered` | `delivered` | Delivered |
| `exception` | Furthest status already seen in history, or `booked` if none | Exception |

`received` is always `done: false` and `time: null`. This system does not store a cargo-received status, so `status` is never `"received"`.

History `location_code`, `location_name`, and `flight` are always `null`. Per-event station and flight are not stored. Airline free text is not returned, because it can name a shipper or consignee.

Not returned: prices, rates, chargeable weight, contacts (email, phone), documents, raw airline text. Shipper, consignee, and the OMG number are the only party fields.

## CORS

Browser `Origin` must match or the response has no `Access-Control-Allow-Origin` (the JSON is still returned for server-side calls).

Allowed without extra config:

- `https://omgexp.com`, `https://www.omgexp.com`, `https://web.omgexp.com`
- `https://omgcargo.tech`, `https://www.omgcargo.tech`
- `http://localhost` and `http://127.0.0.1` on any port
- each origin in `MARKETING_SITE_ORIGIN` and `PUBLIC_AWB_ALLOWED_ORIGINS` (comma-separated)

`PUBLIC_AWB_VERCEL_PROJECT` (the Astro site's Vercel project slug) also allows `https://<slug>.vercel.app` and `https://<slug>-*.vercel.app`.

`OPTIONS` is supported. Methods: `GET`.

## How often status changes

There is no scheduled job in this repo. `vercel.json` has no cron. Nothing here pulls airline pages on a timer.

Refresh is the existing Grok check described in [mcp-booking-server.md](mcp-booking-server.md): `list_awbs_to_track`, then `update_awb_tracking`, suggested at 08:00 Asia/Bangkok. Each call stamps `tracking_checked_at`, which this endpoint returns as `last_synced_at`. If that routine does not run, the stamp stays old and the site can show a longer delay than 24 hours.

A Vercel cron that fetched airline pages was not added. The app does not scrape carriers for this flow, and `update_awb_tracking` sends the delivered customer email. This endpoint does not change that email behaviour and does not send mail.

To actually refresh once a day, schedule the existing Grok routine. Do not add a second writer.

## Check

```bash
npm run verify:public-awb-status
```
